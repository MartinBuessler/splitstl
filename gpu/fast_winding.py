"""Generalized winding numbers for triangle soups, in PyTorch (CUDA or CPU).

The winding number of a point q with respect to oriented triangles is

    w(q) = 1 / (4 pi) * sum_t Omega_t(q)

where Omega_t is the signed solid angle of triangle t seen from q (closed form of
Van Oosterom and Strackee 1983). For a closed, outward-oriented surface w is 1 inside and
0 outside; holes, overlapping shells, self-intersections and stray faces only bend it
smoothly, so `w > 0.5` is a robust inside test (Jacobson, Kavan and Sorkine-Hornung,
"Robust inside-outside segmentation using generalized winding numbers", ACM TOG 32(4),
2013, doi:10.1145/2461912.2461916).

The sum is approximated Barnes-Hut style as in Barill, Dickson, Schmidt, Levin and
Jacobson, "Fast winding numbers for soups and clouds", ACM TOG 37(4), 2018
(doi:10.1145/3197517.3201337): triangles are clustered in an octree built from the Morton
order of their centroids. A cluster far from a block of query points contributes through
its dipole term N . (c - q) / |c - q|^3, where N is the sum of its area-weighted normals and
c its area-weighted centroid; near clusters are summed exactly. The traversal works on
blocks of query points, level by level, so everything runs as large tensor operations in
batches that keep memory bounded.
"""
import math

import torch

FOUR_PI = 4.0 * math.pi


def _spread(x):
    """Spreads the 10 low bits of x so that two zero bits separate each bit (Morton code)."""
    x = (x | (x << 16)) & 0x030000FF
    x = (x | (x << 8)) & 0x0300F00F
    x = (x | (x << 4)) & 0x030C30C3
    x = (x | (x << 2)) & 0x09249249
    return x


def morton(p, bits=10):
    """Morton codes of points p (n, 3), quantised on a 2^bits grid over their bounding box."""
    lo = p.min(0).values
    span = (p.max(0).values - lo).max().clamp(min=1e-30)
    top = (1 << bits) - 1
    q = ((p - lo) / span * top).round().long().clamp(0, top)
    return (_spread(q[:, 0]) << 2) | (_spread(q[:, 1]) << 1) | _spread(q[:, 2])


def solid_angle(a, b, c):
    """Signed solid angle of triangles (a, b, c), given relative to the query points (..., 3)."""
    la, lb, lc = a.norm(dim=-1), b.norm(dim=-1), c.norm(dim=-1)
    det = (a * torch.cross(b, c, dim=-1)).sum(-1)
    den = la * lb * lc + (a * b).sum(-1) * lc + (b * c).sum(-1) * la + (c * a).sum(-1) * lb
    return 2.0 * torch.atan2(det, den)


def winding_exact(tris, points, batch=4_000_000):
    """Brute-force winding numbers (every triangle for every point); for tests and small inputs."""
    w = torch.zeros(len(points), dtype=torch.float64, device=points.device)
    step = max(1, batch // max(1, len(tris)))
    for s in range(0, len(points), step):
        q = points[s:s + step, None, :]
        om = solid_angle(tris[None, :, 0] - q, tris[None, :, 1] - q, tris[None, :, 2] - q)
        w[s:s + step] = om.double().sum(1)
    return (w / FOUR_PI).to(points.dtype)


class WindingTree:
    """Octree of triangle clusters with their dipole moments, for fast winding numbers."""

    def __init__(self, tris, leaf_size=16, bits=10):
        dev = tris.device
        tris = tris.float()
        order = torch.argsort(morton(tris.mean(1), bits))
        tris = tris[order].contiguous()
        code = morton(tris.mean(1), bits)  # sorted, same quantisation as above
        self.tris = tris
        self.device = dev
        self.stats = {"exact": 0, "dipole": 0}
        a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
        an = 0.5 * torch.cross(b - a, c - a, dim=1)
        area = an.norm(dim=1)
        cen = tris.mean(1)
        span = float((tris.reshape(-1, 3).max(0).values - tris.reshape(-1, 3).min(0).values).max())

        def prefix(x):
            x = x.double()
            return torch.cat([torch.zeros((1,) + tuple(x.shape[1:]), dtype=torch.float64, device=dev), torch.cumsum(x, 0)])

        p_an, p_a, p_ac, p_c = prefix(an), prefix(area), prefix(area[:, None] * cen), prefix(cen)
        self.levels = []
        for lvl in range(bits + 1):
            key = code >> (3 * (bits - lvl))
            uk, cnt = torch.unique_consecutive(key, return_counts=True)
            end = torch.cumsum(cnt, 0)
            start = end - cnt
            A = p_a[end] - p_a[start]
            weighted = (p_ac[end] - p_ac[start]) / A.clamp(min=1e-300)[:, None]
            plain = (p_c[end] - p_c[start]) / cnt[:, None].double()
            C = torch.where((A > 1e-24 * span * span)[:, None], weighted, plain).float()
            N = (p_an[end] - p_an[start]).float()
            cid = torch.repeat_interleave(torch.arange(len(uk), device=dev), cnt)
            d = (tris - C[cid][:, None, :]).norm(dim=2).amax(1)
            R = torch.zeros(len(uk), device=dev).scatter_reduce_(0, cid, d, reduce="amax", include_self=True)
            leaf = (cnt <= leaf_size) | (lvl == bits)
            self.levels.append({"key": uk, "start": start, "count": cnt, "C": C, "N": N, "R": R, "leaf": leaf})
            del cid, d
        for lvl in range(bits):
            child_keys = self.levels[lvl + 1]["key"] >> 3
            k = self.levels[lvl]["key"]
            cs = torch.searchsorted(child_keys, k, right=False)
            ce = torch.searchsorted(child_keys, k, right=True)
            self.levels[lvl]["child"] = cs
            self.levels[lvl]["nchild"] = ce - cs

    # ------------------------------------------------------------------ evaluation
    def eval_points(self, points, block=64, **kw):
        """Winding numbers at arbitrary points (n, 3): grouped into compact blocks by Morton order."""
        n = len(points)
        if n == 0:
            return torch.zeros(0, device=points.device)
        order = torch.argsort(morton(points.float()))
        p = points.float()[order]
        pad = (-n) % block
        if pad:
            p = torch.cat([p, p[-1:].expand(pad, 3)])
        w = self.eval_blocks(p.view(-1, block, 3), **kw).reshape(-1)[:n]
        out = torch.empty_like(w)
        out[order] = w
        return out

    def eval_blocks(self, bp, beta=2.0, batch=None, chunk_blocks=None):
        """Winding numbers for query points grouped in spatially compact blocks bp (B, P, 3)."""
        dev = bp.device
        B, P, _ = bp.shape
        if batch is None:
            batch = 8_000_000 if dev.type == "cuda" else 1_000_000
        if chunk_blocks is None:
            chunk_blocks = 4096 if dev.type == "cuda" else 512
        bp = bp.float()
        bc = bp.mean(1)
        br = (bp - bc[:, None]).norm(dim=2).amax(1)
        w = torch.zeros(B, P, device=dev)
        last = len(self.levels) - 1
        for s in range(0, B, chunk_blocks):
            e = min(B, s + chunk_blocks)
            fb = torch.arange(s, e, device=dev)
            fc = torch.zeros(e - s, dtype=torch.long, device=dev)
            for lvl, L in enumerate(self.levels):
                if len(fb) == 0:
                    break
                C, R = L["C"][fc], L["R"][fc]
                far = (bc[fb] - C).norm(dim=1) > beta * R + br[fb]
                if bool(far.any()):
                    self._dipole(bp, w, fb[far], L["N"][fc[far]], C[far], batch)
                near = ~far
                is_leaf = L["leaf"][fc] | (lvl == last)
                leaf = near & is_leaf
                if bool(leaf.any()):
                    self._exact(bp, w, fb[leaf], L["start"][fc[leaf]], L["count"][fc[leaf]], batch)
                inner = near & ~is_leaf
                fb, fc = fb[inner], fc[inner]
                if len(fb) == 0:
                    break
                nch = L["nchild"][fc]
                c0 = L["child"][fc]
                fb = torch.repeat_interleave(fb, nch)
                first = torch.repeat_interleave(torch.cumsum(nch, 0) - nch, nch)
                fc = torch.repeat_interleave(c0, nch) + torch.arange(len(fb), device=dev) - first
        return w / FOUR_PI

    def _dipole(self, bp, w, b, N, C, batch):
        P = bp.shape[1]
        step = max(1, batch // P)
        self.stats["dipole"] += len(b) * P
        for i in range(0, len(b), step):
            bb = b[i:i + step]
            r = C[i:i + step, None, :] - bp[bb]
            d2 = (r * r).sum(-1)
            w.index_add_(0, bb, (N[i:i + step, None, :] * r).sum(-1) / (d2 * d2.sqrt()).clamp(min=1e-30))

    def _exact(self, bp, w, b, start, count, batch):
        dev = bp.device
        P = bp.shape[1]
        tb = torch.repeat_interleave(b, count)
        first = torch.repeat_interleave(torch.cumsum(count, 0) - count, count)
        ti = torch.repeat_interleave(start, count) + torch.arange(len(tb), device=dev) - first
        self.stats["exact"] += len(tb) * P
        step = max(1, batch // P)
        for i in range(0, len(tb), step):
            t = self.tris[ti[i:i + step]]
            bb = tb[i:i + step]
            q = bp[bb]
            om = solid_angle(t[:, None, 0] - q, t[:, None, 1] - q, t[:, None, 2] - q)
            w.index_add_(0, bb, om)
