#!/usr/bin/env python3
"""SplitSTL GPU mesh repair.

Rebuilds a broken mesh (holes, flipped or duplicated faces, overlapping shells,
non-manifold edges) into a watertight solid:

1. inside/outside voxel classification with signed ray crossings and parity,
   cast along the three axes with a majority vote (tolerates holes);
2. narrow-band unsigned distance to the original triangles (sub-voxel accuracy);
3. marching cubes on the signed distance field;
4. Manifold simplification, which keeps the result a valid solid.

Usage:
  python repair.py --probe
  python repair.py input.stl[.gz] output.stl [--resolution 384] [--max-triangles 400000]
"""
import argparse
import gzip
import json
import math
import struct
import sys
import time

import numpy as np
import torch

PAD = 3            # empty voxels around the model
BAND = 2.5         # distance band, in voxels
PAIR_BATCH = 24_000_000


def device():
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def load_stl(path):
    data = open(path, "rb").read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    if len(data) >= 84:
        n = struct.unpack_from("<I", data, 80)[0]
        if 84 + n * 50 == len(data):
            rec = np.frombuffer(data, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), count=n, offset=84)
            return rec["v"].astype(np.float32)
    text = data.decode("utf-8", "ignore")
    vals = [float(x) for line in text.splitlines() if line.strip().startswith("vertex") for x in line.split()[1:4]]
    arr = np.array(vals, dtype=np.float32)
    return arr[: len(arr) // 9 * 9].reshape(-1, 3, 3)


def write_stl(path, verts, faces):
    tris = verts[faces].astype(np.float32)
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-20)
    rec = np.zeros(len(tris), dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]))
    rec["n"] = n
    rec["v"] = tris
    with open(path, "wb") as f:
        f.write(b"SplitSTL GPU repair".ljust(80, b" "))
        f.write(struct.pack("<I", len(tris)))
        f.write(rec.tobytes())


def batches(counts, limit):
    """Yields (start, end) triangle ranges whose pair counts sum to at most `limit`."""
    cum = torch.cumsum(counts, 0)
    start, total = 0, int(cum[-1].item()) if len(cum) else 0
    done = 0
    while start < len(counts):
        target = done + limit
        end = int(torch.searchsorted(cum, torch.tensor(target, device=cum.device), right=True).item())
        end = max(end, start + 1)
        yield start, end
        done = int(cum[end - 1].item())
        start = end
    return total


def expand_pairs(counts_u, counts_v, s, e, dev):
    c = (counts_u[s:e] * counts_v[s:e]).long()
    total = int(c.sum().item())
    if total == 0:
        return None
    tri = torch.repeat_interleave(torch.arange(s, e, device=dev), c)
    first = torch.cumsum(c, 0) - c
    local = torch.arange(total, device=dev) - torch.repeat_interleave(first, c)
    cv = counts_v[tri].long()
    return tri, local // cv, local % cv


def drop_open_sheets(verts, faces, max_area_fraction=0.02):
    """Removes small open surface pieces (fins, stray faces) that cannot enclose volume.

    Faces are grouped through edges shared by exactly two faces, so a fin glued to an
    edge (three faces on that edge) becomes its own group. An open group is dropped when
    it is tiny, or sheet-like: any flat patch has perimeter^2 / area >= 4*pi, whereas a
    body with a few holes has a much smaller ratio. Groups holding most of the area stay.
    """
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    F = len(faces)
    if F == 0:
        return faces, 0
    e = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), axis=1)
    fid = np.tile(np.arange(F), 3)
    nv = int(faces.max()) + 1
    key = e[:, 0].astype(np.int64) * nv + e[:, 1]
    order = np.argsort(key, kind="stable")
    ks = key[order]
    uniq, start, counts = np.unique(ks, return_index=True, return_counts=True)
    pair = start[counts == 2]
    f1, f2 = fid[order[pair]], fid[order[pair + 1]]
    g = coo_matrix((np.ones(len(f1)), (f1, f2)), shape=(F, F))
    ncomp, labels = connected_components(g, directed=False)
    # Edges not shared by exactly two faces (open or non-manifold) border their groups.
    group = np.repeat(np.arange(len(uniq)), counts)
    border = order[(counts != 2)[group]]
    blabels = labels[fid[border]]
    bcount = np.bincount(blabels, minlength=ncomp)
    blen = np.bincount(blabels, weights=np.linalg.norm(verts[e[border, 0]] - verts[e[border, 1]], axis=1), minlength=ncomp)
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
    carea = np.bincount(labels, weights=area, minlength=ncomp)
    total = max(carea.sum(), 1e-12)
    sheet_like = blen**2 > 0.9 * 4 * np.pi * np.maximum(carea, 1e-12)
    drop = (bcount > 0) & ((carea < max_area_fraction * total) | (sheet_like & (carea < 0.3 * total)))
    if not drop.any():
        return faces, 0
    return faces[~drop[labels]], int(drop.sum())


def weld_and_fill(raw, tol):
    """Welds vertices within tol, drops degenerate faces and caps boundary loops with fans."""
    from collections import defaultdict

    v = raw.reshape(-1, 3).astype(np.float64)
    q = np.round(v / tol).astype(np.int64)
    uniq, inv = np.unique(q, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    verts = np.zeros((len(uniq), 3))
    np.add.at(verts, inv, v)
    verts /= np.bincount(inv, minlength=len(uniq))[:, None]
    faces = inv.reshape(-1, 3)
    ok = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    faces = faces[ok]
    faces, sheets = drop_open_sheets(verts, faces)
    edges = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), axis=1)
    ue, counts = np.unique(edges, axis=0, return_counts=True)
    boundary = ue[counts == 1]
    nonmanifold = int((counts > 2).sum())
    if len(boundary) == 0:
        return verts, faces, 0, nonmanifold
    # Boundary loops are followed through undirected edges: flipped faces never look like holes.
    adj = defaultdict(list)
    for a, b in boundary.tolist():
        adj[a].append(b)
        adj[b].append(a)
    used = set()
    loops = []
    for a, b in boundary.tolist():
        if (a, b) in used:
            continue
        used.add((a, b))
        loop, cur = [a], b
        while cur != a and len(loop) < 200_000:
            loop.append(cur)
            nxt = None
            for n in adj[cur]:
                k = (min(cur, n), max(cur, n))
                if k not in used:
                    used.add(k)
                    nxt = n
                    break
            if nxt is None:
                break
            cur = nxt
        if cur == a and len(loop) >= 3:
            loops.append(loop)
    extra_v, extra_f = [], []
    for loop in loops:
        ci = len(verts) + len(extra_v)
        extra_v.append(verts[loop].mean(0))
        for i in range(len(loop)):
            extra_f.append([ci, loop[i], loop[(i + 1) % len(loop)]])
    if extra_v:
        verts = np.concatenate([verts, np.array(extra_v)])
        faces = np.concatenate([faces, np.array(extra_f, dtype=faces.dtype)])
    return verts, faces, len(loops), nonmanifold


def orient(verts, faces):
    """Makes face winding consistent across manifold edges (BFS), then turns inside-out parts outward."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import breadth_first_order, connected_components

    F = len(faces)
    if F == 0:
        return faces, 0
    he = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    fid = np.tile(np.arange(F), 3)
    nv = int(faces.max()) + 1
    key = np.minimum(he[:, 0], he[:, 1]).astype(np.int64) * nv + np.maximum(he[:, 0], he[:, 1])
    order = np.argsort(key, kind="stable")
    ks = key[order]
    n = len(ks)
    eq_next = np.zeros(n, bool)
    eq_next[:-1] = ks[:-1] == ks[1:]
    eq_prev = np.zeros(n, bool)
    eq_prev[1:] = ks[1:] == ks[:-1]
    eq_next2 = np.zeros(n, bool)
    eq_next2[:-2] = ks[:-2] == ks[2:]
    first = np.nonzero(eq_next & ~eq_prev & ~eq_next2)[0]  # edges shared by exactly two faces
    i1, i2 = order[first], order[first + 1]
    f1, f2 = fid[i1], fid[i2]
    inconsistent = he[i1, 0] == he[i2, 0]  # both faces walk the edge the same way
    data = np.where(inconsistent, 2, 1).astype(np.int8)
    g = coo_matrix((data, (f1, f2)), shape=(F, F)).tocsr()
    ncomp, labels = connected_components(g, directed=False)
    roots = np.unique(labels, return_index=True)[1]
    rows = np.concatenate([f1, f2, np.full(len(roots), F)])
    cols = np.concatenate([f2, f1, roots])
    vals = np.concatenate([data, data, np.ones(len(roots), np.int8)])
    full = coo_matrix((vals, (rows, cols)), shape=(F + 1, F + 1)).tocsr()
    bfs, pred = breadth_first_order(full, F, directed=True, return_predecessors=True)
    # Relation between each face and its BFS parent.
    pk = np.minimum(f1, f2).astype(np.int64) * (F + 1) + np.maximum(f1, f2)
    po = np.argsort(pk)
    pk_sorted, pdata = pk[po], data[po]
    flip = np.zeros(F + 1, bool)
    nodes = bfs[1:]
    parents = pred[nodes]
    qk = np.minimum(nodes, parents).astype(np.int64) * (F + 1) + np.maximum(nodes, parents)
    pos = np.clip(np.searchsorted(pk_sorted, qk), 0, len(pk_sorted) - 1)
    rel = np.where((len(pk_sorted) > 0) & (pk_sorted[pos] == qk) & (parents != F), pdata[pos], 1)
    for node, parent, r in zip(nodes.tolist(), parents.tolist(), (rel == 2).tolist()):
        flip[node] = flip[parent] ^ r
    flip = flip[:F]
    faces = faces.copy()
    faces[flip] = faces[flip][:, ::-1]
    # Each connected part should enclose positive volume.
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    vol = np.einsum("ij,ij->i", a, np.cross(b, c)) / 6.0
    comp_vol = np.bincount(labels, weights=vol, minlength=ncomp)
    inverted = comp_vol[labels] < 0
    faces[inverted] = faces[inverted][:, ::-1]
    return faces, int(flip.sum())


def classify_inside(tris, origin, h, dims, dev):
    """Per axis: winding number != 0 (orientation already repaired); majority vote over the axes."""
    votes = torch.zeros(dims, dtype=torch.uint8, device=dev)
    for a in range(3):
        ua, va = (a + 1) % 3, (a + 2) % 3
        P = tris[:, :, [ua, va]]
        W = tris[:, :, a]
        ou, ov, oa = origin[ua], origin[va], origin[a]
        nu, nv, na = dims[ua], dims[va], dims[a]
        j0 = torch.ceil((P[:, :, 0].min(1).values - ou) / h - 0.5).clamp(0, nu)
        j1 = torch.floor((P[:, :, 0].max(1).values - ou) / h - 0.5).clamp(-1, nu - 1)
        k0 = torch.ceil((P[:, :, 1].min(1).values - ov) / h - 0.5).clamp(0, nv)
        k1 = torch.floor((P[:, :, 1].max(1).values - ov) / h - 0.5).clamp(-1, nv - 1)
        cu = (j1 - j0 + 1).clamp(min=0)
        cv = (k1 - k0 + 1).clamp(min=0)
        wind = torch.zeros(dims, dtype=torch.int32, device=dev)
        par = torch.zeros(dims, dtype=torch.int32, device=dev)
        strides = [dims[1] * dims[2], dims[2], 1]
        for s, e in batches((cu * cv).long(), PAIR_BATCH):
            pairs = expand_pairs(cu, cv, s, e, dev)
            if pairs is None:
                continue
            ti, dj, dk = pairs
            jj = j0[ti].long() + dj
            kk = k0[ti].long() + dk
            pu = ou + (jj.float() + 0.5) * h
            pv = ov + (kk.float() + 0.5) * h
            A, B, C = P[ti, 0], P[ti, 1], P[ti, 2]

            def edge(p0, p1, xu, xv):
                return (p1[:, 0] - p0[:, 0]) * (xv - p0[:, 1]) - (p1[:, 1] - p0[:, 1]) * (xu - p0[:, 0])

            area = edge(A, B, C[:, 0], C[:, 1])
            e0 = edge(B, C, pu, pv)
            e1 = edge(C, A, pu, pv)
            e2 = edge(A, B, pu, pv)
            inside = (((e0 >= 0) & (e1 >= 0) & (e2 >= 0)) | ((e0 <= 0) & (e1 <= 0) & (e2 <= 0))) & (area != 0)
            if not inside.any():
                continue
            ti, jj, kk, e0, e1, e2, area = ti[inside], jj[inside], kk[inside], e0[inside], e1[inside], e2[inside], area[inside]
            w = (e0 * W[ti, 0] + e1 * W[ti, 1] + e2 * W[ti, 2]) / area
            i0 = torch.ceil((w - oa) / h - 0.5).clamp(min=0).long()
            keep = i0 < na
            if not keep.any():
                continue
            idx = [None, None, None]
            idx[a], idx[ua], idx[va] = i0[keep], jj[keep], kk[keep]
            flat = idx[0] * strides[0] + idx[1] * strides[1] + idx[2] * strides[2]
            # The ray runs along +a: a face whose normal points along -a is an entry.
            delta = torch.where(area[keep] < 0, 1, -1).to(torch.int32)
            wind.view(-1).index_add_(0, flat, delta)
            par.view(-1).index_add_(0, flat, torch.ones_like(delta))
        wind = torch.cumsum(wind, dim=a)
        par = torch.cumsum(par, dim=a)
        votes += (wind != 0).to(torch.uint8)
        del wind, par
    return votes >= 2


def clean_inside(inside):
    """Fills enclosed cavities (overlapping shells, misclassified pockets) and drops tiny debris."""
    from scipy import ndimage

    occ = inside.cpu().numpy()
    labels, n = ndimage.label(~occ)
    border = np.unique(np.concatenate([
        labels[0].ravel(), labels[-1].ravel(), labels[:, 0].ravel(), labels[:, -1].ravel(), labels[:, :, 0].ravel(), labels[:, :, -1].ravel(),
    ]))
    exterior = np.isin(labels, border[border > 0])
    cavities = int((~occ & ~exterior).sum())
    occ = ~exterior
    labels, n = ndimage.label(occ)
    removed = 0
    if n > 1:
        sizes = np.bincount(labels.ravel())
        sizes[0] = 0
        limit = max(64, int(sizes.sum() * 1e-4))
        small = np.nonzero((sizes < limit) & (sizes > 0))[0]
        if len(small):
            mask = np.isin(labels, small)
            removed = int(mask.sum())
            occ[mask] = False
    return torch.from_numpy(occ).to(inside.device), cavities, removed


def subdivide(tris, max_len, cap=30_000_000):
    """Splits triangles in four until no edge is longer than max_len."""
    out = []
    while len(tris):
        e = torch.stack([(tris[:, 1] - tris[:, 0]).norm(dim=1), (tris[:, 2] - tris[:, 1]).norm(dim=1), (tris[:, 0] - tris[:, 2]).norm(dim=1)], 1)
        big = e.max(1).values > max_len
        out.append(tris[~big])
        tris = tris[big]
        if not len(tris):
            break
        if sum(len(o) for o in out) + len(tris) * 4 > cap:
            out.append(tris)
            break
        a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
        ab, bc, ca = (a + b) / 2, (b + c) / 2, (c + a) / 2
        tris = torch.cat([torch.stack(t, 1) for t in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
    return torch.cat(out) if out else tris


def point_triangle_distance(p, a, b, c):
    """Vectorised closest-point distance (Ericson, Real-Time Collision Detection 5.1.5)."""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1)
    bp = p - b
    d3, d4 = (ab * bp).sum(1), (ac * bp).sum(1)
    cp = p - c
    d5, d6 = (ab * cp).sum(1), (ac * cp).sum(1)
    va = d3 * d6 - d5 * d4
    vb = d5 * d2 - d1 * d6
    vc = d1 * d4 - d3 * d2
    eps = 1e-30
    # Region defaults: inside the face.
    denom = 1.0 / (va + vb + vc + eps)
    v = vb * denom
    w = vc * denom
    q = a + ab * v[:, None] + ac * w[:, None]
    # Edge BC.
    m = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0)
    wbc = (d4 - d3) / ((d4 - d3) + (d5 - d6) + eps)
    q = torch.where(m[:, None], b + (c - b) * wbc[:, None], q)
    # Edge AC.
    m = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    wac = d2 / (d2 - d6 + eps)
    q = torch.where(m[:, None], a + ac * wac[:, None], q)
    # Edge AB.
    m = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    vab = d1 / (d1 - d3 + eps)
    q = torch.where(m[:, None], a + ab * vab[:, None], q)
    # Vertices.
    q = torch.where(((d6 >= 0) & (d5 <= d6))[:, None], c, q)
    q = torch.where(((d3 >= 0) & (d4 <= d3))[:, None], b, q)
    q = torch.where(((d1 <= 0) & (d2 <= 0))[:, None], a, q)
    return (p - q).norm(dim=1)


def distance_band(tris, origin, h, dims, dev):
    """Unsigned distance to the surface for voxels within BAND voxels of it."""
    udf = torch.full(dims, BAND * h, dtype=torch.float32, device=dev)
    small = subdivide(tris, 1.5 * h)
    lo = torch.floor((small.min(1).values - origin) / h - 0.5 - BAND).clamp(min=0)
    hi = torch.ceil((small.max(1).values - origin) / h - 0.5 + BAND)
    hi = torch.minimum(hi, torch.tensor(dims, device=dev, dtype=hi.dtype) - 1)
    ext = (hi - lo + 1).clamp(min=0).long()
    counts = ext[:, 0] * ext[:, 1] * ext[:, 2]
    strides = torch.tensor([dims[1] * dims[2], dims[2], 1], device=dev)
    for s, e in batches(counts, PAIR_BATCH // 2):
        c = counts[s:e]
        total = int(c.sum().item())
        if total == 0:
            continue
        ti = torch.repeat_interleave(torch.arange(s, e, device=dev), c)
        first = torch.cumsum(c, 0) - c
        local = torch.arange(total, device=dev) - torch.repeat_interleave(first, c)
        ey, ez = ext[ti, 1], ext[ti, 2]
        ix = lo[ti, 0].long() + local // (ey * ez)
        iy = lo[ti, 1].long() + (local // ez) % ey
        iz = lo[ti, 2].long() + local % ez
        p = origin + (torch.stack([ix, iy, iz], 1).float() + 0.5) * h
        tri = small[ti]
        d = point_triangle_distance(p, tri[:, 0], tri[:, 1], tri[:, 2])
        flat = ix * strides[0] + iy * strides[1] + iz * strides[2]
        udf.view(-1).scatter_reduce_(0, flat, d, reduce="amin")
    return udf, len(small)


def repair(inp, out, resolution, max_tris):
    t0 = time.time()
    dev = device()
    raw = load_stl(inp)
    if len(raw) == 0:
        raise SystemExit("empty mesh")
    span = float(np.linalg.norm(raw.reshape(-1, 3).max(0) - raw.reshape(-1, 3).min(0)))
    wverts, wfaces, holes, nonmanifold = weld_and_fill(raw, max(span * 1e-6, 1e-9))
    wfaces, flipped = orient(wverts, wfaces)
    tris = torch.from_numpy(wverts[wfaces].astype(np.float32)).to(dev)
    t_topo = time.time()
    vmin = tris.reshape(-1, 3).min(0).values
    vmax = tris.reshape(-1, 3).max(0).values
    size = (vmax - vmin).cpu().numpy()
    h = float(size.max()) / (resolution - 2 * PAD)
    dims = [int(math.ceil(float(s) / h)) + 2 * PAD for s in size]
    # A small irrational jitter keeps voxel centres off exact mesh edges.
    jitter = torch.tensor([0.01371, 0.02913, 0.00731], device=dev) * h
    origin = vmin - PAD * h + jitter

    inside = classify_inside(tris, origin, h, dims, dev)
    inside, cavities, debris = clean_inside(inside)
    t_inside = time.time()
    udf, n_small = distance_band(tris, origin, h, dims, dev)
    sdf = torch.where(inside, -udf, udf)
    sdf_np = sdf.cpu().numpy()
    inside_fraction = float(inside.float().mean().item())
    del udf, sdf, inside
    if dev.type == "cuda":
        torch.cuda.empty_cache()
    t_field = time.time()

    from skimage.measure import marching_cubes

    verts, faces, _, _ = marching_cubes(sdf_np, level=0.0, spacing=(h, h, h), allow_degenerate=False)
    verts = verts + (origin.cpu().numpy() + 0.5 * h)
    t_mc = time.time()

    import manifold3d as m3d

    mesh = m3d.Mesh(vert_properties=verts.astype(np.float32), tri_verts=faces.astype(np.uint32))
    mesh.merge()
    solid = m3d.Manifold(mesh)
    status = str(solid.status())
    if "NoError" not in status:
        raise SystemExit(f"marching cubes produced an invalid mesh: {status}")
    if solid.volume() < 0:
        faces = faces[:, ::-1]
        solid = m3d.Manifold(m3d.Mesh(vert_properties=verts.astype(np.float32), tri_verts=np.ascontiguousarray(faces).astype(np.uint32)))
    def roundtrip_ok(man):
        mm = man.to_mesh()
        v32 = np.asarray(mm.vert_properties)[:, :3].astype(np.float32)
        tv = np.asarray(mm.tri_verts)
        _, inv = np.unique(v32, axis=0, return_inverse=True)
        t = inv.reshape(-1)[tv]
        if ((t[:, 0] == t[:, 1]) | (t[:, 1] == t[:, 2]) | (t[:, 0] == t[:, 2])).any():
            return False
        test = m3d.Manifold(m3d.Mesh(vert_properties=v32, tri_verts=tv.astype(np.uint32)))
        return "NoError" in str(test.status())

    tol = 0.2 * h
    simplified = solid
    while simplified.num_tri() > max_tris and tol < 4 * h:
        candidate = solid.simplify(tol)
        if roundtrip_ok(candidate):
            simplified = candidate
        tol *= 1.6
    final = simplified.to_mesh()
    fv = np.asarray(final.vert_properties)[:, :3]
    ff = np.asarray(final.tri_verts)
    write_stl(out, fv, ff)
    return {
        "device": torch.cuda.get_device_name(0) if dev.type == "cuda" else "CPU",
        "cuda": dev.type == "cuda",
        "resolution": resolution,
        "grid": dims,
        "voxel": round(h, 5),
        "inputTriangles": int(len(raw)),
        "holesFilled": holes,
        "facesFlipped": flipped,
        "nonManifoldEdges": nonmanifold,
        "outputTriangles": int(len(ff)),
        "subTriangles": int(n_small),
        "insideFraction": round(inside_fraction, 4),
        "filledCavityVoxels": cavities,
        "removedDebrisVoxels": debris,
        "components": len(simplified.decompose()),
        "volume": round(float(simplified.volume()), 3),
        "ms": {
            "topology": round((t_topo - t0) * 1000),
            "classify": round((t_inside - t_topo) * 1000),
            "distance": round((t_field - t_inside) * 1000),
            "marchingCubes": round((t_mc - t_field) * 1000),
            "simplify": round((time.time() - t_mc) * 1000),
        },
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input", nargs="?")
    ap.add_argument("output", nargs="?")
    ap.add_argument("--resolution", type=int, default=384)
    ap.add_argument("--max-triangles", type=int, default=400_000)
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()
    if args.probe:
        cuda = torch.cuda.is_available()
        print(json.dumps({"device": torch.cuda.get_device_name(0) if cuda else "CPU", "cuda": cuda}))
        return
    if not args.input or not args.output:
        ap.error("input and output are required")
    res = max(64, min(1024, args.resolution))
    with torch.no_grad():
        stats = repair(args.input, args.output, res, args.max_triangles)
    print(json.dumps(stats))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        print(f"repair failed: {exc}", file=sys.stderr)
        sys.exit(1)
