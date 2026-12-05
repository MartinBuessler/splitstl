#!/usr/bin/env python3
"""SplitSTL mesh repair (GPU when available).

Two paths, tried in this order:

1. Local repair (meshfix.local_repair): keeps the original triangles, so sharp edges stay
   sharp. Welds vertices, drops degenerate and duplicate faces and stray open sheets, fixes
   the orientation, caps small holes, drops debris, unions overlapping shells and keeps
   cavities, then checks the result the way the editor reads it (float32 STL, exact weld,
   manifold3d: valid, volume > 0, no self-intersection).
2. Voxel remesh, when the local repair is not enough:
   a. the same clean-up, with every hole capped;
   b. narrow-band unsigned distance to the triangles (sub-voxel accuracy);
   c. inside/outside from the generalized winding number (fast_winding.py: w > 0.5),
      evaluated on a coarse grid and exactly in the coarse cells the surface goes
      through; or, with --inside parity, from signed ray crossings along the three axes
      with a majority vote (the previous method);
   d. marching cubes on the signed distance field;
   e. Manifold simplification, which keeps the result a valid solid.

stdout: `PROGRESS <0..1> <stage>` lines, then one JSON line with the stats.

Usage:
  python repair.py --probe [--device cpu]
  python repair.py input.stl[.gz] output.stl [--resolution 384] [--max-triangles 400000]
                   [--method auto|local|remesh] [--inside winding|parity] [--device auto|cpu|cuda]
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

from meshfix import LocalRepairFailed, local_repair, prepare_soup

PAD = 3            # empty voxels around the model
BAND = 2.5         # distance band, in voxels
COARSE = 4         # winding numbers: coarse grid stride, in voxels
WN_SPLIT = 4.0     # winding numbers: longest triangle edge in the octree, in voxels
WN_LEAF = 16       # winding numbers: most triangles in an octree leaf
WN_BETA = 2.0      # winding numbers: a cluster is far beyond WN_BETA times its radius (max error ~0.01)
PAIR_BATCH = 24_000_000


def progress(fraction, stage):
    print(f"PROGRESS {fraction:.3f} {stage}", flush=True)


def pick_device(name="auto"):
    if name == "cpu":
        return torch.device("cpu")
    if name == "cuda":
        if not torch.cuda.is_available():
            raise SystemExit("CUDA is not available")
        return torch.device("cuda")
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
    start = 0
    done = 0
    while start < len(counts):
        target = done + limit
        end = int(torch.searchsorted(cum, torch.tensor(target, device=cum.device), right=True).item())
        end = max(end, start + 1)
        yield start, end
        done = int(cum[end - 1].item())
        start = end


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


def classify_parity(tris, origin, h, dims, dev):
    """Previous method: per axis, signed ray crossings != 0 (orientation already repaired);
    majority vote over the three axes."""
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
        wind = torch.cumsum(wind, dim=a)
        votes += (wind != 0).to(torch.uint8)
        del wind
    return votes >= 2, {}


def classify_winding(tris, origin, h, dims, near, dev, k=COARSE, split=WN_SPLIT):
    """Inside where the generalized winding number is > 0.5.

    Away from the surface the winding number is smooth (constant for a closed surface), so it
    is evaluated on a coarse grid (every k voxels) and interpolated, except in the coarse cells
    the surface goes through (`near`: voxels closer than ~one voxel to a triangle): there every
    voxel is evaluated. Triangles longer than `split` voxels are halved first: the winding
    number does not change (a flat triangle subtends the sum of its halves), but a long
    triangle would make its whole cluster "near" everywhere and defeat the hierarchy."""
    import torch.nn.functional as F

    from fast_winding import WindingTree

    pieces = subdivide(tris, split * h)
    tree = WindingTree(pieces, leaf_size=WN_LEAF)
    nx, ny, nz = dims
    cx, cy, cz = nx // k, ny // k, nz // k
    bp = F.pad(near[None, None].float(), (0, 1, 0, 1, 0, 1))
    refine = F.max_pool3d(bp, k + 1, stride=k)[0, 0] > 0
    del bp
    need = F.max_pool3d(F.pad((~refine)[None, None].float(), (1, 1, 1, 1, 1, 1)), 2, stride=1)[0, 0] > 0
    idx = torch.nonzero(need)
    wc = torch.zeros((cx + 1, cy + 1, cz + 1), device=dev)
    if len(idx):
        wc[idx[:, 0], idx[:, 1], idx[:, 2]] = tree.eval_points(origin + (idx.float() * k + 0.5) * h, beta=WN_BETA)
    inside = torch.zeros(dims, dtype=torch.bool, device=dev)
    for a in range(cx):
        sl = F.interpolate(wc[a:a + 2][None, None], size=(k + 1, ny + 1, nz + 1), mode="trilinear", align_corners=True)
        inside[a * k:(a + 1) * k] = sl[0, 0, :k, :ny, :nz] > 0.5
    del wc
    cells = torch.nonzero(refine)
    r = torch.arange(k, device=dev)
    offs = torch.stack(torch.meshgrid(r, r, r, indexing="ij"), -1).reshape(-1, 3)
    step = 32_768 if dev.type == "cuda" else 4096
    for s in range(0, len(cells), step):
        vox = cells[s:s + step, None, :] * k + offs[None]
        w = tree.eval_blocks(origin + (vox.float() + 0.5) * h, beta=WN_BETA)
        inside[vox[..., 0], vox[..., 1], vox[..., 2]] = w > 0.5
    return inside, {
        "treeTriangles": int(len(pieces)),
        "coarsePoints": int(len(idx)),
        "refinedVoxels": int(len(cells)) * k ** 3,
        "exactPairs": int(tree.stats["exact"]),
        "dipolePairs": int(tree.stats["dipole"]),
    }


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
    """Halves triangles across their longest edge until no edge is longer than max_len.

    Longest-edge bisection keeps the orientation and grows linearly on long slivers (CAD
    exports), where splitting in four would grow with the square of their length."""
    out, kept = [], 0
    ar = torch.arange(3, device=tris.device)
    while len(tris):
        e = torch.stack([(tris[:, 1] - tris[:, 0]).norm(dim=1), (tris[:, 2] - tris[:, 1]).norm(dim=1), (tris[:, 0] - tris[:, 2]).norm(dim=1)], 1)
        longest, li = e.max(1)
        big = longest > max_len
        out.append(tris[~big])
        kept += int((~big).sum())
        tris, li = tris[big], li[big]
        if not len(tris):
            break
        if kept + len(tris) * 2 > cap:
            out.append(tris)
            break
        # Rotate each triangle so that its longest edge runs from corner 0 to corner 1.
        t = tris.gather(1, ((li[:, None] + ar[None]) % 3)[:, :, None].expand(-1, -1, 3))
        a, b, c = t[:, 0], t[:, 1], t[:, 2]
        m = (a + b) / 2
        tris = torch.cat([torch.stack((a, m, c), 1), torch.stack((m, b, c), 1)])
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


def roundtrip_ok(man):
    """True when the mesh stays a valid solid once written as float32 and welded by position."""
    import manifold3d as m3d

    mm = man.to_mesh()
    v32 = np.asarray(mm.vert_properties)[:, :3].astype(np.float32)
    tv = np.asarray(mm.tri_verts)
    _, inv = np.unique(v32, axis=0, return_inverse=True)
    t = inv.reshape(-1)[tv]
    if ((t[:, 0] == t[:, 1]) | (t[:, 1] == t[:, 2]) | (t[:, 0] == t[:, 2])).any():
        return False
    test = m3d.Manifold(m3d.Mesh(vert_properties=v32, tri_verts=tv.astype(np.uint32)))
    return "NoError" in str(test.status())


def remesh(raw, out, resolution, max_tris, inside_mode, dev, tol, cleaned=None):
    t0 = time.time()
    progress(0.45, "prepare")
    wverts, wfaces, prep = prepare_soup(raw, tol, cleaned)
    if len(wfaces) == 0:
        raise SystemExit("empty mesh")
    tris = torch.from_numpy(wverts[wfaces].astype(np.float32)).to(dev)
    t_topo = time.time()
    vmin = tris.reshape(-1, 3).min(0).values
    vmax = tris.reshape(-1, 3).max(0).values
    size = (vmax - vmin).cpu().numpy()
    h = float(size.max()) / (resolution - 2 * PAD)
    dims = [int(math.ceil(float(s) / h)) + 2 * PAD for s in size]
    dims = [d + (-d) % COARSE for d in dims]  # whole coarse cells for the winding numbers
    # A small irrational jitter keeps voxel centres off exact mesh edges.
    jitter = torch.tensor([0.01371, 0.02913, 0.00731], device=dev) * h
    origin = vmin - PAD * h + jitter

    progress(0.5, "distance")
    udf, n_small = distance_band(tris, origin, h, dims, dev)
    t_dist = time.time()
    progress(0.6, "classify")
    if inside_mode == "parity":
        inside, cstats = classify_parity(tris, origin, h, dims, dev)
    else:
        # A surface point inside a coarse cell is within sqrt(3)/2 voxel of one of its voxel centres.
        inside, cstats = classify_winding(tris, origin, h, dims, udf < 0.9 * h, dev)
    inside, cavities, debris = clean_inside(inside)
    t_inside = time.time()
    sdf = torch.where(inside, -udf, udf)
    sdf_np = sdf.cpu().numpy()
    inside_fraction = float(inside.float().mean().item())
    del udf, sdf, inside
    if dev.type == "cuda":
        torch.cuda.empty_cache()

    progress(0.8, "surface")
    from skimage.measure import marching_cubes

    verts, faces, _, _ = marching_cubes(sdf_np, level=0.0, spacing=(h, h, h), allow_degenerate=False)
    verts = verts + (origin.cpu().numpy() + 0.5 * h)
    t_mc = time.time()

    import manifold3d as m3d

    progress(0.9, "simplify")
    mesh = m3d.Mesh(vert_properties=verts.astype(np.float32), tri_verts=faces.astype(np.uint32))
    mesh.merge()
    solid = m3d.Manifold(mesh)
    status = str(solid.status())
    if "NoError" not in status:
        raise SystemExit(f"marching cubes produced an invalid mesh: {status}")
    if solid.volume() < 0:
        faces = faces[:, ::-1]
        solid = m3d.Manifold(m3d.Mesh(vert_properties=verts.astype(np.float32), tri_verts=np.ascontiguousarray(faces).astype(np.uint32)))

    tol_s = 0.2 * h
    simplified = solid
    while simplified.num_tri() > max_tris and tol_s < 4 * h:
        candidate = solid.simplify(tol_s)
        if roundtrip_ok(candidate):
            simplified = candidate
        tol_s *= 1.6
    final = simplified.to_mesh()
    fv = np.asarray(final.vert_properties)[:, :3]
    ff = np.asarray(final.tri_verts)
    write_stl(out, fv, ff)
    return {
        **prep,
        "inside": inside_mode,
        "resolution": resolution,
        "grid": dims,
        "voxel": round(h, 5),
        "outputTriangles": int(len(ff)),
        "subTriangles": int(n_small),
        "insideFraction": round(inside_fraction, 4),
        "filledCavityVoxels": cavities,
        "removedDebrisVoxels": debris,
        **cstats,
        "components": len(simplified.decompose()),
        "volume": round(float(simplified.volume()), 3),
        "ms": {
            "topology": round((t_topo - t0) * 1000),
            "distance": round((t_dist - t_topo) * 1000),
            "classify": round((t_inside - t_dist) * 1000),
            "marchingCubes": round((t_mc - t_inside) * 1000),
            "simplify": round((time.time() - t_mc) * 1000),
        },
    }


def repair(inp, out, resolution, max_tris, method="auto", inside_mode="winding", dev=None):
    t0 = time.time()
    dev = dev or pick_device()
    progress(0.02, "load")
    raw = load_stl(inp)
    raw = raw[np.isfinite(raw).all(axis=(1, 2))]
    if len(raw) == 0:
        raise SystemExit("empty mesh")
    pts = raw.reshape(-1, 3)
    span = float(np.linalg.norm(pts.max(0) - pts.min(0)))
    tol = max(span * 1e-6, 1e-9)
    base = {
        "device": torch.cuda.get_device_name(dev) if dev.type == "cuda" else "CPU",
        "cuda": dev.type == "cuda",
        "inputTriangles": int(len(raw)),
    }
    reason, cleaned = None, None
    if method in ("auto", "local"):
        progress(0.05, "local")
        t_local = time.time()
        try:
            verts, faces, solid, st = local_repair(raw, dev, tol, progress)
        except LocalRepairFailed as e:
            if method == "local":
                raise SystemExit(f"local repair failed: {e}")
            reason, cleaned = e.reason, e.cleaned
        else:
            progress(0.95, "write")
            write_stl(out, verts, faces)
            progress(1, "done")
            return {
                **base,
                "method": "local",
                **st,
                "outputTriangles": int(len(faces)),
                "components": len(solid.decompose()),
                "volume": round(float(solid.volume()), 3),
                "ms": {"local": round((time.time() - t_local) * 1000), "total": round((time.time() - t0) * 1000)},
            }
    stats = remesh(raw, out, resolution, max_tris, inside_mode, dev, tol, cleaned)
    stats["ms"]["total"] = round((time.time() - t0) * 1000)
    progress(1, "done")
    return {**base, "method": "remesh", **({"localReason": reason} if reason else {}), **stats}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input", nargs="?")
    ap.add_argument("output", nargs="?")
    ap.add_argument("--resolution", type=int, default=384)
    ap.add_argument("--max-triangles", type=int, default=400_000)
    ap.add_argument("--method", choices=["auto", "local", "remesh"], default="auto",
                    help="auto: local repair, voxel remesh if it fails; local / remesh: force one path")
    ap.add_argument("--inside", choices=["winding", "parity"], default="winding",
                    help="remesh inside test: generalized winding number, or ray crossings (previous method)")
    ap.add_argument("--device", choices=["auto", "cpu", "cuda"], default="auto")
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()
    dev = pick_device(args.device)
    if args.probe:
        cuda = dev.type == "cuda"
        print(json.dumps({"device": torch.cuda.get_device_name(dev) if cuda else "CPU", "cuda": cuda}))
        return
    if not args.input or not args.output:
        ap.error("input and output are required")
    res = max(64, min(1024, args.resolution))
    with torch.no_grad():
        stats = repair(args.input, args.output, res, args.max_triangles, args.method, args.inside, dev)
    print(json.dumps(stats))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        print(f"repair failed: {exc}", file=sys.stderr)
        sys.exit(1)
