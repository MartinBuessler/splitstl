"""Tests of step.py (mesh <-> STEP). Builds small meshes in code, converts them and reads the
results back with OpenCascade: JSON contract and PROGRESS lines, solids, voids, volumes, faces after
the coplanar merge, open meshes, OBJ / ASCII STL / 3MF input, triangle limits, STEP -> STL / 3MF.

Run with the venv interpreter:
  E:\\SplitSTL\\venv-cad\\Scripts\\python.exe py\\cad\\test_step.py [--keep] [--big]
--big also times a 100k-triangle torus (about 30 s). Prints PASS/FAIL lines; exit code 1 on failure.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
import shutil
import subprocess
import sys
import time
import zipfile

import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
SCRIPT = os.path.join(HERE, "step.py")
OUT_ROOT = os.environ.get("STEP_TEST_OUT", r"E:\SplitSTL\tmp\step-tests")

failures = 0


def check(name: str, ok: bool, info: str = "") -> bool:
    global failures
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {info}", flush=True)
    failures += 0 if ok else 1
    return ok


# ------------------------------------------------------------------------------------------ meshes

def cube(size=10.0, at=(0.0, 0.0, 0.0)) -> np.ndarray:
    """Closed cube, outward winding: (12, 3, 3)."""
    s = size
    v = np.array([[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]], float) + at
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return v[np.array(f)]


def torus(nu: int, nv: int, R=40.0, r=12.0) -> np.ndarray:
    u = np.linspace(0, 2 * np.pi, nu, endpoint=False)
    w = np.linspace(0, 2 * np.pi, nv, endpoint=False)
    U, W = np.meshgrid(u, w, indexing="ij")
    P = np.stack([(R + r * np.cos(W)) * np.cos(U), (R + r * np.cos(W)) * np.sin(U), r * np.sin(W)], -1).reshape(-1, 3)
    i, j = np.arange(nu)[:, None], np.arange(nv)[None, :]
    a, b = i * nv + j, ((i + 1) % nu) * nv + j
    c, d = ((i + 1) % nu) * nv + (j + 1) % nv, i * nv + (j + 1) % nv
    return P[np.concatenate([np.stack([a, b, c], -1).reshape(-1, 3), np.stack([a, c, d], -1).reshape(-1, 3)])]


def write_stl(path: str, tri: np.ndarray) -> None:
    dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
    d = np.zeros(len(tri), dt)
    d["v"] = tri
    with open(path, "wb") as f:
        f.write(b"test".ljust(80))
        f.write(np.uint32(len(tri)).tobytes())
        f.write(d.tobytes())


def write_ascii(path: str, tri: np.ndarray) -> None:
    with open(path, "w") as f:
        f.write("solid t\n")
        for t in tri:
            f.write(" facet normal 0 0 0\n  outer loop\n")
            for p in t:
                f.write(f"   vertex {p[0]:.6f} {p[1]:.6f} {p[2]:.6f}\n")
            f.write("  endloop\n endfacet\n")
        f.write("endsolid t\n")


def write_obj_quads(path: str, size=10.0) -> None:
    s = size
    v = [(0, 0, 0), (s, 0, 0), (s, s, 0), (0, s, 0), (0, 0, s), (s, 0, s), (s, s, s), (0, s, s)]
    quads = [(1, 4, 3, 2), (5, 6, 7, 8), (1, 2, 6, 5), (2, 3, 7, 6), (3, 4, 8, 7), (4, 1, 5, 8)]
    with open(path, "w") as f:
        f.writelines(f"v {x} {y} {z}\n" for x, y, z in v)
        f.writelines("f " + " ".join(f"{i}/{i}" for i in q) + "\n" for q in quads)


def write_3mf(path: str, tri: np.ndarray, move=(100.0, 0.0, 0.0)) -> None:
    key = np.round(tri.reshape(-1, 3), 6)
    V, inv = np.unique(key, axis=0, return_inverse=True)
    T = inv.reshape(-1, 3)
    verts = "".join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x, y, z in V.tolist())
    tris = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in T.tolist())
    model = ('<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" '
             'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>'
             f'<object id="1" type="model"><mesh><vertices>{verts}</vertices><triangles>{tris}</triangles></mesh></object>'
             '<object id="2" type="model"><components><component objectid="1"/></components></object>'
             f'</resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 {move[0]} {move[1]} {move[2]}"/></build></model>')
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("3D/3dmodel.model", model)


# ------------------------------------------------------------------------------------------ runs

def run(args: list[str], timeout=600) -> tuple[dict, list[str], float]:
    t0 = time.time()
    p = subprocess.run([sys.executable, SCRIPT] + args, capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    lines = p.stdout.splitlines()
    prog = [l for l in lines if l.startswith("PROGRESS ")]
    js = [l for l in lines if l.startswith("{")]
    try:
        res = json.loads(js[-1]) if js else {"ok": False, "error": "no_json", "detail": p.stderr[-400:]}
    except ValueError:
        res = {"ok": False, "error": "bad_json"}
    if not res.get("ok") and p.returncode == 0:
        res["exit_mismatch"] = True
    return res, prog, time.time() - t0


def read_step(path: str) -> dict:
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPControl import STEPControl_Reader
    from OCP.TopAbs import TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer

    r = STEPControl_Reader()
    if r.ReadFile(path) != IFSelect_RetDone:
        return {"read": False}
    r.TransferRoots()
    s = r.OneShape()

    def count(t):
        n, e = 0, TopExp_Explorer(s, t)
        while e.More():
            n += 1
            e.Next()
        return n

    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(s, g)
    with open(path, "r", encoding="latin-1") as f:
        head = f.read(4000)
    return {"read": True, "solids": count(TopAbs_SOLID), "shells": count(TopAbs_SHELL), "faces": count(TopAbs_FACE),
            "volume": g.Mass(), "valid": BRepCheck_Analyzer(s).IsValid(), "ap214": "AUTOMOTIVE_DESIGN" in head}


def stl_info(path: str) -> tuple[int, float, bool]:
    import mesh_out

    with open(path, "rb") as f:
        b = f.read()
    n = int(np.frombuffer(b[80:84], "<u4")[0])
    dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
    tri = np.frombuffer(b, dt, count=n, offset=84)["v"].astype(np.float64)
    v, inv = np.unique(tri.reshape(-1, 3), axis=0, return_inverse=True)
    ok, vol = mesh_out.check_closed(v, inv.reshape(-1, 3))
    return n, vol, ok


def to_step_case(name: str, path: str, out: str, extra=(), expect=None):
    res, prog, sec = run(["--to-step", "--in", path, "--out", out, "--name", name, *extra])
    ok = res.get("ok") is True
    check(f"to-step/{name} ok", ok, json.dumps({k: res.get(k) for k in ("error", "detail", "faces", "solids", "notes")})[:300])
    if not ok:
        return res, None
    check(f"to-step/{name} progress", len(prog) >= 4 and prog[-1].startswith("PROGRESS 1"), f"{len(prog)} lines, {sec:.1f} s")
    info = read_step(os.path.join(out, res["files"]["step"]))
    check(f"to-step/{name} STEP reads back", info.get("read") and info.get("ap214"), str(info))
    for k, v in (expect or {}).items():
        got = info.get(k) if k in info else res.get(k)
        if isinstance(v, tuple):  # (value, tolerance)
            good = got is not None and abs(got - v[0]) <= v[1]
        elif callable(v):
            good = bool(v(got))
        else:
            good = got == v
        check(f"to-step/{name} {k}", good, f"got {got}, expected {v if not callable(v) else 'check'}")
    return res, info


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", action="store_true")
    ap.add_argument("--big", action="store_true", help="also time a 100k-triangle torus")
    args = ap.parse_args()
    root = os.path.join(OUT_ROOT, time.strftime("%Y%m%d-%H%M%S"))
    os.makedirs(root, exist_ok=True)
    P = lambda *a: os.path.join(root, *a)  # noqa: E731

    # Cube: 12 triangles -> 6 planar faces, one valid solid of 1000 mm3.
    write_stl(P("cube.stl"), cube())
    to_step_case("cube", P("cube.stl"), P("cube"), expect={"faces": 6, "solids": 1, "watertight": True, "valid": True, "volume": (1000, 0.01), "volume_mm3": (1000, 0.01)})

    # Inside-out cube: flipped back.
    write_stl(P("inverted.stl"), cube()[:, [0, 2, 1]])
    to_step_case("inverted", P("inverted.stl"), P("inverted"), expect={"volume": (1000, 0.01), "notes": lambda n: "normals_flipped" in n})

    # One triangle wound the wrong way: fixed.
    t = cube()
    t[3] = t[3][[0, 2, 1]]
    write_stl(P("one-flipped.stl"), t)
    to_step_case("one-flipped", P("one-flipped.stl"), P("one-flipped"), expect={"faces": 6, "volume": (1000, 0.01), "notes": lambda n: "normals_fixed" in n})

    # Hollow cube: an inward-facing inner cube becomes a void of the outer solid.
    hollow = np.concatenate([cube(10), cube(4, (3, 3, 3))[:, [0, 2, 1]]])
    write_stl(P("hollow.stl"), hollow)
    to_step_case("hollow", P("hollow.stl"), P("hollow"), expect={"solids": 1, "shells": 2, "faces": 12, "valid": True, "volume": (1000 - 64, 0.01)})

    # Two separate cubes: two solids.
    write_stl(P("two.stl"), np.concatenate([cube(10), cube(5, (20, 0, 0))]))
    to_step_case("two-cubes", P("two.stl"), P("two"), expect={"solids": 2, "faces": 12, "volume": (1125, 0.01)})

    # Open box (top removed): stays an open shell, reported as not watertight.
    write_stl(P("open.stl"), cube()[[0, 1, 4, 5, 6, 7, 8, 9, 10, 11]])
    to_step_case("open-box", P("open.stl"), P("open"), expect={"solids": 0, "open_shells": 1, "watertight": False, "faces": 5, "notes": lambda n: "open_mesh" in n})

    # Cracked cube: a corner duplicated a hair away; tolerance welding closes it.
    t = cube(10).copy()
    t[4][0] += 2e-6
    write_stl(P("crack.stl"), t)
    to_step_case("cracked", P("crack.stl"), P("crack"), expect={"solids": 1, "watertight": True, "volume": (1000, 0.01)})

    # Wider crack (50 µm, beyond the welding grid): closed by BRepBuilderAPI_Sewing.
    t = cube(10).copy()
    t[4][0] += 5e-5
    write_stl(P("sew.stl"), t)
    to_step_case("sewn", P("sew.stl"), P("sew"), expect={"solids": 1, "faces": 6, "valid": True, "volume": (1000, 0.05), "notes": lambda n: "sewn" in n})

    # Degenerate triangle in a closed cube: dropped, the cube stays closed.
    t = np.concatenate([cube(), [[[0, 0, 0], [5, 0, 0], [10, 0, 0]]]])
    write_stl(P("degenerate.stl"), t)
    to_step_case("degenerate", P("degenerate.stl"), P("degenerate"), expect={"solids": 1, "notes": lambda n: "degenerate_removed" in n})

    # Other inputs: ASCII STL, OBJ with quads, 3MF with a component and a build transform.
    write_ascii(P("ascii.stl"), cube())
    to_step_case("ascii", P("ascii.stl"), P("ascii"), expect={"faces": 6, "volume": (1000, 0.01)})
    write_obj_quads(P("quads.obj"))
    to_step_case("obj", P("quads.obj"), P("obj"), expect={"faces": 6, "solids": 1, "volume": (1000, 0.01)})
    write_3mf(P("moved.3mf"), cube())
    res, _ = to_step_case("3mf", P("moved.3mf"), P("3mf"), expect={"faces": 6, "volume": (1000, 0.01)})

    # Curved: a torus stays faceted (quads merge), one valid solid.
    tor = torus(60, 40)
    write_stl(P("torus.stl"), tor)
    analytic = 2 * math.pi ** 2 * 40 * 12 ** 2
    to_step_case("torus", P("torus.stl"), P("torus"), expect={"solids": 1, "valid": True, "faces": lambda f: 0 < f <= len(tor), "volume": (analytic, analytic * 0.02)})

    # Limits and bad input.
    res, _, _ = run(["--to-step", "--in", P("torus.stl"), "--out", P("limit"), "--max-triangles", "1000"])
    check("to-step/limit", res.get("error") == "too_many_triangles" and res.get("triangles") == len(tor) and not res.get("exit_mismatch"), str(res)[:200])
    with open(P("junk.stl"), "wb") as f:
        f.write(os.urandom(500))
    res, _, _ = run(["--to-step", "--in", P("junk.stl"), "--out", P("junk")])
    check("to-step/bad file", res.get("error") == "bad_file", str(res)[:200])
    res, _, _ = run(["--to-step", "--in", P("missing.stl"), "--out", P("missing")])
    check("to-step/missing file", res.get("error") == "bad_args", str(res)[:200])

    # STEP -> STL / 3MF: our own cube STEP, then a cylinder made by build123d at two deflections.
    res, prog, sec = run(["--from-step", "--in", P("cube", "model.step"), "--out", P("cube-back")])
    good = res.get("ok") is True
    check("from-step/cube ok", good, str(res)[:300])
    if good:
        n, vol, closed = stl_info(P("cube-back", res["files"]["stl"]))
        check("from-step/cube stl", n == 12 and abs(vol - 1000) < 0.01 and closed and res["watertight"], f"{n} triangles, {vol:.2f} mm3, closed {closed}")
        with zipfile.ZipFile(P("cube-back", res["files"]["3mf"])) as z:
            check("from-step/cube 3mf", "3D/3dmodel.model" in z.namelist() and b"<triangle " in z.read("3D/3dmodel.model"))
        check("from-step/cube progress", len(prog) >= 3 and prog[-1].startswith("PROGRESS 1"), f"{len(prog)} lines, {sec:.1f} s")

    import build123d as bd

    bd.export_step(bd.Cylinder(10, 20), P("cyl.step"))
    counts = {}
    for d in ("0.01", "0.5"):
        res, _, sec = run(["--from-step", "--in", P("cyl.step"), "--out", P(f"cyl-{d}"), "--deflection", d, "--formats", "stl"])
        if check(f"from-step/cylinder {d} ok", res.get("ok") is True and "3mf" not in res.get("files", {}), str(res)[:300]):
            n, vol, closed = stl_info(P(f"cyl-{d}", res["files"]["stl"]))
            counts[d] = n
            exact = math.pi * 100 * 20
            check(f"from-step/cylinder {d} closed + volume", closed and abs(vol - exact) / exact < (0.002 if d == "0.01" else 0.05), f"{n} triangles, {vol:.1f} / {exact:.1f} mm3, {sec:.1f} s")
    if len(counts) == 2:
        check("from-step/deflection matters", counts["0.01"] > 2 * counts["0.5"], str(counts))
    res, _, _ = run(["--from-step", "--in", P("cyl.step"), "--out", P("cyl-limit"), "--deflection", "0.01", "--max-triangles", "50"])
    check("from-step/coarsened or refused", (res.get("ok") and "deflection_raised" in res.get("notes", [])) or res.get("error") == "too_many_triangles", str(res)[:200])
    res, _, _ = run(["--from-step", "--in", P("junk.stl"), "--out", P("junk-step")])
    check("from-step/bad file", res.get("error") == "bad_file", str(res)[:200])

    if args.big:
        tor = torus(224, 224)
        write_stl(P("torus100k.stl"), tor)
        t0 = time.time()
        res, _, sec = run(["--to-step", "--in", P("torus100k.stl"), "--out", P("t100k"), "--max-triangles", "100352"])
        check("to-step/torus 100k", res.get("ok") is True and res.get("solids") == 1 and "zip" in res.get("files", {}),
              f"{len(tor)} triangles in {sec:.1f} s, {res.get('faces')} faces, STEP {res.get('step_bytes', 0) / 1e6:.0f} MB")

    if not args.keep and not failures:
        shutil.rmtree(root, ignore_errors=True)
    print(f"\n{'all passed' if not failures else f'{failures} failure(s)'} (files in {root})")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
