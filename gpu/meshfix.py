"""Mesh clean-up that keeps the original triangles, so sharp edges stay sharp.

Used by repair.py in two ways:
- `local_repair()` tries to turn a broken mesh into a valid solid with light, local edits
  (weld, drop degenerate / duplicate faces and open sheets, fix orientation, cap small
  holes, drop debris, union overlapping shells, keep cavities) and checks the result with
  manifold3d. It raises LocalRepairFailed when the mesh needs a full rebuild;
- `prepare_soup()` runs the same first steps before the voxel remesh.
"""
import numpy as np
import torch


class LocalRepairFailed(Exception):
    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason
        self.detail = detail
        self.cleaned = None  # (verts, faces, stats) after clean_mesh(), reused by the remesh


# ---------------------------------------------------------------------------- helpers
def row_keys(rows, base):
    """One int64 key per row of small non-negative ints (rows < base), or None if it would overflow."""
    k = rows.shape[1]
    if base ** k >= 2 ** 62:
        return None
    key = np.zeros(len(rows), dtype=np.int64)
    for i in range(k):
        key = key * base + rows[:, i].astype(np.int64)
    return key


def face_areas(verts, faces):
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    return np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2


def signed_volumes(verts, faces, labels, n):
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    vol = np.einsum("ij,ij->i", a, np.cross(b, c)) / 6.0
    return np.bincount(labels, weights=vol, minlength=n)


def components(n, i, j):
    """Connected components of an undirected graph with n nodes and edges (i, j)."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    g = coo_matrix((np.ones(len(i), np.int8), (i, j)), shape=(n, n))
    return connected_components(g, directed=False)


class EdgeTable:
    """Half-edges of a face list grouped by undirected edge."""

    def __init__(self, faces, nv):
        F = len(faces)
        self.he = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
        self.fid = np.tile(np.arange(F), 3)
        lo = np.minimum(self.he[:, 0], self.he[:, 1]).astype(np.int64)
        hi = np.maximum(self.he[:, 0], self.he[:, 1]).astype(np.int64)
        key = lo * nv + hi
        self.order = np.argsort(key, kind="stable")
        ks = key[self.order]
        self.keys, self.start, self.counts = np.unique(ks, return_index=True, return_counts=True)
        self.edge = np.empty(len(key), dtype=np.int64)  # undirected edge id of each half-edge
        self.edge[self.order] = np.repeat(np.arange(len(self.keys)), self.counts)
        self.forward = self.he[:, 0] < self.he[:, 1]

    def pairs(self):
        """Face pairs across edges shared by exactly two faces, and whether they walk the edge the same way."""
        two = self.start[self.counts == 2]
        i1, i2 = self.order[two], self.order[two + 1]
        return self.fid[i1], self.fid[i2], self.he[i1, 0] == self.he[i2, 0]


# ---------------------------------------------------------------------------- steps
def weld(raw, tol):
    """Merges vertices closer than tol. Kept vertices keep their exact input coordinates."""
    v = raw.reshape(-1, 3).astype(np.float32)
    uniq, inv = np.unique(v, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    uniq = uniq.astype(np.float64)
    merged = 0
    if tol > 0 and len(uniq) > 1:
        from scipy.spatial import cKDTree

        pairs = cKDTree(uniq).query_pairs(tol, output_type="ndarray")
        if len(pairs):
            n, lab = components(len(uniq), pairs[:, 0], pairs[:, 1])
            order = np.argsort(lab, kind="stable")
            rep = order[np.unique(lab[order], return_index=True)[1]]
            merged = len(uniq) - n
            uniq = uniq[rep]
            inv = lab[inv]
    return uniq, inv.reshape(-1, 3).astype(np.int64), merged


def clean_faces(faces, nv):
    """Drops degenerate faces and duplicates: copies with the same orientation keep one,
    opposite pairs (internal walls between touching bodies) cancel out."""
    deg = (faces[:, 0] == faces[:, 1]) | (faces[:, 1] == faces[:, 2]) | (faces[:, 0] == faces[:, 2])
    degenerate = int(deg.sum())
    faces = faces[~deg]
    if len(faces) == 0:
        return faces, degenerate, 0
    s = np.sort(faces, axis=1)
    even = (
        ((faces[:, 0] == s[:, 0]) & (faces[:, 1] == s[:, 1]))
        | ((faces[:, 0] == s[:, 1]) & (faces[:, 1] == s[:, 2]))
        | ((faces[:, 0] == s[:, 2]) & (faces[:, 1] == s[:, 0]))
    )
    sign = np.where(even, 1, -1)
    key = row_keys(s, nv)
    if key is None:
        _, first, inv = np.unique(s, axis=0, return_index=True, return_inverse=True)
    else:
        _, first, inv = np.unique(key, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    net = np.bincount(inv, weights=sign).astype(np.int64)
    if len(first) == len(faces):
        return faces, degenerate, 0
    keep = net != 0
    base = s[first[keep]]
    out = np.where((net[keep] > 0)[:, None], base, base[:, [0, 2, 1]])
    return out, degenerate, len(faces) - len(out)


def drop_open_sheets(verts, faces, max_area_fraction=0.02):
    """Removes small open surface pieces (fins, stray faces) that cannot enclose volume.

    Faces are grouped through edges shared by exactly two faces, so a fin glued to an
    edge (three faces on that edge) becomes its own group. An open group is dropped when
    it is tiny, or sheet-like: any flat patch has perimeter^2 / area >= 4*pi, whereas a
    body with a few holes has a much smaller ratio. Groups holding most of the area stay.
    """
    F = len(faces)
    if F == 0:
        return faces, 0
    et = EdgeTable(faces, len(verts))
    f1, f2, _ = et.pairs()
    ncomp, labels = components(F, f1, f2)
    border = et.order[np.repeat(et.counts != 2, et.counts)]
    blabels = labels[et.fid[border]]
    bcount = np.bincount(blabels, minlength=ncomp)
    blen = np.bincount(blabels, weights=np.linalg.norm(verts[et.he[border, 0]] - verts[et.he[border, 1]], axis=1), minlength=ncomp)
    area = face_areas(verts, faces)
    carea = np.bincount(labels, weights=area, minlength=ncomp)
    total = max(carea.sum(), 1e-12)
    sheet_like = blen**2 > 0.9 * 4 * np.pi * np.maximum(carea, 1e-12)
    drop = (bcount > 0) & ((carea < max_area_fraction * total) | (sheet_like & (carea < 0.3 * total)))
    if not drop.any():
        return faces, 0
    return faces[~drop[labels]], int(drop.sum())


def orient(verts, faces):
    """Consistent winding inside each patch of faces joined by two-face edges.

    Each face gets two graph nodes (kept, flipped); neighbours that agree link kept-kept,
    neighbours that disagree link kept-flipped. Connected components then give a consistent
    choice without a BFS loop. Each patch keeps the orientation of most of its area.
    Returns faces, flipped count, faces of non-orientable patches, and patch labels.
    """
    F = len(faces)
    if F == 0:
        return faces, 0, 0, np.zeros(0, np.int64)
    et = EdgeTable(faces, len(verts))
    f1, f2, same = et.pairs()
    a0 = 2 * f1
    b0 = np.where(same, 2 * f2 + 1, 2 * f2)
    i = np.concatenate([a0, a0 + 1])
    j = np.concatenate([b0, np.where(same, 2 * f2, 2 * f2 + 1)])
    _, lab = components(2 * F, i, j)
    l0, l1 = lab[0::2], lab[1::2]
    orientable = l0 != l1
    patch = np.minimum(l0, l1)
    flip = orientable & (l0 != patch)
    area = face_areas(verts, faces)
    w = area + 1e-12 * max(area.mean(), 1e-30)
    _, pl = np.unique(patch, return_inverse=True)
    pl = pl.reshape(-1)
    flipped_area = np.bincount(pl, weights=w * flip)
    total = np.bincount(pl, weights=w)
    invert = flipped_area > 0.5 * total
    flip = np.where(orientable, flip ^ invert[pl], False)
    faces = faces.copy()
    faces[flip] = faces[flip][:, ::-1]
    return faces, int(flip.sum()), int((~orientable).sum()), pl


def boundary_loops(faces, nv, max_len=200_000):
    """Closed chains of unmatched half-edges (a->b without b->a), with multiplicity.
    Returns (loops, open chains, largest excess of one direction over the other on an edge)."""
    from collections import defaultdict

    et = EdgeTable(faces, nv)
    fwd = np.bincount(et.edge, weights=et.forward, minlength=len(et.keys)).astype(np.int64)
    bwd = et.counts - fwd
    excess = fwd - bwd
    bad = np.nonzero(excess)[0]
    if len(bad) == 0:
        return [], 0, 0
    lo = et.keys[bad] // nv
    hi = et.keys[bad] % nv
    nxt = defaultdict(list)
    for a, b, x in zip(lo.tolist(), hi.tolist(), excess[bad].tolist()):
        for _ in range(abs(x)):
            if x > 0:
                nxt[a].append(b)
            else:
                nxt[b].append(a)
    loops, open_chains = [], 0
    for start in list(nxt.keys()):
        while nxt[start]:
            loop = [start]
            cur = nxt[start].pop()
            while cur != start and len(loop) < max_len:
                loop.append(cur)
                if not nxt[cur]:
                    break
                cur = nxt[cur].pop()
            if cur == start and len(loop) >= 3:
                loops += split_loop(loop)
            else:
                open_chains += 1
    return loops, open_chains, int(np.abs(excess[bad]).max())


def split_loop(loop):
    """Splits a loop that visits a vertex twice (two holes touching at a corner) into simple loops."""
    out, stack, pos = [], [], {}
    for v in loop:
        if v in pos:
            i = pos[v]
            if len(stack) - i >= 3:
                out.append(stack[i:])
            for u in stack[i + 1:]:
                del pos[u]
            stack = stack[:i + 1]
        else:
            pos[v] = len(stack)
            stack.append(v)
    if len(stack) >= 3:
        out.append(stack)
    return out


def cap_loop(verts, loop):
    """Triangulates the cap of a boundary loop (manifold3d's ear clipping on the loop's best plane).

    The cap walks the loop backwards so its edges pair with the existing faces.
    Returns (faces, area, planar).
    """
    import manifold3d as m3d

    idx = np.array(loop[::-1], dtype=np.int64)
    p = verts[idx]
    n = len(idx)
    if n == 3:
        tri = np.array([[0, 1, 2]])
    else:
        c = p.mean(0)
        q = p - c
        normal = np.cross(q, np.roll(q, -1, axis=0)).sum(0)
        nn = np.linalg.norm(normal)
        if nn < 1e-30:
            # Flat slit (T-junction crack): any basis works, the cap has no area.
            _, _, vt = np.linalg.svd(q, full_matrices=False)
            normal = vt[2]
        else:
            normal = normal / nn
        u = np.cross(normal, [1.0, 0.0, 0.0] if abs(normal[0]) < 0.9 else [0.0, 1.0, 0.0])
        u /= np.linalg.norm(u)
        v = np.cross(normal, u)
        try:
            tri = np.asarray(m3d.triangulate([np.stack([q @ u, q @ v], 1)]), dtype=np.int64).reshape(-1, 3)
        except Exception:  # noqa: BLE001
            tri = np.zeros((0, 3), np.int64)
        if len(tri) != n - 2:
            tri = np.stack([np.zeros(n - 2, np.int64), np.arange(1, n - 1), np.arange(2, n)], 1)
    faces = idx[tri]
    area = float(face_areas(verts, faces).sum())
    size = float(np.linalg.norm(p.max(0) - p.min(0)))
    if n == 3:
        planar = True
    else:
        planar = float(np.abs((p - p.mean(0)) @ normal).max()) <= 1e-3 * max(size, 1e-30)
    return faces, area, planar


def fill_holes(verts, faces, limits=None):
    """Caps every boundary loop. With limits (local repair), refuses large holes."""
    loops, open_chains, excess = boundary_loops(faces, len(verts))
    if limits and excess > 1:
        # Two faces walking an edge the same way across a non-manifold seam: the patches
        # disagree on orientation, this is not a hole.
        raise LocalRepairFailed("inconsistent_orientation")
    if not loops:
        return faces, 0, open_chains, 0.0
    total = float(face_areas(verts, faces).sum())
    extra, largest = [], 0.0
    for loop in loops:
        if limits and len(loop) > limits["max_loop"]:
            raise LocalRepairFailed("large_hole", f"{len(loop)} edges")
        f, area, planar = cap_loop(verts, loop)
        frac = area / max(total, 1e-30)
        largest = max(largest, frac)
        if limits and frac > (limits["planar_area"] if planar else limits["area"]):
            raise LocalRepairFailed("large_hole", f"{frac:.3f} of the surface")
        extra.append(f)
    return np.concatenate([faces] + extra), len(loops), open_chains, largest


def closed_shells(faces, nv):
    """Groups faces into closed shells: patches joined by two-face edges, merged where an
    edge is only balanced across patches (non-manifold edges). Returns labels and whether
    every shell is closed (each edge walked as often in both directions)."""
    F = len(faces)
    et = EdgeTable(faces, nv)
    f1, f2, same = et.pairs()
    _, patch = components(F, f1[~same], f2[~same])
    sign = np.where(et.forward, 1, -1)
    pe = patch[et.fid].astype(np.int64) * len(et.keys) + et.edge
    upe, inv = np.unique(pe, return_inverse=True)
    bal = np.bincount(inv.reshape(-1), weights=sign)
    loose = np.nonzero(bal != 0)[0]
    if len(loose):
        edges = np.unique(upe[loose] % len(et.keys))
        hit = np.isin(et.edge, edges)
        he_e, he_p = et.edge[hit], patch[et.fid[hit]]
        o = np.argsort(he_e, kind="stable")
        he_e, he_p = he_e[o], he_p[o]
        link = he_e[1:] == he_e[:-1]
        _, merged = components(int(patch.max()) + 1, he_p[:-1][link], he_p[1:][link])
        patch = merged[patch]
    pe = patch[et.fid].astype(np.int64) * len(et.keys) + et.edge
    _, inv = np.unique(pe, return_inverse=True)
    closed = not np.any(np.bincount(inv.reshape(-1), weights=sign) != 0)
    _, labels = np.unique(patch, return_inverse=True)
    return labels.reshape(-1), closed


# ---------------------------------------------------------------------------- intersections
def _plane_interval(T, d, D, eps):
    """Interval, along the line direction D, where triangles T (n, 3, 3) meet the other plane,
    given the signed distances d (n, 3) of their corners to it."""
    s = torch.where(d > eps, 1, torch.where(d < -eps, -1, 0))
    proj = (T * D[:, None, :]).sum(2)
    big = torch.full_like(proj[:, 0], 1e30)
    on = s == 0
    lo = torch.where(on, proj, big[:, None]).amin(1)
    hi = torch.where(on, proj, -big[:, None]).amax(1)
    for i, j in ((0, 1), (1, 2), (2, 0)):
        cross = s[:, i] * s[:, j] < 0
        den = torch.where(cross, d[:, i] - d[:, j], torch.ones_like(d[:, i]))
        x = proj[:, i] + (proj[:, j] - proj[:, i]) * (d[:, i] / den)
        lo = torch.where(cross, torch.minimum(lo, x), lo)
        hi = torch.where(cross, torch.maximum(hi, x), hi)
    return lo, hi


def tri_tri_depth(T1, T2, eps=1e-6):
    """How deep two triangles cross each other (0 when they do not).

    Each triangle must have corners strictly on both sides of the other's plane, and the two
    segments where they meet the other plane must overlap along the planes' common line
    (interval test of Moller 1997). Touching, edge contact and coplanar faces give 0. The
    depth is the smaller of the two penetrations. Coordinates should be normalised to a
    unit-size box; eps is in those units."""
    a1, a2 = T1[:, 0], T2[:, 0]
    n1 = torch.cross(T1[:, 1] - a1, T1[:, 2] - a1, dim=1)
    n2 = torch.cross(T2[:, 1] - a2, T2[:, 2] - a2, dim=1)
    n1 = n1 / n1.norm(dim=1, keepdim=True).clamp(min=1e-300)
    n2 = n2 / n2.norm(dim=1, keepdim=True).clamp(min=1e-300)
    d1 = ((T1 - a2[:, None, :]) * n2[:, None, :]).sum(2)  # corners of T1 against the plane of T2
    d2 = ((T2 - a1[:, None, :]) * n1[:, None, :]).sum(2)
    pen1 = torch.minimum(d1.amax(1), -d1.amin(1))
    pen2 = torch.minimum(d2.amax(1), -d2.amin(1))
    D = torch.cross(n1, n2, dim=1)
    dn = D.norm(dim=1)
    D = D / dn.clamp(min=1e-300)[:, None]
    lo1, hi1 = _plane_interval(T1, d1, D, eps)
    lo2, hi2 = _plane_interval(T2, d2, D, eps)
    overlap = torch.minimum(hi1, hi2) - torch.maximum(lo1, lo2)
    hit = (pen1 > eps) & (pen2 > eps) & (overlap > eps) & (dn > 1e-9)
    return torch.where(hit, torch.minimum(pen1, pen2), torch.zeros_like(pen1))


def _cell_entries(tlo, thi, idx, cell, K):
    """(cell key, face) for every grid cell touched by the boxes of faces idx, sorted by key."""
    c0 = torch.floor(tlo[idx] / cell).long()
    ext = torch.floor(thi[idx] / cell).long() - c0 + 1
    cnt = ext.prod(1)
    f = torch.repeat_interleave(idx, cnt)
    first = torch.repeat_interleave(torch.cumsum(cnt, 0) - cnt, cnt)
    local = torch.arange(len(f), device=idx.device) - first
    e = torch.repeat_interleave(ext, cnt, dim=0)
    o = torch.repeat_interleave(c0, cnt, dim=0)
    ix = o[:, 0] + local // (e[:, 1] * e[:, 2])
    iy = o[:, 1] + (local // e[:, 2]) % e[:, 1]
    iz = o[:, 2] + local % e[:, 2]
    key, order = torch.sort((ix * K + iy) * K + iz)
    return key, f[order]


def _cell_pairs(ka, ea, kb, eb, batch):
    """Yields (face a, face b, cell key) for entries of A and B in the same cell, in batches."""
    dev = ka.device
    s = torch.searchsorted(kb, ka, right=False)
    n = torch.searchsorted(kb, ka, right=True) - s
    cum = torch.cumsum(n, 0)
    start = 0
    while start < len(ka):
        done = int(cum[start - 1]) if start else 0
        end = int(torch.searchsorted(cum, torch.tensor(done + batch, device=dev), right=True))
        end = max(end, start + 1)
        nn = n[start:end]
        tot = int(nn.sum())
        if tot:
            ai = torch.repeat_interleave(torch.arange(start, end, device=dev), nn)
            first = torch.repeat_interleave(torch.cumsum(nn, 0) - nn, nn)
            bi = s[ai] + torch.arange(tot, device=dev) - first
            yield ea[ai], eb[bi], ka[ai]
        start = end


def find_intersections(verts, faces, dev, batch=None):
    """Pairs of crossing faces that share no vertex, their depth (relative to the bounding box
    diagonal) and the number of pairs tested.

    Broad phase: a hierarchy of uniform grids. Each face goes to the level whose cell is at
    least its size, so it touches at most 8 cells; faces are tested against faces of their
    own level and of the finer levels. A pair is tested once, in the cell holding the lower
    corner of the overlap of the two boxes.
    """
    F = len(faces)
    if batch is None:
        batch = 2_000_000 if dev.type == "cuda" else 1_000_000
    if F < 2:
        return np.zeros((0, 2), np.int64), np.zeros(0), 0
    lo_all = verts.min(0)
    diag = max(float(np.linalg.norm(verts.max(0) - lo_all)), 1e-30)
    X = torch.from_numpy((verts - lo_all) / diag).to(dev, torch.float64)
    Fi = torch.from_numpy(np.ascontiguousarray(faces)).to(dev)
    T = X[Fi]
    tlo, thi = T.min(1).values, T.max(1).values
    ext = (thi - tlo).max(1).values
    sample = ext[torch.randperm(F, device=dev)[:200_000]] if F > 200_000 else ext
    base = max(float(torch.quantile(sample.float(), 0.1)) * 2.0, 1e-5)
    level = torch.ceil(torch.log2((ext / base).clamp(min=1.0))).long()
    hits, tested = [], 0
    for lb in range(int(level.max()) + 1):
        B = torch.nonzero(level == lb).flatten()
        if len(B) == 0:
            continue
        cell = base * (2.0 ** lb)
        K = int(1.0 / cell) + 4
        kb, eb = _cell_entries(tlo, thi, B, cell, K)
        for la in range(lb + 1):
            if la == lb:
                ka, ea = kb, eb
            else:
                A = torch.nonzero(level == la).flatten()
                if len(A) == 0:
                    continue
                ka, ea = _cell_entries(tlo, thi, A, cell, K)
            for f1, f2, key in _cell_pairs(ka, ea, kb, eb, batch):
                if la == lb:
                    keep = f1 < f2
                    f1, f2, key = f1[keep], f2[keep], key[keep]
                olo = torch.maximum(tlo[f1], tlo[f2])
                ok = (olo <= torch.minimum(thi[f1], thi[f2])).all(1)
                h = torch.floor(olo / cell).long()
                ok &= (h[:, 0] * K + h[:, 1]) * K + h[:, 2] == key
                f1, f2 = f1[ok], f2[ok]
                shared = (Fi[f1][:, :, None] == Fi[f2][:, None, :]).any(2).any(1)
                f1, f2 = f1[~shared], f2[~shared]
                if len(f1) == 0:
                    continue
                tested += len(f1)
                depth = tri_tri_depth(T[f1], T[f2])
                hit = depth > 0
                if bool(hit.any()):
                    hits.append((torch.stack([f1[hit], f2[hit]], 1).cpu().numpy(), depth[hit].cpu().numpy()))
    if not hits:
        return np.zeros((0, 2), np.int64), np.zeros(0), tested
    return np.concatenate([h[0] for h in hits]), np.concatenate([h[1] for h in hits]), tested


# ---------------------------------------------------------------------------- solids
def to_manifold(verts, faces):
    import manifold3d as m3d

    used, inv = np.unique(faces, return_inverse=True)
    return m3d.Manifold(m3d.Mesh(vert_properties=verts[used].astype(np.float32), tri_verts=inv.reshape(-1, 3).astype(np.uint32)))


def from_manifold(m):
    mm = m.to_mesh()
    return np.asarray(mm.vert_properties)[:, :3].astype(np.float64), np.asarray(mm.tri_verts).astype(np.int64)


def compact(verts, faces):
    used, inv = np.unique(faces, return_inverse=True)
    return verts[used], inv.reshape(-1, 3)


def split_by_label(faces, labels, n):
    order = np.argsort(labels, kind="stable")
    return np.split(faces[order], np.cumsum(np.bincount(labels, minlength=n))[:-1])


def nest(pieces, dev):
    """Decides, for closed pieces that do not cross each other, which are solids, which are
    cavities and which are redundant, with the nonzero rule used by slicers and by the
    winding number: walking from outside, a point is inside when the sum of the orientations
    (+1 outward, -1 inward) of the surfaces around it is positive. Pieces are processed from
    the largest to the smallest; containment comes from the winding number of each larger
    piece at three points of the smaller one. Returns [(index, sign)] and counts."""
    from fast_winding import WindingTree

    n = len(pieces)
    vol = np.array([signed_volumes(v, f, np.zeros(len(f), np.int64), 1)[0] for v, f in pieces])
    lo = np.array([v.min(0) for v, _ in pieces])
    hi = np.array([v.max(0) for v, _ in pieces])
    tol = 1e-6 * float(np.linalg.norm(hi.max(0) - lo.min(0)))
    kept, ksign = [], []
    trees = {}
    flipped = redundant = cavities = 0
    for i in np.argsort(-np.abs(vol), kind="stable").tolist():
        v, f = pieces[i]
        W = 0
        if kept:
            ka = np.array(kept)
            cand = np.nonzero((lo[ka] <= lo[i] + tol).all(1) & (hi[i] <= hi[ka] + tol).all(1))[0]
            if len(cand):
                big = np.argsort(-face_areas(v, f))[:3]
                pts = torch.from_numpy(v[f[big]].mean(1)).float().to(dev)
                for c in cand.tolist():
                    j = kept[c]
                    if j not in trees:
                        vj, fj = pieces[j]
                        trees[j] = WindingTree(torch.from_numpy(vj[fj]).float().to(dev))
                    w = trees[j].eval_points(pts).abs().median()
                    if float(w) > 0.5:
                        W += ksign[c]
        s = 1 if vol[i] > 0 else -1
        if s < 0 and W <= 0:
            s = 1  # an inside-out body, not a cavity
            flipped += 1
        if (W > 0) != (W + s > 0):
            kept.append(i)
            ksign.append(s)  # final orientation: +1 outer boundary, -1 cavity
            cavities += s < 0
        else:
            redundant += 1
    flips = [s != (1 if vol[i] > 0 else -1) for i, s in zip(kept, ksign)]
    return list(zip(kept, flips)), {"shellsFlipped": flipped, "redundantShells": redundant, "cavities": int(cavities)}


def finalize(verts, faces):
    """The mesh as the editor will read it back: float32 STL, vertices welded by exact
    position, triangles that collapse dropped (their two remaining edges cancel out), then
    manifold3d. Returns (verts, faces, manifold, collapsed) or raises LocalRepairFailed."""
    import manifold3d as m3d

    soup = verts.astype(np.float32)[faces].reshape(-1, 3)
    uniq, inv = np.unique(soup, axis=0, return_inverse=True)
    t = inv.reshape(-1, 3)
    ok = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])
    t = np.ascontiguousarray(t[ok])
    m = m3d.Manifold(m3d.Mesh(vert_properties=uniq, tri_verts=t.astype(np.uint32)))
    status = str(m.status())
    if "NoError" not in status:
        raise LocalRepairFailed("invalid_result", status.split(".")[-1])
    if m.volume() <= 0:
        raise LocalRepairFailed("invalid_result", "no volume")
    return uniq.astype(np.float64), t, m, int((~ok).sum())


LOCAL_LIMITS = {"max_loop": 2000, "area": 0.05, "planar_area": 0.25}
# Self-intersections shallower than this (fraction of the bounding box diagonal, about a tenth
# of a voxel at the finest remesh resolution) are kept: rebuilding the whole model to remove
# them would cost far more accuracy than they do.
SELF_INTERSECTION_DEPTH = 1e-4


def local_repair(raw, dev, tol, progress=lambda f, s: None):
    """Light repair that keeps the input triangles. Returns (verts, faces, manifold, stats) or
    raises LocalRepairFailed (with the cleaned mesh attached for the remesh)."""
    verts, faces, st, nonorientable = clean_mesh(raw, tol)
    cleaned = (verts, faces, dict(st))
    try:
        return _local_repair(verts, faces, st, nonorientable, dev, progress)
    except LocalRepairFailed as e:
        e.cleaned = cleaned
        raise


def clean_mesh(raw, tol):
    """Steps shared by both paths: weld, degenerate and duplicate faces, open sheets, orientation."""
    st = {}
    verts, faces, st["weldedVertices"] = weld(raw, tol)
    faces, st["degenerateFaces"], st["duplicateFaces"] = clean_faces(faces, len(verts))
    faces, st["openSheetsRemoved"] = drop_open_sheets(verts, faces)
    faces, st["facesFlipped"], nonorientable, _ = orient(verts, faces)
    return verts, faces, st, nonorientable


def _local_repair(verts, faces, st, nonorientable, dev, progress):
    import manifold3d as m3d

    if len(faces) < 4:
        raise LocalRepairFailed("empty")
    if nonorientable:
        raise LocalRepairFailed("non_orientable", f"{nonorientable} faces")
    progress(0.12, "holes")
    faces, st["holesFilled"], open_chains, _ = fill_holes(verts, faces, LOCAL_LIMITS)
    if open_chains:
        raise LocalRepairFailed("open_boundary", f"{open_chains} chains")
    labels, closed = closed_shells(faces, len(verts))
    if not closed:
        raise LocalRepairFailed("open_boundary")
    ns = int(labels.max()) + 1
    vol = signed_volumes(verts, faces, labels, ns)
    total = float(np.abs(vol).sum())
    debris = np.abs(vol) < min(1.0, 1e-5 * total)
    st["debrisRemoved"] = int(debris.sum())
    if debris.all():
        raise LocalRepairFailed("empty")
    if debris.any():
        keep = ~debris[labels]
        faces = faces[keep]
        remap = np.cumsum(~debris) - 1
        labels = remap[labels[keep]]
        vol = vol[~debris]
        ns = len(vol)
    progress(0.2, "intersections")
    pairs, depth, st["pairsTested"] = find_intersections(verts, faces, dev)
    clusters = np.arange(ns)
    if len(pairs):
        s1, s2 = labels[pairs[:, 0]], labels[pairs[:, 1]]
        same = s1 == s2
        deep = same & (depth > SELF_INTERSECTION_DEPTH)
        st["selfIntersections"] = int(deep.sum())
        st["shallowSelfIntersections"] = int((same & ~deep).sum())
        if deep.any():
            raise LocalRepairFailed("self_intersection", f"{int(deep.sum())} face pairs, depth up to {float(depth[deep].max()):.1e}")
        if (~same).any():
            _, clusters = components(ns, s1[~same], s2[~same])
    progress(0.3, "shells")
    shells = split_by_label(faces, labels, ns)
    pieces, united = [], 0
    for c, members in enumerate(split_by_label(np.arange(ns)[:, None], clusters, int(clusters.max()) + 1)):
        members = members[:, 0]
        if len(members) == 1:
            pieces.append(compact(verts, shells[members[0]]))
            continue
        mans = []
        for m in members.tolist():
            f = shells[m] if vol[m] > 0 else shells[m][:, ::-1]
            man = to_manifold(verts, f)
            if "NoError" not in str(man.status()):
                raise LocalRepairFailed("not_manifold", str(man.status()))
            mans.append(man)
        u = m3d.Manifold.batch_boolean(mans, m3d.OpType.Add)
        united += len(members)
        pieces += [from_manifold(p) for p in u.decompose()]
    st["shellsUnited"] = united
    progress(0.35, "nesting")
    kept, nst = nest(pieces, dev) if len(pieces) > 1 else ([(0, signed_volumes(*pieces[0], np.zeros(len(pieces[0][1]), np.int64), 1)[0] < 0)], {})
    st.update({"shellsFlipped": 0, "redundantShells": 0, "cavities": 0, **nst})
    if len(pieces) == 1 and kept[0][1]:
        st["shellsFlipped"] = 1
    vs, fs, off = [], [], 0
    for i, flip in kept:
        v, f = pieces[i]
        vs.append(v)
        fs.append((f[:, ::-1] if flip else f) + off)
        off += len(v)
    verts, faces = np.concatenate(vs), np.ascontiguousarray(np.concatenate(fs))
    progress(0.4, "check")
    verts, faces, solid, st["collapsedFaces"] = finalize(verts, faces)
    return verts, faces, solid, st


def prepare_soup(raw, tol, cleaned=None):
    """First steps of the repair before the voxel remesh: clean_mesh() (or its result from a
    failed local repair), cap every hole, and turn every closed part outward.
    Returns verts, faces, stats."""
    if cleaned is not None:
        verts, faces, st = cleaned
    else:
        verts, faces, st, _ = clean_mesh(raw, tol)
    if len(faces) == 0:
        return verts, faces, st
    faces, st["holesFilled"], _, _ = fill_holes(verts, faces)
    labels, _ = closed_shells(faces, len(verts))
    vol = signed_volumes(verts, faces, labels, int(labels.max()) + 1)
    inverted = vol[labels] < 0
    faces = faces.copy()
    faces[inverted] = faces[inverted][:, ::-1]
    return verts, faces, st

