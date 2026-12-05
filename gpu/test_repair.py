#!/usr/bin/env python3
"""CPU tests for the mesh repair (gpu/repair.py, gpu/meshfix.py, gpu/fast_winding.py).

Never touches the GPU: CUDA is hidden before torch loads (CUDA_VISIBLE_DEVICES=-1; Windows
drops an empty value, which would leave the GPU visible) and every run passes --device cpu.

  gpu/.venv/Scripts/python.exe gpu/test_repair.py            # synthetic cases + a few real models
  gpu/.venv/Scripts/python.exe gpu/test_repair.py --quick    # synthetic cases only
  gpu/.venv/Scripts/python.exe gpu/test_repair.py --real all # every STL in examples-src

Checks: method chosen (local / remesh), closed valid solid once read back like the editor
does (float32 STL, exact weld, manifold3d), volume against the expected value, sharp edges
kept by the local path (max deviation from the original), winding numbers against brute
force, and inside/outside errors of ray parity versus winding numbers on hard cases.
"""
import os

os.environ["CUDA_VISIBLE_DEVICES"] = "-1"

import argparse  # noqa: E402
import glob  # noqa: E402
import json  # noqa: E402
import math  # noqa: E402
import re  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402
import tempfile  # noqa: E402
import time  # noqa: E402

import numpy as np  # noqa: E402
import torch  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import manifold3d as m3d  # noqa: E402

from fast_winding import WindingTree, winding_exact  # noqa: E402
from meshfix import clean_faces, orient, weld  # noqa: E402
from repair import BAND, COARSE, PAD, classify_parity, classify_winding, distance_band, load_stl, point_triangle_distance, write_stl  # noqa: E402

CPU = torch.device("cpu")
EXAMPLES = "E:/Coding/3Dscaler/examples-src"
RES = 96
results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", flush=True)


# ---------------------------------------------------------------------------- meshes
def soup(m):
    mm = m.to_mesh()
    v = np.asarray(mm.vert_properties)[:, :3]
    f = np.asarray(mm.tri_verts)
    return v[f].astype(np.float32)


def cube(size=20.0, at=(0, 0, 0), refine=1):
    m = m3d.Manifold.cube([size] * 3).translate(list(at))
    return soup(m.refine(refine) if refine > 1 else m)


def bracket():
    """A machined L-bracket: two plates, two through holes and a slot. Sharp edges everywhere."""
    base = m3d.Manifold.cube([60, 30, 6])
    wall = m3d.Manifold.cube([6, 30, 40])
    hole = m3d.Manifold.cylinder(20, 4, 4, 48).translate([30, 15, -5])
    hole2 = m3d.Manifold.cylinder(20, 3, 3, 48).rotate([0, 90, 0]).translate([-5, 15, 25])
    slot = m3d.Manifold.cube([20, 6, 20]).translate([38, 12, -5])
    return (base + wall) - hole - hole2 - slot


def faces_on(s, axis, value, tol=1e-4):
    return np.nonzero(np.all(np.abs(s[:, :, axis] - value) < tol, axis=1))[0]


def dent(s, depth):
    """Pushes the inner vertices of the top face of a refined cube down to z = depth."""
    d = s.copy()
    z, x, y = d[:, :, 2], d[:, :, 0], d[:, :, 1]
    top = z.max()
    inner = (np.abs(z - top) < 1e-5) & (x > x.min() + 1e-3) & (x < x.max() - 1e-3) & (y > y.min() + 1e-3) & (y < y.max() - 1e-3)
    z[inner] = depth
    return d


def synthetic():
    """name -> (soup, expected method, expected volume or None, note)."""
    rng = np.random.default_rng(7)
    c = cube(refine=6)
    top = faces_on(c, 2, 20.0)
    flipped = c.copy()
    pick = rng.random(len(c)) < 0.3
    flipped[pick] = flipped[pick][:, ::-1]
    sheet = cube(16, (2, 2, 10), 4)
    sheet = sheet[faces_on(sheet, 2, 10.0)]  # one face of a thin box: an open square sheet
    cavity = cube(10, (5, 5, 5))[:, ::-1]
    over_b = cube(20, (10, 10, 10))
    br = soup(bracket())
    flat = faces_on(br, 2, 6.0)
    areas = np.linalg.norm(np.cross(br[flat, 1] - br[flat, 0], br[flat, 2] - br[flat, 0]), axis=1)
    return {
        "cube with a hole": (np.delete(c, top[:3], axis=0), "local", 8000.0, "3 faces missing"),
        "cube missing a face": (np.delete(c, top, axis=0), "local", 8000.0, "planar hole, 1/6 of the area"),
        "two overlapping cubes": (np.concatenate([cube(), over_b]), "local", 15000.0, "union"),
        "box with flipped faces": (flipped, "local", 8000.0, "30% faces flipped"),
        "inside-out box": (c[:, ::-1].copy(), "local", 8000.0, ""),
        "duplicated shell (exact)": (np.concatenate([c, c]), "local", 8000.0, ""),
        "duplicated shell (offset)": (np.concatenate([c, c + np.float32([0.5, 0.3, 0.2])]), "local", 16000.0 - 19.5 * 19.7 * 19.8, "union"),
        "duplicated shell (nested)": (np.concatenate([c, (c - 10) * 0.5 + 10]), "local", 8000.0, "inner copy dropped"),
        "open sheet inside a solid": (np.concatenate([c, sheet]), "local", 8000.0, ""),
        "hollow box (cavity kept)": (np.concatenate([c, cavity]), "local", 7000.0, ""),
        "ship in a bottle": (np.concatenate([c, cavity, cube(4, (8, 8, 8))]), "local", 7064.0, "solid inside a cavity"),
        "cubes sharing an edge": (np.concatenate([cube(10), cube(10, (10, 10, 0))]), "local", 2000.0, "non-manifold edge"),
        "self-intersecting dent": (dent(c, -5.0), "remesh", None, "one shell crossing itself"),
        "bracket with a small hole": (np.delete(br, flat[np.argsort(-areas)[:2]], axis=0), "local", float(bracket().volume()), "sharp edges"),
    }


# ---------------------------------------------------------------------------- helpers
def run_cli(soup_in, *args):
    """Runs repair.py like the server does; returns (stats, progress lines, output soup, seconds)."""
    tmp = tempfile.mkdtemp(prefix="repair-test-")
    src, dst = os.path.join(tmp, "in.stl"), os.path.join(tmp, "out.stl")
    v = soup_in.reshape(-1, 3)
    write_stl(src, v, np.arange(len(v)).reshape(-1, 3))
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="-1", PYTHONIOENCODING="utf-8")
    t = time.time()
    r = subprocess.run([sys.executable, os.path.join(HERE, "repair.py"), src, dst, "--device", "cpu", *args], capture_output=True, text=True, env=env)
    dt = time.time() - t
    lines = r.stdout.splitlines()
    prog = [ln for ln in lines if ln.startswith("PROGRESS")]
    stats = json.loads(lines[-1]) if lines and lines[-1].startswith("{") else {"error": r.stderr[-400:]}
    out = load_stl(dst) if os.path.exists(dst) else None
    return stats, prog, out, dt


def read_back(s):
    """The editor's view of an STL: float32, exact weld, manifold3d. Returns (status, volume, components)."""
    uniq, inv = np.unique(s.reshape(-1, 3), axis=0, return_inverse=True)
    t = inv.reshape(-1, 3)
    if ((t[:, 0] == t[:, 1]) | (t[:, 1] == t[:, 2]) | (t[:, 0] == t[:, 2])).any():
        return "collapsed", 0.0, 0
    m = m3d.Manifold(m3d.Mesh(vert_properties=uniq.astype(np.float32), tri_verts=t.astype(np.uint32)))
    return str(m.status()).split(".")[-1], float(m.volume()), len(m.decompose())


def sample_surface(s, n, rng):
    a, b, c = s[:, 0].astype(np.float64), s[:, 1].astype(np.float64), s[:, 2].astype(np.float64)
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    idx = rng.choice(len(s), size=n, p=area / area.sum())
    r1, r2 = rng.random(n), rng.random(n)
    sq = np.sqrt(r1)
    pts = (1 - sq)[:, None] * a[idx] + (sq * (1 - r2))[:, None] * b[idx] + (sq * r2)[:, None] * c[idx]
    # Sharp features matter most: add every vertex.
    return np.concatenate([pts, s.reshape(-1, 3)])


def point_mesh_distance(p, s, k=64):
    """Distance from points p to triangle soup s: brute force on small meshes; on large ones
    (fine, even remeshed surfaces) exact distances to the k triangles with the nearest centroids."""
    t = torch.from_numpy(s.astype(np.float64))
    q = torch.from_numpy(p)
    if len(s) <= 5000:
        best = torch.empty(len(p), dtype=torch.float64)
        step = max(1, 2_000_000 // len(t))
        for i in range(0, len(p), step):
            c = q[i:i + step]
            m = len(c)
            d = point_triangle_distance(c.repeat_interleave(len(t), 0), t[:, 0].repeat(m, 1), t[:, 1].repeat(m, 1), t[:, 2].repeat(m, 1))
            best[i:i + step] = d.view(m, len(t)).min(1).values
        return best.numpy()
    from scipy.spatial import cKDTree

    _, idx = cKDTree(s.mean(1)).query(p, k=min(k, len(s)))
    idx = torch.from_numpy(idx.reshape(len(p), -1))
    tri = t[idx.reshape(-1)]
    d = point_triangle_distance(q.repeat_interleave(idx.shape[1], 0), tri[:, 0], tri[:, 1], tri[:, 2])
    return d.view(len(p), -1).min(1).values.numpy()


def max_deviation(s1, s2, n=20000, seed=0):
    """Symmetric Hausdorff distance between two triangle soups, from surface samples and vertices."""
    rng = np.random.default_rng(seed)
    return max(float(point_mesh_distance(sample_surface(s1, n, rng), s2).max()), float(point_mesh_distance(sample_surface(s2, n, rng), s1).max()))


# ---------------------------------------------------------------------------- tests
def test_guards():
    print("\n== local repair guards")
    from meshfix import LocalRepairFailed, fill_holes

    v = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1.0]])
    try:
        fill_holes(v, np.array([[0, 1, 2], [0, 1, 3], [0, 1, 4]]), {"max_loop": 2000, "area": 0.05, "planar_area": 0.25})
        reason = None
    except LocalRepairFailed as e:
        reason = e.reason
    check("edge walked the same way by several faces: no hole filling", reason == "inconsistent_orientation", str(reason))


def test_synthetic(cases):
    print("\n== synthetic cases (auto path, CPU, resolution %d)" % RES)
    print(f"{'case':28s} {'method':7s} {'reason':18s} {'volume':>10s} {'expected':>10s} {'tris in/out':>13s} {'time':>6s}")
    rows = {}
    for name, (s, method, vol, note) in cases.items():
        stats, prog, out, dt = run_cli(s, "--resolution", str(RES))
        rows[name] = (stats, out)
        status, v, comps = read_back(out) if out is not None else ("missing", 0.0, 0)
        print(f"{name:28s} {stats.get('method', '?'):7s} {stats.get('localReason', ''):18s} {v:10.2f} {vol if vol is not None else float('nan'):10.2f} "
              f"{stats.get('inputTriangles', 0):6d}/{stats.get('outputTriangles', 0):<6d} {dt:5.1f}s  {note}")
        check(f"{name}: progress lines then JSON", len(prog) >= 2 and all(re.match(r"^PROGRESS [\d.]+ \S+$", p) for p in prog) and "method" in stats,
              f"{len(prog)} progress lines")
        check(f"{name}: ran on the CPU", stats.get("device") == "CPU" and stats.get("cuda") is False)
        check(f"{name}: method {method}", stats.get("method") == method, f"got {stats.get('method')} {stats.get('localReason', '')}")
        check(f"{name}: closed valid solid", status == "NoError" and v > 0, f"{status}, {comps} bodies")
        if vol is not None:
            tol = 1e-4 * vol if method == "local" else 0.03 * vol
            check(f"{name}: volume", abs(v - vol) <= tol, f"{v:.3f} vs {vol:.3f}")
    return rows


def test_sharp_edges(cases, rows):
    print("\n== sharp edges: bracket with a small hole, local path vs forced remesh")
    s, _, vol, _ = cases["bracket with a small hole"]
    ref = soup(bracket())
    stats, out = rows["bracket with a small hole"]
    dev_local = max_deviation(out, ref)
    check("bracket: local path keeps the triangles", stats.get("method") == "local" and abs(stats["outputTriangles"] - len(ref)) <= 2,
          f"{stats.get('outputTriangles')} triangles out, {len(ref)} in the original")
    check("bracket: local max deviation < 1 um", dev_local < 1e-3, f"{dev_local:.2e} mm")
    for res in (RES, 160):
        st, _, out_r, dt = run_cli(s, "--method", "remesh", "--resolution", str(res))
        dev_r = max_deviation(out_r, ref)
        status, v, _ = read_back(out_r)
        print(f"   remesh at {res}: max deviation {dev_r:.3f} mm (voxel {st['voxel']} mm), volume {v:.1f} vs {vol:.1f}, {dt:.1f}s")
        check(f"bracket: remesh at {res} is a valid solid", status == "NoError")
    print(f"   local: max deviation {dev_local:.2e} mm, volume {stats.get('volume')} vs {vol:.1f}")


def test_winding_accuracy():
    print("\n== fast winding numbers vs brute force")
    m = m3d.Manifold.sphere(10, 96) + m3d.Manifold.cube([12, 12, 12]).translate([0, 0, -6]) - m3d.Manifold.cylinder(30, 3, 3, 32).translate([0, 0, -15])
    s = soup(m)
    s = s[np.random.default_rng(3).random(len(s)) > 0.03]  # 3% of the faces missing: many small holes
    tris = torch.from_numpy(s)
    torch.manual_seed(0)
    pts = torch.rand(6000, 3) * 30 - 15
    tree = WindingTree(tris)
    t = time.time()
    w = tree.eval_points(pts)
    t_tree = time.time() - t
    t = time.time()
    we = winding_exact(tris, pts)
    t_exact = time.time() - t
    err = (w - we).abs()
    flips = int(((w > 0.5) != (we > 0.5)).sum())
    print(f"   {len(s)} triangles, {len(pts)} points: tree {t_tree:.2f}s ({tree.stats['exact']:,} exact, {tree.stats['dipole']:,} dipole terms), brute force {t_exact:.2f}s")
    print(f"   max |error| {float(err.max()):.4f}, mean {float(err.mean()):.5f}, inside/outside disagreements {flips}")
    check("winding tree: max error < 0.05", float(err.max()) < 0.05)
    near_half = int(((we - 0.5).abs() < 0.05).sum())
    check("winding tree: inside test matches brute force", flips <= near_half, f"{flips} flips, {near_half} points with |w-0.5|<0.05")


def grid_for(tris, res):
    vmin = tris.reshape(-1, 3).min(0).values
    size = (tris.reshape(-1, 3).max(0).values - vmin).numpy()
    h = float(size.max()) / (res - 2 * PAD)
    dims = [int(math.ceil(float(x) / h)) + 2 * PAD for x in size]
    dims = [d + (-d) % COARSE for d in dims]
    origin = vmin - PAD * h + torch.tensor([0.01371, 0.02913, 0.00731]) * h
    return origin, h, dims


def test_parity_vs_winding():
    """Raw inside/outside classification on meshes the clean-up did NOT fix (no hole capping,
    no sheet removal), against the intended solid. Only voxels farther than one voxel from
    the true surface are scored, so the numbers measure misclassified regions, not rounding.

    Strict cases (holes, overlaps, a fin) must be right with winding numbers and no worse than
    parity. The others are reported: a big opening has no single right answer, and next to an
    open sheet the winding number is close to 0.5 (in production the clean-up drops sheets
    before this step)."""
    print("\n== inside/outside on unrepaired meshes: ray parity vs winding numbers (resolution 64)")
    rng = np.random.default_rng(11)
    c = cube(refine=8)
    holes = c[rng.random(len(c)) > 0.08]
    sheet = cube(30, (-5, -5, 10), 6)
    sheet = sheet[faces_on(sheet, 2, 10.0)]
    fin = cube(24, (10, -2, -2), 6)
    fin = fin[faces_on(fin, 1, -2.0)]
    sph = soup(m3d.Manifold.sphere(10, 64).translate([10, 10, 10]))
    ax, ay = math.radians(20), math.radians(35)
    rot = np.array([[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]]) @ np.array(
        [[math.cos(ay), 0, math.sin(ay)], [0, 1, 0], [-math.sin(ay), 0, math.cos(ay)]])
    sq = np.array([[-15, -15, 0], [15, -15, 0], [15, 15, 0], [-15, 15, 0]], float) @ rot.T + 10
    tilted = sq[[[0, 1, 2], [0, 2, 3]]].astype(np.float32)  # an open square sheet, tilted, crossing the cube
    in_cube = lambda p: np.all((p > 0) & (p < 20), axis=1)  # noqa: E731
    in_sphere = lambda p: np.linalg.norm(p - 10, axis=1) < 10  # noqa: E731
    d_cube = lambda p: np.min(np.abs(np.concatenate([p, 20 - p], 1)), axis=1)  # noqa: E731
    d_sphere = lambda p: np.abs(np.linalg.norm(p - 10, axis=1) - 10)  # noqa: E731
    over = np.concatenate([cube(), cube(20, (10, 10, 10))])

    def in_over(p):
        return in_cube(p) | np.all((p > 10) & (p < 30), axis=1)

    def d_over(p):
        return np.minimum(d_cube(p), np.min(np.abs(np.concatenate([p - 10, 30 - p], 1)), axis=1))

    cases = {  # name: (soup, truth, distance to the true surface, strict)
        "cube, top face missing": (np.delete(c, faces_on(c, 2, 20.0), axis=0), in_cube, d_cube, True),
        "cube, 8% faces missing": (holes, in_cube, d_cube, True),
        "two overlapping cubes": (over, in_over, d_over, True),
        "cube + fin through a wall": (np.concatenate([c, fin]), in_cube, d_cube, True),
        "sphere, bottom cap missing": (np.delete(sph, np.nonzero(sph[:, :, 2].mean(1) < 4.0)[0], axis=0), in_sphere, d_sphere, False),
        "cube + flat sheet across it": (np.concatenate([c, sheet]), in_cube, d_cube, False),
        "cube + tilted sheet across": (np.concatenate([c, tilted]), in_cube, d_cube, False),
    }
    print(f"{'case':28s} {'scored voxels':>13s} {'parity wrong':>13s} {'winding wrong':>14s} {'parity s':>9s} {'winding s':>10s}")
    for name, (s, truth, dist, strict) in cases.items():
        v, f, _ = weld(s, 1e-5)
        f, _, _ = clean_faces(f, len(v))
        f, _, _, _ = orient(v, f)
        tris = torch.from_numpy(v[f].astype(np.float32))
        origin, h, dims = grid_for(tris, 64)
        udf, _ = distance_band(tris, origin, h, dims, CPU)
        t = time.time()
        par, _ = classify_parity(tris, origin, h, dims, CPU)
        t_par = time.time() - t
        t = time.time()
        win, _ = classify_winding(tris, origin, h, dims, udf < 0.9 * h, CPU)
        t_win = time.time() - t
        ii = np.stack(np.meshgrid(*[np.arange(d) for d in dims], indexing="ij"), -1).reshape(-1, 3)
        p = origin.numpy() + (ii + 0.5) * h
        want = truth(p)
        scored = dist(p) > h
        e_par = int(((par.numpy().reshape(-1) != want) & scored).sum())
        e_win = int(((win.numpy().reshape(-1) != want) & scored).sum())
        print(f"{name:28s} {int(scored.sum()):13d} {e_par:13d} {e_win:14d} {t_par:9.2f} {t_win:10.2f}")
        if strict:
            check(f"winding vs parity, {name}: winding no worse", e_win <= e_par, f"{e_win} vs {e_par} wrong voxels")
            check(f"winding, {name}: < 0.5% wrong", e_win <= 0.005 * scored.sum(), f"{e_win} wrong")


def test_remesh_both(cases):
    print("\n== forced remesh on the hard cases, parity vs winding (resolution %d)" % RES)
    print(f"{'case':28s} {'expected':>9s} {'parity vol':>11s} {'winding vol':>12s} {'parity s':>9s} {'winding s':>10s}")
    for name in ("two overlapping cubes", "duplicated shell (offset)", "open sheet inside a solid", "box with flipped faces", "self-intersecting dent"):
        s, _, vol, _ = cases[name]
        out = {}
        for mode in ("parity", "winding"):
            st, _, o, dt = run_cli(s, "--method", "remesh", "--inside", mode, "--resolution", str(RES))
            status, v, _ = read_back(o) if o is not None else ("missing", 0.0, 0)
            out[mode] = (v, dt, status, st)
            check(f"remesh {mode}, {name}: valid solid", status == "NoError")
        print(f"{name:28s} {vol if vol else float('nan'):9.1f} {out['parity'][0]:11.1f} {out['winding'][0]:12.1f} {out['parity'][1]:9.1f} {out['winding'][1]:10.1f}")
        w = out["winding"][3]
        if "exactPairs" in w:
            print(f"{'':28s} winding: {w['refinedVoxels']:,} refined voxels, {w['coarsePoints']:,} coarse points, "
                  f"{w['exactPairs']:,} exact + {w['dipolePairs']:,} dipole terms, classify {w['ms']['classify']} ms")


def test_real(files):
    print("\n== real models from examples-src (auto path, resolution %d)" % RES)
    for path in files:
        raw = load_stl(path)
        stats, _, out, dt = run_cli(raw, "--resolution", str(RES))
        status, v, comps = read_back(out) if out is not None else ("missing", 0.0, 0)
        name = os.path.relpath(path, EXAMPLES).replace("\\", "/")
        keys = ("holesFilled", "facesFlipped", "duplicateFaces", "openSheetsRemoved", "debrisRemoved", "shellsUnited", "redundantShells", "cavities")
        extra = ", ".join(f"{k} {stats[k]}" for k in keys if stats.get(k))
        print(f"   {name}: {stats.get('method')} {stats.get('localReason', '')} {stats.get('inputTriangles')} -> {stats.get('outputTriangles')} tris, "
              f"{comps} bodies, volume {v:.1f}, {dt:.1f}s {extra}")
        check(f"real {name}: valid solid", status == "NoError" and v > 0, status)


def main():
    global RES
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="synthetic cases only")
    ap.add_argument("--real", default="some", help="some | all | none")
    ap.add_argument("--resolution", type=int, default=RES)
    args = ap.parse_args()
    RES = args.resolution
    check("CUDA hidden from torch", not torch.cuda.is_available())
    t0 = time.time()
    cases = synthetic()
    test_guards()
    rows = test_synthetic(cases)
    test_sharp_edges(cases, rows)
    test_winding_accuracy()
    if not args.quick:
        test_parity_vs_winding()
        test_remesh_both(cases)
        if args.real != "none":
            files = sorted(glob.glob(f"{EXAMPLES}/converted/*.stl") + glob.glob(f"{EXAMPLES}/downloads/*/*.stl"), key=os.path.getsize)
            if args.real == "some":
                files = files[:6]
            test_real(files)
    check("torch never initialised CUDA in this process", not torch.cuda.is_initialized())
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)} PASS, {len(failed)} FAIL in {time.time() - t0:.0f}s")
    for n in failed:
        print("  FAIL", n)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
