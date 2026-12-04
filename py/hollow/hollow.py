#!/usr/bin/env python3
"""SplitSTL resin hollowing (CPU).

Turns a closed mesh into a hollow shell with a uniform wall and drain/vent
holes, for SLA/MSLA printing. The outer surface is kept exactly; only the inner
(offset) surface is generated.

    python hollow.py --in model.stl --out outdir --wall 2.0 --holes 2 --hole-d 3.0
                     [--hole-side bottom|top|auto] [--resolution auto|N|0.3mm]
                     [--infill none] [--max-voxels 30000000] [--min-cavity MM3]
                     [--plug-clearance 0.2] [--no-plugs] [--save-cavity]

  --holes       holes per cavity (each separate cavity gets its own; 0 = none)
  --hole-side   bottom = lowest Z of the model as given (build-plate side in a
                slicer), top = highest Z, auto = the side with the larger flat face
  --resolution  auto (wall/6, raised to respect --max-voxels), N voxels along the
                longest side, or a voxel size such as 0.3mm

Writes outdir/hollow.stl and outdir/plugs.stl (one cylinder per hole, diameter
hole-d minus plug-clearance, length = wall at the hole, laid out at z=0).

stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line
    {"ok": true, "stl": ..., "plugs": ..., "volume_before_mm3": ..., "volume_after_mm3": ...,
     "resin_saved_pct": ..., "wall_mm": ..., "holes": [[x,y,z,dx,dy,dz], ...],
     "hole_wall_mm": [...], "cavities": n, "warnings": [...], "peak_mem_mb": ..., "seconds": ..., ...}
    holes: point where the hole axis leaves the outer surface + unit outward axis.
or  {"ok": false, "error": "<code>", "detail": "..."} with exit code 1.
Error codes: bad_args, read_failed, not_closed, too_large, no_cavity, internal.

Method (same idea as OpenVDB hollowing, without OpenVDB since it has no
Windows wheel):
 1. Winding-number voxelization of the solid (scanlines along Z).
 2. Distance to the outer surface for inside voxels, from a KD-tree over dense
    surface samples (sample spacing < voxel, so the error is ~0.01 mm, far below
    the voxel size).
 3. Cavity = {distance > wall}, morphologically opened (erode/dilate by r_open)
    so slivers in thin parts stay solid; small cavities are dropped.
 4. Drain holes: for each cavity, lowest points relative to the chosen side,
    spread apart; each candidate is checked with a bundle of rays (cavity ->
    wall only -> free air), so holes never cut thin features or other cavities.
 5. Marching cubes on the cavity field (inner surface only), manifold3d
    booleans: shell = outer - (cavity U hole cylinders).
Overlapping bodies are unioned first, sealed voids already in the model are
filled (the drained cavity replaces them), and solid pieces left floating in a
cavity are removed.

Licences: numpy, scipy, scikit-image (BSD-3-Clause), trimesh (MIT),
manifold3d (Apache-2.0). No GPL code.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time

import numpy as np

DEFAULT_MAX_VOXELS = 30_000_000
MAX_TRIANGLES = 3_000_000
MAX_SAMPLES = 10_000_000
BLOCK = 2  # coarse cells (BLOCK^3 voxels) for the distance lower bound
JITTER = np.array([0.01234, 0.02171, 0.00713])  # fraction of a voxel, avoids exact edge hits


class HollowError(Exception):
    def __init__(self, code: str, detail: str = ''):
        super().__init__(f'{code}: {detail}')
        self.code = code
        self.detail = detail


def _noop_progress(p: float, stage: str) -> None:
    pass


def print_progress(p: float, stage: str) -> None:
    print(f'PROGRESS {p:.3f} {stage}', flush=True)


# --------------------------------------------------------------------------- IO

def load_mesh(path: str):
    """Load a mesh file (STL/OBJ/3MF/GLB/PLY via trimesh), merged vertices."""
    import trimesh
    if not os.path.isfile(path):
        raise HollowError('read_failed', f'no such file: {path}')
    try:
        m = trimesh.load(path, force='mesh', process=True)
    except Exception as e:  # noqa: BLE001
        raise HollowError('read_failed', str(e)[:300])
    if not isinstance(m, trimesh.Trimesh) or len(m.faces) == 0:
        raise HollowError('read_failed', 'no triangles in file')
    return np.asarray(m.vertices, np.float64), np.asarray(m.faces, np.int64)


def check_closed(V: np.ndarray, F: np.ndarray):
    """Raise not_closed unless the mesh is a closed, consistently wound surface.
    Returns (V, F) with outward orientation."""
    import trimesh
    if len(F) > MAX_TRIANGLES:
        raise HollowError('too_large', f'{len(F)} triangles (max {MAX_TRIANGLES})')
    m = trimesh.Trimesh(V, F, process=False)
    if not m.is_watertight:
        raise HollowError('not_closed', 'the mesh has open edges or edges shared by more than two triangles')
    if not m.is_winding_consistent:
        trimesh.repair.fix_winding(m)
        if not m.is_winding_consistent:
            raise HollowError('not_closed', 'inconsistent triangle orientation')
    if m.volume < 0:
        m.invert()
    return np.asarray(m.vertices, np.float64), np.asarray(m.faces, np.int64)


def write_stl(path: str, verts: np.ndarray, faces: np.ndarray, header: bytes = b'SplitSTL hollow') -> None:
    tri = np.asarray(verts, np.float64)[np.asarray(faces, np.int64)]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    ln = np.linalg.norm(n, axis=1)
    ln[ln == 0] = 1.0
    n /= ln[:, None]
    rec = np.zeros(len(faces), np.dtype([('n', '<f4', (3,)), ('v', '<f4', (3, 3)), ('a', '<u2')]))
    rec['n'] = n
    rec['v'] = tri
    with open(path, 'wb') as f:
        f.write(header[:80].ljust(80, b' '))
        f.write(np.uint32(len(faces)).tobytes())
        f.write(rec.tobytes())


def peak_memory_mb() -> float | None:
    try:
        if sys.platform == 'win32':
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [('cb', wintypes.DWORD), ('PageFaultCount', wintypes.DWORD),
                            ('PeakWorkingSetSize', ctypes.c_size_t), ('WorkingSetSize', ctypes.c_size_t),
                            ('QuotaPeakPagedPoolUsage', ctypes.c_size_t), ('QuotaPagedPoolUsage', ctypes.c_size_t),
                            ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t), ('QuotaNonPagedPoolUsage', ctypes.c_size_t),
                            ('PagefileUsage', ctypes.c_size_t), ('PeakPagefileUsage', ctypes.c_size_t)]
            pmc = PMC()
            pmc.cb = ctypes.sizeof(PMC)
            k32 = ctypes.WinDLL('kernel32')
            k32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi = ctypes.WinDLL('psapi')
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
            if psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
                return round(pmc.PeakWorkingSetSize / 2**20, 1)
            return None
        import resource
        r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(r / (2**20 if sys.platform == 'darwin' else 2**10), 1)
    except Exception:  # noqa: BLE001
        return None


# ------------------------------------------------------------------- manifold

def to_manifold(V: np.ndarray, F: np.ndarray):
    from manifold3d import Manifold, Mesh
    mesh = Mesh(vert_properties=np.ascontiguousarray(V, np.float32),
                tri_verts=np.ascontiguousarray(F, np.uint32))
    return Manifold(mesh)


def manifold_arrays(man):
    mesh = man.to_mesh()
    V = np.asarray(mesh.vert_properties, np.float64)[:, :3]
    F = np.asarray(mesh.tri_verts, np.int64)
    return V, F


def edges_closed(F: np.ndarray) -> bool:
    """Every directed edge appears once and its reverse once (closed, oriented 2-manifold edges)."""
    if len(F) == 0:
        return False
    e = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    n = int(F.max()) + 1
    key = e[:, 0] * n + e[:, 1]
    rkey = e[:, 1] * n + e[:, 0]
    if len(np.unique(key)) != len(key):
        return False
    return bool(np.all(np.isin(rkey, key)))


def export_arrays(man):
    """Mesh for writing a float32 STL. Manifold works in double precision and
    may keep two vertices closer than float32 resolution; merging them here
    (and dropping the zero-area triangles that collapse) keeps the STL closed
    once a slicer welds vertices by position."""
    from manifold3d import Error
    for _ in range(3):
        V, F = manifold_arrays(man)
        Vf = V.astype(np.float32)
        uniq, inv = np.unique(Vf, axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        F2 = inv[F]
        good = (F2[:, 0] != F2[:, 1]) & (F2[:, 1] != F2[:, 2]) & (F2[:, 2] != F2[:, 0])
        F2 = F2[good]
        if edges_closed(F2):
            return uniq.astype(np.float64), F2
        # let manifold3d collapse what float32 rounding made degenerate, then retry
        m2 = to_manifold(Vf, F)
        if m2.status() != Error.NoError:
            break
        man = m2
    raise HollowError('internal', 'output mesh could not be made watertight in float32')


def build_outer(V: np.ndarray, F: np.ndarray):
    """Manifold of the input. Several overlapping bodies are unioned so the
    distance field only sees the real outer surface; inward-facing inner
    shells (sealed voids already in the model) are filled, the drained cavity
    replaces them. Returns (manifold, bodies, voids_filled)."""
    from manifold3d import Error, OpType, Manifold
    man = to_manifold(V, F)
    if man.status() != Error.NoError:
        raise HollowError('not_closed', f'not a closed 2-manifold ({man.status().name})')
    parts = man.decompose()
    pos = [p for p in parts if p.volume() > 0]
    n_voids = len(parts) - len(pos)
    if len(parts) > 1:
        if not pos:
            raise HollowError('not_closed', 'mesh has no volume')
        man = Manifold.batch_boolean(pos, OpType.Add)
        if man.status() != Error.NoError:
            raise HollowError('internal', f'union failed ({man.status().name})')
    return man, len(pos), n_voids


# ----------------------------------------------------------------- voxelize

def winding_voxelize(V: np.ndarray, F: np.ndarray, origin, h: float, shape, axis: int = 2,
                     chunk: int = 3_000_000) -> np.ndarray:
    """Inside test at grid points origin + idx*h (winding number > 0), by
    casting scanlines along `axis`. Returns a bool array of `shape`."""
    origin = np.asarray(origin, np.float64)
    shape = tuple(int(s) for s in shape)
    if axis != 2:
        perm = [a for a in (0, 1, 2) if a != axis] + [axis]
        inv = np.argsort(perm)
        res = winding_voxelize(V[:, perm], F, origin[perm], h, tuple(shape[p] for p in perm), 2, chunk)
        return np.ascontiguousarray(np.transpose(res, inv))
    nx, ny, nz = shape
    ox, oy, oz = origin
    T = V[F]
    x0, y0, z0 = T[:, 0, 0], T[:, 0, 1], T[:, 0, 2]
    x1, y1, z1 = T[:, 1, 0], T[:, 1, 1], T[:, 1, 2]
    x2, y2, z2 = T[:, 2, 0], T[:, 2, 1], T[:, 2, 2]
    a2 = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    xmin = np.minimum(np.minimum(x0, x1), x2)
    xmax = np.maximum(np.maximum(x0, x1), x2)
    ymin = np.minimum(np.minimum(y0, y1), y2)
    ymax = np.maximum(np.maximum(y0, y1), y2)
    i_lo = np.maximum(np.ceil((xmin - ox) / h).astype(np.int64), 0)
    i_hi = np.minimum(np.floor((xmax - ox) / h).astype(np.int64), nx - 1)
    j_lo = np.maximum(np.ceil((ymin - oy) / h).astype(np.int64), 0)
    j_hi = np.minimum(np.floor((ymax - oy) / h).astype(np.int64), ny - 1)
    ni = i_hi - i_lo + 1
    nj = j_hi - j_lo + 1
    cnt = np.where((a2 != 0) & (ni > 0) & (nj > 0), ni * nj, 0)
    tids = np.nonzero(cnt)[0]
    delta = np.zeros(shape, np.int16)
    if len(tids):
        csum = np.cumsum(cnt[tids])
        start = 0
        while start < len(tids):
            base = csum[start - 1] if start > 0 else 0
            end = int(np.searchsorted(csum, base + chunk, side='right'))
            end = max(end, start + 1)
            sel = tids[start:end]
            c = cnt[sel]
            rep = np.repeat(np.arange(len(sel)), c)
            offs = np.arange(int(c.sum())) - np.repeat(np.cumsum(c) - c, c)
            t = sel[rep]
            njt = nj[t]
            ii = i_lo[t] + offs // njt
            jj = j_lo[t] + offs % njt
            px = ox + ii * h
            py = oy + jj * h
            X0, Y0 = x0[t] - px, y0[t] - py
            X1, Y1 = x1[t] - px, y1[t] - py
            X2, Y2 = x2[t] - px, y2[t] - py
            w0 = X1 * Y2 - X2 * Y1
            w1 = X2 * Y0 - X0 * Y2
            w2 = X0 * Y1 - X1 * Y0
            A = a2[t]
            sg = np.sign(A)
            ok = (w0 * sg >= 0) & (w1 * sg >= 0) & (w2 * sg >= 0)
            zc = (w0 * z0[t] + w1 * z1[t] + w2 * z2[t]) / A
            k = np.ceil((zc - oz) / h).astype(np.int64)
            ok &= k < nz
            k = np.maximum(k, 0)
            np.add.at(delta, (ii[ok], jj[ok], k[ok]), (-sg[ok]).astype(np.int16))
            start = end
    np.cumsum(delta, axis=2, dtype=np.int16, out=delta)
    return delta > 0


def surface_samples(V: np.ndarray, F: np.ndarray, spacing: float, chunk: int = 4_000_000):
    """Vertices plus grid points on every triangle larger than `spacing`, so
    every surface point has a sample within `spacing` (returned as the second
    value; it grows only if the sample cap is hit). The grid runs along the
    triangle's shortest edge and one long edge, so long slivers cost points in
    proportion to their area."""
    T = V[F]
    el = np.stack([np.linalg.norm(T[:, 1] - T[:, 0], axis=1),     # edge v0-v1
                   np.linalg.norm(T[:, 2] - T[:, 1], axis=1),     # edge v1-v2
                   np.linalg.norm(T[:, 0] - T[:, 2], axis=1)], axis=1)
    k = np.argmin(el, axis=1)
    roll = np.stack([(k + 0) % 3, (k + 1) % 3, (k + 2) % 3], axis=1)
    T = np.take_along_axis(T, roll[:, :, None], axis=1)            # shortest edge = new v0-v1
    U = T[:, 1] - T[:, 0]
    W = T[:, 2] - T[:, 0]
    lu = np.linalg.norm(U, axis=1)
    lw = np.linalg.norm(W, axis=1)
    while True:
        nu = np.maximum(np.ceil(lu / spacing).astype(np.int64), 1)
        nw = np.maximum(np.ceil(lw / spacing).astype(np.int64), 1)
        big = (nu > 1) | (nw > 1) | (el.max(axis=1) > spacing)
        cnt = np.where(big, (nu + 1) * (nw + 1), 0)
        if len(V) + int(cnt.sum()) // 2 <= MAX_SAMPLES:
            break
        spacing *= 1.25
    pts = [V]
    tids = np.nonzero(cnt)[0]
    if len(tids):
        csum = np.cumsum(cnt[tids])
        start = 0
        while start < len(tids):
            base = csum[start - 1] if start > 0 else 0
            end = max(int(np.searchsorted(csum, base + chunk, side='right')), start + 1)
            sel = tids[start:end]
            c = cnt[sel]
            rep = np.repeat(np.arange(len(sel)), c)
            offs = np.arange(int(c.sum())) - np.repeat(np.cumsum(c) - c, c)
            t = sel[rep]
            a, b = nu[t], nw[t]
            i = offs // (b + 1)
            j = offs % (b + 1)
            keep = (i * b + j * a <= a * b) & ~(((i == 0) & (j == 0)) | ((i == a) & (j == 0)) | ((i == 0) & (j == b)))
            t, i, j, a, b = t[keep], i[keep], j[keep], a[keep], b[keep]
            P = T[t, 0] + (i / a)[:, None] * U[t] + (j / b)[:, None] * W[t]
            pts.append(P)
            start = end
    # the grid covers edges v0-v1 and v0-v2; sample the third edge too so no
    # surface point is farther than ~spacing from a sample
    E = T[:, 2] - T[:, 1]
    ne = np.ceil(np.linalg.norm(E, axis=1) / spacing).astype(np.int64)
    sel = np.nonzero(ne > 1)[0]
    if len(sel):
        c = ne[sel] - 1
        rep = np.repeat(sel, c)
        k = np.arange(int(c.sum())) - np.repeat(np.cumsum(c) - c, c) + 1
        pts.append(T[rep, 1] + (k / ne[rep])[:, None] * E[rep])
    return np.concatenate(pts, axis=0), spacing


def query_distance(tree, flat_idx: np.ndarray, shape, origin, h: float, ub: float,
                   lower=None, chunk: int = 2_000_000) -> np.ndarray:
    """Distance (clamped to ub) from grid points to the nearest KD-tree point.
    `lower` = (coarse_lb_grid, block): grid points whose conservative lower
    bound already exceeds ub are not queried."""
    out = np.full(len(flat_idx), ub, np.float32)
    for s in range(0, len(flat_idx), chunk):
        fi = flat_idx[s:s + chunk]
        ijk = np.stack(np.unravel_index(fi, shape), axis=1)
        sel = slice(None)
        if lower is not None:
            lb, blk = lower
            c = ijk // blk
            sel = lb[c[:, 0], c[:, 1], c[:, 2]] < ub
            ijk = ijk[sel]
            if len(ijk) == 0:
                continue
        pts = ijk.astype(np.float64) * h + origin
        d, _ = tree.query(pts, k=1, distance_upper_bound=ub, workers=-1)
        out[s:s + chunk][sel] = np.minimum(d, ub)
    return out


def coarse_lower_bound(points: np.ndarray, origin, h: float, shape, block: int = 4, rho: float = 0.0):
    """Lower bound of the distance to `points` for every block of block^3 grid
    points: EDT between coarse cell centres minus the cell diagonal (and the
    sample covering radius rho, to bound the distance to the true surface)."""
    from scipy import ndimage
    H = block * h
    cshape = tuple(int(math.ceil(s / block)) + 1 for s in shape)
    c = np.floor((points - (np.asarray(origin) - 0.5 * h)) / H).astype(np.int64)
    c = np.clip(c, 0, np.array(cshape) - 1)
    marked = np.zeros(cshape, bool)
    marked[c[:, 0], c[:, 1], c[:, 2]] = True
    edt = ndimage.distance_transform_edt(~marked).astype(np.float32) * H
    return edt - math.sqrt(3.0) * H - rho


# -------------------------------------------------------------------- holes

def _basis(d: np.ndarray):
    a = np.array([1.0, 0.0, 0.0]) if abs(d[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    u = np.cross(d, a)
    u /= np.linalg.norm(u)
    v = np.cross(d, u)
    return u, v


class HoleFinder:
    """Checks drill candidates against the voxel classes:
    0 = free air, 1 = material (wall), c+1 = cavity c."""

    def __init__(self, inside, labels, field, origin, h, wall, radius):
        self.inside = inside
        self.labels = labels
        self.field = field      # 1-Lipschitz, 0 on the cavity boundary: lower bound of the clearance
        self.origin = origin
        self.h = h
        self.shape = np.array(inside.shape)
        self.r = radius
        self.wall = wall
        self.step = h * 0.5
        self.t0 = -(radius + 2.0 * h)
        self.lmax = 1.5 * wall + 2.0 * h            # longest wall traversal accepted (slope ~48 deg)
        self.margin = max(0.6, h)                     # cylinder pokes out of the surface by this
        self.clear = 1.0                              # and the air beyond must stay free for this
        self.ts = np.arange(self.t0, self.lmax + self.margin + self.clear + self.step, self.step)
        ang = np.linspace(0.0, 2.0 * np.pi, 16, endpoint=False)
        ring = np.stack([np.cos(ang), np.sin(ang)], axis=1) * radius * 0.98
        self.offs2d = np.concatenate([np.zeros((1, 2)), ring, ring * 0.5], axis=0)

    def fits(self, p: np.ndarray, d: np.ndarray) -> bool:
        """Cheap pre-check: the cylinder's start disc has room in the cavity."""
        ijk = np.rint((p + self.t0 * d - self.origin) / self.h).astype(np.int64)
        if np.any(ijk < 0) or np.any(ijk >= self.shape):
            return False
        return bool(self.field[ijk[0], ijk[1], ijk[2]] >= 0.9 * self.r - 0.5 * self.h)

    def classify(self, pts: np.ndarray) -> np.ndarray:
        ijk = np.rint((pts - self.origin) / self.h).astype(np.int64)
        valid = np.all((ijk >= 0) & (ijk < self.shape), axis=-1)
        ijk = np.clip(ijk, 0, self.shape - 1)
        lab = self.labels[ijk[..., 0], ijk[..., 1], ijk[..., 2]]
        ins = self.inside[ijk[..., 0], ijk[..., 1], ijk[..., 2]]
        cls = np.where(lab > 0, lab.astype(np.int64) + 1, ins.astype(np.int64))
        cls[~valid] = 0
        return cls

    def evaluate(self, p: np.ndarray, d: np.ndarray, cav: int):
        u, v = _basis(d)
        offs = self.offs2d[:, :1] * u + self.offs2d[:, 1:] * v
        ts = self.ts
        pts = p[None, None, :] + offs[:, None, :] + ts[None, :, None] * d[None, None, :]
        cls = self.classify(pts)
        is_cav = cls == cav + 1
        if not np.all(is_cav[:, 0]):
            return None
        a = np.argmax(~is_cav, axis=1)                  # first non-cavity sample
        if np.any(a == 0) or np.any(~np.any(~is_cav, axis=1)):
            return None
        idx = np.arange(len(ts))[None, :]
        after = idx >= a[:, None]
        if np.any(after & (cls >= 2)):                 # re-enters a cavity: not a single wall
            return None
        air = after & (cls == 0)
        if np.any(~np.any(air, axis=1)):
            return None
        b = np.argmax(air, axis=1)                      # first air sample after the wall
        if np.any(after & (idx >= b[:, None]) & (cls != 0)):   # material again beyond the exit
            return None
        mat = (b - a) * self.step
        if np.any(mat > self.lmax) or np.any(b == a):
            return None
        t_exit = ts[b]
        t_end = float(t_exit.max()) + self.margin
        if t_end + self.clear > ts[-1] + 1e-9:
            return None
        return {'p': p, 'd': d, 't0': self.t0, 't_end': t_end,
                't_exit_center': float(t_exit[0]), 't_entry_center': float(ts[a[0]] - self.step * 0.5),
                'wall_len': float(mat[0])}


def find_holes(finder: HoleFinder, labels, n_cav: int, tree, samples, origin, h, side: str,
               n_holes: int, hole_d: float, wall: float, max_tries: int = 2500):
    """Returns ({cavity: [hole dicts]}, warnings)."""
    from scipy import ndimage
    sgn = 1.0 if side == 'bottom' else -1.0
    vert = np.array([0.0, 0.0, -sgn])
    results: dict[int, list] = {}
    objs = ndimage.find_objects(labels)
    min_sep = hole_d + max(2.0 * wall, 3.0)
    for c in range(1, n_cav + 1):
        sl = objs[c - 1]
        if sl is None:
            results[c] = []
            continue
        comp = labels[sl] == c
        bnd = comp & ~ndimage.binary_erosion(comp)
        ijk = np.argwhere(bnd) + np.array([s.start for s in sl])
        pts = ijk * h + origin
        heights = sgn * pts[:, 2]
        # neighbour in the drilling direction (below for bottom, above for top)
        nb = ijk.copy()
        nb[:, 2] -= int(sgn)
        nb[:, 2] = np.clip(nb[:, 2], 0, labels.shape[2] - 1)
        floor = labels[nb[:, 0], nb[:, 1], nb[:, 2]] != c
        # lowest voxel layer first; inside a layer, closest to the cavity's centre line
        layer = np.floor(heights / h + 1e-6)
        rad = np.linalg.norm(pts[:, :2] - pts[:, :2].mean(axis=0), axis=1)
        order = np.lexsort((rad, layer))
        span = float(heights.max() - heights.min())
        chosen: list = []

        evals = [0]

        def try_point(i):
            """Vertical drill first (floor voxels), then along the local wall normal."""
            p = pts[i]
            if floor[i] and finder.fits(p, vert):
                evals[0] += 1
                r = finder.evaluate(p, vert, c)
                if r is not None:
                    return r
            _, j = tree.query(p)
            dn = samples[j] - p
            ln = np.linalg.norm(dn)
            if ln < 1e-9:
                return None
            dn = dn / ln
            if sgn * dn[2] > 0.2:   # would drill against the chosen side
                return None
            if not finder.fits(p, dn):
                return None
            evals[0] += 1
            return finder.evaluate(p, dn, c)

        def first_valid(cands):
            evals[0] = 0
            for n_seen, i in enumerate(cands):
                r = try_point(i)
                if r is not None:
                    r['height'] = float(heights[i])
                    return r
                if evals[0] >= max_tries or n_seen >= 40 * max_tries:
                    return None
            return None

        # first hole: lowest valid point
        r = first_valid(order)
        if r is not None:
            chosen.append(r)
        # further holes: within a low band, far from the chosen ones, lower first
        while chosen and len(chosen) < n_holes:
            base = chosen[0]['height']
            band = max(2.0 * hole_d, 0.08 * span, 3.0)
            got = None
            while got is None:
                inband = np.nonzero(heights <= base + band)[0]
                cp = np.stack([q['p'] for q in chosen])
                dmin = np.min(np.linalg.norm(pts[inband, None, :] - cp[None, :, :], axis=2), axis=1)
                ok = dmin >= min_sep
                score = dmin[ok] - 2.0 * (heights[inband[ok]] - base)
                cand = inband[ok][np.argsort(-score, kind='stable')]
                got = first_valid(cand)
                if got is None:
                    if base + band >= heights.max():
                        break
                    band *= 3.0
            if got is None:
                break
            chosen.append(got)
        results[c] = chosen
    return results


# --------------------------------------------------------------------- main

def choose_voxel(ext: np.ndarray, wall: float, resolution: str, max_voxels: int, pad: int):
    warnings = []
    res = str(resolution).strip().lower()
    if res in ('', 'auto'):
        h = wall / 6.0
    else:
        try:
            if res.endswith('mm'):
                h = float(res[:-2])
            else:
                n = int(float(res))
                if n < 16:
                    raise HollowError('bad_args', 'resolution N must be >= 16 voxels along the longest side')
                h = float(ext.max()) / n
        except ValueError:
            raise HollowError('bad_args', 'resolution must be auto, a voxel count (e.g. 400) or a size (e.g. 0.3mm)')
    if not (h > 0):
        raise HollowError('bad_args', 'bad resolution')
    if max_voxels < 100_000:
        raise HollowError('bad_args', 'max-voxels must be at least 100000')
    h = max(h, 0.05)

    def dims(hh):
        return (np.ceil(ext / hh).astype(np.int64) + 2 * pad + 1)
    capped = False
    while int(np.prod(dims(h))) > max_voxels:
        h *= 1.03
        capped = True
    if capped:
        warnings.append(f'voxel size raised to {h:.3f} mm by the {max_voxels} voxel cap')
    if h > wall / 2.0:
        warnings.append('coarse voxels for this wall: the cavity is simplified, thin areas stay solid')
    return h, dims(h), warnings


def auto_side(V: np.ndarray, F: np.ndarray) -> str:
    """Holes go through the larger flat face at the bottom or at the top
    (typically a figurine base); bottom wins ties."""
    T = V[F]
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    area = np.linalg.norm(n, axis=1) * 0.5
    nz = n[:, 2] / np.maximum(np.linalg.norm(n, axis=1), 1e-12)
    zc = T[:, :, 2].mean(axis=1)
    zmin, zmax = V[:, 2].min(), V[:, 2].max()
    tol = max(1.0, 0.02 * (zmax - zmin))
    bottom = area[(nz < -0.95) & (zc < zmin + tol)].sum()
    top = area[(nz > 0.95) & (zc > zmax - tol)].sum()
    return 'top' if top > 1.5 * bottom and top > 0 else 'bottom'


def hollow(V: np.ndarray, F: np.ndarray, wall: float = 2.0, holes: int = 2, hole_d: float = 3.0,
           side: str = 'bottom', resolution: str = 'auto', max_voxels: int = DEFAULT_MAX_VOXELS,
           min_cavity: float | None = None, plug_clearance: float = 0.2, make_plugs: bool = True,
           progress=_noop_progress) -> dict:
    from manifold3d import Error, Manifold, OpType
    from scipy import ndimage
    from scipy.spatial import cKDTree
    from skimage.measure import marching_cubes

    t_start = time.time()
    timings = {}

    def lap(name, t):
        timings[name] = round(time.time() - t, 2)
        return time.time()

    warnings: list[str] = []
    if not (0.3 <= wall <= 20):
        raise HollowError('bad_args', 'wall must be between 0.3 and 20 mm')
    if holes < 0 or holes > 16:
        raise HollowError('bad_args', 'holes must be between 0 and 16')
    if holes and not (0.5 <= hole_d <= 30):
        raise HollowError('bad_args', 'hole-d must be between 0.5 and 30 mm')
    if side not in ('bottom', 'top', 'auto'):
        raise HollowError('bad_args', 'hole-side must be bottom, top or auto')
    radius = hole_d / 2.0

    t = time.time()
    progress(0.04, 'check')
    V, F = check_closed(V, F)
    progress(0.08, 'union')
    outer, n_bodies, n_voids = build_outer(V, F)
    vol_before = float(outer.volume())
    if vol_before <= 0:
        raise HollowError('not_closed', 'mesh has no volume')
    if n_voids:
        warnings.append(f'{n_voids} sealed inner voids of the model were filled before hollowing')
    OV, OF = manifold_arrays(outer)
    if side == 'auto':
        side = auto_side(OV, OF)
    t = lap('check', t)

    # --- grid
    pad = 3
    lo, hi = OV.min(axis=0), OV.max(axis=0)
    ext = hi - lo
    h, shape, w2 = choose_voxel(ext, wall, resolution, max_voxels, pad)
    warnings += w2
    origin = lo - pad * h + JITTER * h
    shape = tuple(int(s) for s in shape)

    progress(0.12, 'voxelize')
    inside = winding_voxelize(OV, OF, origin, h, shape)
    t = lap('voxelize', t)

    # --- distance field (inside voxels only, clamped)
    progress(0.25, 'distance')
    r_open = max(0.8, 1.5 * h)       # cavity parts thinner than 2*r_open stay solid
    simp_tol = min(0.02 * wall, 0.1 * h)
    level = wall + simp_tol          # simplification below may move the surface by < simp_tol
    # the field must stay exact deep enough for the opening and for the hole clearance check
    dmax = level + max(r_open, radius if holes else 0.0) + 2.0 * h
    samples, spacing = surface_samples(OV, OF, min(h, wall / 3.0) * 0.7)
    tree = cKDTree(samples, balanced_tree=False, compact_nodes=False)
    in_idx = np.flatnonzero(inside)
    if len(in_idx) == 0:
        raise HollowError('no_cavity', 'model is too small for this voxel size')
    lb = coarse_lower_bound(samples, origin, h, shape, BLOCK, rho=2.0 * spacing)
    dist_in = query_distance(tree, in_idx, shape, origin, h, dmax, lower=(lb, BLOCK))
    del lb
    t = lap('distance', t)

    # --- cavity field F > 0: opened {d > wall}
    progress(0.45, 'cavity')
    field = np.full(shape, -1.0, np.float32)
    field.reshape(-1)[in_idx] = dist_in - level
    del dist_in, in_idx
    ero = field > r_open             # eroded cavity (distance > level + r_open)
    band = (field > 0) & ~ero
    if np.any(ero) and np.any(band):
        e_bnd = ero & ~ndimage.binary_erosion(ero)
        e_pts = np.argwhere(e_bnd).astype(np.float64) * h + origin
        etree = cKDTree(e_pts, balanced_tree=False, compact_nodes=False)
        b_idx = np.flatnonzero(band)
        ub = r_open + h
        dE = query_distance(etree, b_idx, shape, origin, h, ub * 1.0001)
        g = (ub - dE).astype(np.float32)
        g[dE >= ub] = -1.0
        flat = field.reshape(-1)
        flat[b_idx] = np.minimum(flat[b_idx], g)
        del e_bnd, e_pts, etree, dE, g, b_idx
    elif not np.any(ero):
        field[field > 0] = -1.0
    del ero, band

    labels, n_lab = ndimage.label(field > 0)
    vox_vol = h ** 3
    counts = np.bincount(labels.reshape(-1), minlength=n_lab + 1)
    if min_cavity is None:
        min_cavity = max(200.0, 10.0 * hole_d ** 3) if holes else 200.0
    keep = counts * vox_vol >= min_cavity
    keep[0] = False
    dropped_small = int(np.sum(~keep[1:]))

    def relabel(keep_mask):
        nonlocal labels
        remap = np.zeros(len(keep_mask), np.int32)
        ids = np.nonzero(keep_mask)[0]
        remap[ids] = np.arange(1, len(ids) + 1, dtype=np.int32)
        gone = (~keep_mask)[labels] & (labels > 0)
        field[gone] = -1.0
        labels = remap[labels]
        return len(ids), ids

    n_cav, kept_ids = relabel(keep)
    if dropped_small:
        warnings.append(f'{dropped_small} small inner cavities left solid')
    if n_cav == 0:
        if dropped_small:
            raise HollowError('no_cavity', f'the only possible cavities are smaller than {min_cavity:.0f} mm3 '
                                           f'(min-cavity), not worth draining with {hole_d} mm holes')
        raise HollowError('no_cavity', f'no room for a cavity with a {wall} mm wall (model too thin or too small)')
    t = lap('cavity', t)

    # --- holes
    progress(0.55, 'holes')
    cav_holes: dict[int, list] = {c: [] for c in range(1, n_cav + 1)}
    if holes > 0:
        finder = HoleFinder(inside, labels, field, origin, h, wall, radius)
        cav_holes = find_holes(finder, labels, n_cav, tree, samples, origin, h, side if side != 'auto' else 'bottom',
                               holes, hole_d, wall)
        sealed = [c for c in range(1, n_cav + 1) if not cav_holes[c]]
        if sealed:
            warnings.append(f'{len(sealed)} cavities without a valid drain hole were left solid')
            keep2 = np.ones(n_cav + 1, bool)
            keep2[0] = False
            keep2[sealed] = False
            n_cav, ids = relabel(keep2)
            remap_h = {}
            for new, old in enumerate(ids, start=1):
                remap_h[new] = cav_holes[int(old)]
            cav_holes = remap_h
            if n_cav == 0:
                raise HollowError('no_cavity', 'no place to drill a drain hole through the wall')
        short = [c for c in cav_holes if len(cav_holes[c]) < holes]
        if short:
            warnings.append(f'{len(short)} cavities got fewer than {holes} holes (no other valid spot)')
    else:
        warnings.append('no drain holes: uncured resin stays trapped inside')
    del samples, tree
    t = lap('holes', t)

    # --- inner surface
    progress(0.65, 'surface')
    nz = np.nonzero(labels > 0)
    lo_i = np.maximum(np.array([a.min() for a in nz]) - 2, 0)
    hi_i = np.minimum(np.array([a.max() for a in nz]) + 3, np.array(shape))
    del nz
    sub = np.ascontiguousarray(field[lo_i[0]:hi_i[0], lo_i[1]:hi_i[1], lo_i[2]:hi_i[2]])
    del field
    verts, faces, _, _ = marching_cubes(sub, level=0.0, spacing=(h, h, h), gradient_direction='descent',
                                        allow_degenerate=False, method='lewiner')
    del sub
    t = lap('marching_cubes', t)
    verts = verts + origin + lo_i * h
    faces = faces.astype(np.int64)
    cav = to_manifold(verts, faces)
    if cav.status() != Error.NoError:
        raise HollowError('internal', f'inner surface not manifold ({cav.status().name})')
    if cav.volume() < 0:
        cav = to_manifold(verts, faces[:, ::-1])
    n_tri_mc = int(cav.num_tri())
    cav = cav.simplify(simp_tol)
    t = lap('surface', t)

    # --- booleans
    progress(0.8, 'boolean')
    cyls = []
    hole_list = []
    seg = int(max(24, min(96, math.ceil(2 * math.pi * radius / 0.3))))
    for c in sorted(cav_holes):
        for hd in cav_holes[c]:
            p, d = hd['p'], hd['d']
            A = p + hd['t0'] * d
            L = hd['t_end'] - hd['t0']
            u, v = _basis(d)
            M = np.column_stack([u, v, d, A])
            cyls.append(Manifold.cylinder(L, radius, radius, seg).transform(M))
            # exact exit point on the outer surface and wall length on the axis
            far = p + d * (hd['t_end'] + 1.0)
            hits = outer.ray_cast(p.tolist(), far.tolist())
            exit_pt = np.array(hits[0].position) if hits else p + hd['t_exit_center'] * d
            back = cav.ray_cast(exit_pt.tolist(), (p + hd['t0'] * d).tolist())
            entry = np.array(back[0].position) if back else p + hd['t_entry_center'] * d
            wall_len = float(np.linalg.norm(exit_pt - entry))
            hole_list.append({'pos': exit_pt, 'dir': d, 'wall_len': wall_len, 'cavity': c})
    cutter = Manifold.batch_boolean([cav] + cyls, OpType.Add) if cyls else cav
    result = outer - cutter
    if result.status() != Error.NoError:
        raise HollowError('internal', f'boolean failed ({result.status().name})')
    # safety net: a solid piece that does not touch the original skin would float loose in the cavity
    parts = result.decompose()
    if len(parts) > 1:
        skin = cKDTree(OV)
        keep_parts = []
        for part in parts:
            if part.volume() < 0:          # inward-facing cavity shell (sealed cavity when holes=0)
                keep_parts.append(part)
                continue
            pv = manifold_arrays(part)[0]
            dd, _ = skin.query(pv, k=1, distance_upper_bound=1e-4)
            if np.any(np.isfinite(dd)):
                keep_parts.append(part)
        if len(keep_parts) < len(parts):
            warnings.append(f'{len(parts) - len(keep_parts)} loose pieces inside the cavity removed')
            result = Manifold.compose(keep_parts)
    vol_after = float(result.volume())
    t = lap('boolean', t)

    plug_man = None
    if make_plugs and hole_list:
        pr = max(radius - plug_clearance / 2.0, 0.2)
        x = 0.0
        parts = []
        for hl in hole_list:
            L = max(round(hl['wall_len'], 2), 0.4)
            parts.append(Manifold.cylinder(L, pr, pr, seg).translate([x + pr, pr, 0.0]))
            x += 2 * pr + 3.0
        plug_man = Manifold.batch_boolean(parts, OpType.Add)

    RV, RF = export_arrays(result)
    t = lap('export', t)
    return {
        'vertices': RV, 'faces': RF,
        'plugs': export_arrays(plug_man) if plug_man is not None else None,
        'cavity': manifold_arrays(cav),
        'volume_before_mm3': vol_before,
        'volume_after_mm3': vol_after,
        'holes': hole_list,
        'side': side,
        'voxel_mm': h,
        'grid': list(shape),
        'cavities': n_cav,
        'bodies': n_bodies,
        'triangles_in': int(len(OF)),
        'triangles_out': int(len(RF)),
        'triangles_inner_mc': n_tri_mc,
        'warnings': warnings,
        'timings': timings,
        'seconds': round(time.time() - t_start, 2),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='SplitSTL resin hollowing')
    ap.add_argument('--in', dest='inp', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--wall', type=float, default=2.0)
    ap.add_argument('--holes', type=int, default=2, help='holes per cavity (0 = none)')
    ap.add_argument('--hole-d', type=float, default=3.0)
    ap.add_argument('--hole-side', default='bottom', choices=['bottom', 'top', 'auto'])
    ap.add_argument('--resolution', default='auto', help='auto | N voxels on the longest side | e.g. 0.3mm')
    ap.add_argument('--infill', default='none', choices=['none'])
    ap.add_argument('--max-voxels', type=int, default=DEFAULT_MAX_VOXELS)
    ap.add_argument('--min-cavity', type=float, default=None, help='mm3; smaller cavities stay solid')
    ap.add_argument('--plug-clearance', type=float, default=0.2, help='plug diameter = hole-d minus this')
    ap.add_argument('--no-plugs', action='store_true')
    ap.add_argument('--save-cavity', action='store_true', help='also write cavity.stl (debug)')
    t0 = time.time()
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        if e.code in (0, None):
            raise
        print(json.dumps({'ok': False, 'error': 'bad_args', 'detail': 'invalid command line'}), flush=True)
        return 1
    try:
        print_progress(0.0, 'load')
        tl = time.time()
        V, F = load_mesh(args.inp)
        t_load = round(time.time() - tl, 2)
        res = hollow(V, F, wall=args.wall, holes=args.holes, hole_d=args.hole_d, side=args.hole_side,
                     resolution=args.resolution, max_voxels=args.max_voxels, min_cavity=args.min_cavity,
                     plug_clearance=args.plug_clearance, make_plugs=not args.no_plugs, progress=print_progress)
        print_progress(0.92, 'write')
        tw = time.time()
        os.makedirs(args.out, exist_ok=True)
        stl = os.path.abspath(os.path.join(args.out, 'hollow.stl'))
        write_stl(stl, res['vertices'], res['faces'])
        plugs_path = None
        if res['plugs'] is not None:
            plugs_path = os.path.abspath(os.path.join(args.out, 'plugs.stl'))
            write_stl(plugs_path, *res['plugs'], header=b'SplitSTL drain plugs')
        if args.save_cavity:
            write_stl(os.path.join(args.out, 'cavity.stl'), *res['cavity'], header=b'SplitSTL cavity')
        vb, va = res['volume_before_mm3'], res['volume_after_mm3']
        out = {
            'ok': True,
            'stl': stl,
            'plugs': plugs_path,
            'volume_before_mm3': round(vb, 1),
            'volume_after_mm3': round(va, 1),
            'resin_saved_pct': round(100.0 * (1.0 - va / vb), 1) if vb > 0 else 0.0,
            'wall_mm': args.wall,
            'hole_d_mm': args.hole_d if res['holes'] else None,
            'plug_d_mm': round(max(args.hole_d / 2 - args.plug_clearance / 2, 0.2) * 2, 3) if plugs_path else None,
            'holes': [[*np.round(hl['pos'], 3).tolist(), *np.round(hl['dir'], 4).tolist()] for hl in res['holes']],
            'hole_wall_mm': [round(hl['wall_len'], 2) for hl in res['holes']],
            'hole_side': res['side'],
            'cavities': res['cavities'],
            'bodies': res['bodies'],
            'voxel_mm': round(res['voxel_mm'], 4),
            'grid': res['grid'],
            'triangles_in': res['triangles_in'],
            'triangles_out': res['triangles_out'],
            'warnings': res['warnings'],
            'timings': {'load': t_load, **res['timings'], 'write': round(time.time() - tw, 2)},
            'peak_mem_mb': peak_memory_mb(),
            'seconds': round(time.time() - t0, 2),
        }
        print_progress(1.0, 'done')
        print(json.dumps(out), flush=True)
        return 0
    except HollowError as e:
        print(json.dumps({'ok': False, 'error': e.code, 'detail': e.detail}), flush=True)
        return 1
    except MemoryError:
        print(json.dumps({'ok': False, 'error': 'too_large', 'detail': 'out of memory; lower --max-voxels'}), flush=True)
        return 1
    except Exception as e:  # noqa: BLE001
        print(json.dumps({'ok': False, 'error': 'internal', 'detail': f'{type(e).__name__}: {e}'[:500]}), flush=True)
        return 1


if __name__ == '__main__':
    sys.exit(main())
