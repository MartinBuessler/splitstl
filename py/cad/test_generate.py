"""End-to-end tests of generate.py: every generator with defaults, min/max edge params and
special combinations. Checks: JSON contract, STL watertight (trimesh), 3MF meshes closed,
STEP re-import with build123d (solids, volume), bbox against the requested size.

Run with the venv interpreter:
  E:\\SplitSTL\\venv-cad\\Scripts\\python.exe py\\cad\\test_generate.py [--only kind] [--jobs N] [--keep]
Prints PASS/FAIL lines and per-generator timings; exit code 1 on any failure.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import math
import os
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
import zipfile

import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from generators import MODULES  # noqa: E402
from params import extremes  # noqa: E402

GEN = os.path.join(HERE, "generate.py")
OUT_ROOT = os.environ.get("CAD_TEST_OUT", r"E:\SplitSTL\tmp\cad-tests")
COS30 = math.cos(math.radians(30))
GAP = 10.0


def _iso(size: str) -> dict:
    import cadlib
    return cadlib.iso(size)


# --------------------------------------------------------------------------- expected sizes
# Each returns ((x, y, z), tolerance per axis). Computed from the effective params returned in
# the result JSON (after clamping), following the documented layout of each generator.

def exp_enclosure(p):
    W = p["inner_width"] + 2 * p["wall"]
    D = p["inner_depth"] + 2 * p["wall"]
    H = p["inner_height"] + p["wall"]
    return (2 * W + GAP, D, H), (0.05, 0.05, 0.05)


def exp_hinge(p):
    w, L, t = p["leaf_width"], p["length"], p["thickness"]
    R = t + 1
    if p["style"] == "print_in_place":
        return (2 * w, L, 2 * R), (0.05, 0.05, 0.05)
    return (2 * w + 4 * R + 12, L + 1.2, 2 * R), (0.05, 0.05, 0.05)


def _head(p, iso):
    d = iso["d"]
    if p["head"] == "hex":
        return iso["s"] / COS30, iso["s"], iso["k"], 0.05
    if p["head"] == "socket":
        return iso["dk"], iso["dk"], d, 0.05
    dk = max(2.2 * d, 8.0)
    return dk, dk, max(0.6 * d, 3.0), 0.6     # knurl flutes may sit on an axis


def exp_thread(p):
    iso = _iso(p["size"])
    d, s, L, c = iso["d"], iso["s"], p["length"], p["clearance"]
    e = s / COS30
    part = p["part"]
    if part == "rod":
        return (d - 2 * c, d - 2 * c, L), (0.08, 0.08, 0.05)
    if part == "nut":
        return (e, s, iso["m"]), (0.05, 0.05, 0.05)
    hx, hy, k, tol = _head(p, iso)
    if part == "bolt":
        return (hx, hy, k + L), (tol, tol, 0.05)
    return (hx + GAP + e, max(hy, s), k + L), (tol, tol, 0.05)


def exp_knob(p):
    D, H, n = p["diameter"], p["height"], p["ridges"]
    tol = 0.05
    if n > 0:
        rf = min(2.5, max(0.4, math.pi * D / n * 0.25))
        tol = rf * 0.8 + 0.05
    return (D, D, H), (tol, tol, 0.05)


def exp_standoff(p):
    o, L = p["outer"], p["length"]
    bx, by = (o / COS30, o) if p["shape"] == "hex" else (o, o)
    z = L + (p["stud_length"] if p["male"] else 0)
    n = p["count"]
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    used_cols = min(n, cols)
    return ((used_cols - 1) * (bx + 4) + bx, (rows - 1) * (by + 4) + by, z), (0.05, 0.05, 0.05)


def exp_bracket(p):
    return (p["leg_a"], p["width"], p["leg_b"]), (0.05, 0.05, 0.05)


def exp_cable_clip(p):
    d, n, w = p["cable_diameter"], p["cables"], p["wall"]
    R = d / 2 + w
    pitch = d + w
    tab = 2 * p["hole_diameter"] + 3 if p["mount"] != "adhesive" else 3.0
    left = tab
    right = tab if p["mount"] in ("two_tabs", "adhesive") else 0
    gap = max(1.0, 0.75 * d)
    y = (R - 0.4) + math.sqrt(R * R - gap * gap / 4)
    return ((n - 1) * pitch + 2 * R + left + right, y, p["width"]), (0.05, 0.05, 0.05)


EXPECT = {"enclosure": exp_enclosure, "hinge": exp_hinge, "thread": exp_thread, "knob": exp_knob,
          "standoff": exp_standoff, "bracket": exp_bracket, "cable_clip": exp_cable_clip}


# --------------------------------------------------------------------------- cases

def cases() -> list[tuple[str, str, dict]]:
    out = []
    for kind, mod in MODULES.items():
        specs = mod.SPEC["params"]
        out.append((kind, "default", {}))
        out.append((kind, "min", extremes(specs, "min")))
        out.append((kind, "max", extremes(specs, "max")))
    many = [{"shape": s, "x": x, "z": z, "w": 0, "h": 0}
            for s, x, z in [("usbc", -120, 8), ("round", -80, 20), ("rect", -40, 40), ("usbc", 0, 60),
                            ("round", 40, 80), ("rect", 80, 100), ("usbc", 120, 120), ("round", 0, 150)]]
    out += [
        ("enclosure", "snap_vents_pcb", {"lid_type": "snap", "vents": "sides", "pcb_mounts": True,
                                         "cutouts": [{"shape": "usbc", "x": -20, "z": 5},
                                                     {"shape": "round", "x": 20, "z": 10, "w": 6},
                                                     {"shape": "rect", "x": 0, "z": 15}]}),
        ("enclosure", "min_snap", {**extremes(MODULES["enclosure"].SPEC["params"], "min"), "lid_type": "snap",
                                   "vents": "lid", "pcb_mounts": True}),
        ("enclosure", "max_snap_8cutouts", {**extremes(MODULES["enclosure"].SPEC["params"], "max"),
                                            "lid_type": "snap", "vents": "lid", "pcb_mounts": True,
                                            "cutouts": many}),
        ("enclosure", "screw_side_face_round", {"cutout_face": "right", "vents": "sides", "corner_radius": 20,
                                                "wall": 1.2, "cutouts": many[:3]}),
        ("hinge", "pin_default", {"style": "pin"}),
        ("hinge", "pin_min", {**extremes(MODULES["hinge"].SPEC["params"], "min"), "style": "pin"}),
        ("hinge", "pin_max", {**extremes(MODULES["hinge"].SPEC["params"], "max"), "style": "pin",
                              "countersink": False}),
        ("thread", "M3_bolt_nut_min", {"size": "M3", "part": "bolt_and_nut", "length": 4, "clearance": 0}),
        ("thread", "M30_bolt_nut_max", {"size": "M30", "part": "bolt_and_nut", "length": 150, "clearance": 0.5}),
        ("thread", "M3_rod_worst", {"size": "M3", "part": "rod", "length": 150}),
        ("thread", "M10_socket", {"size": "M10", "part": "bolt", "head": "socket", "length": 30}),
        ("thread", "M5_thumb", {"size": "M5", "part": "bolt", "head": "thumb", "length": 15}),
        ("thread", "M12_fine_nut", {"size": "M12", "pitch": "fine", "part": "nut"}),
        ("thread", "M8_left_rod", {"size": "M8", "part": "rod", "hand": "left", "length": 40}),
        ("thread", "M24_thumb_left", {"size": "M24", "part": "bolt", "head": "thumb", "hand": "left",
                                      "length": 30}),
        ("thread", "M30_rod_min", {"size": "M30", "part": "rod", "length": 4}),
        ("thread", "M30_socket_min", {"size": "M30", "part": "bolt", "head": "socket", "length": 4}),
        ("thread", "M16_left_bolt_nut", {"size": "M16", "part": "bolt_and_nut", "hand": "left", "length": 30}),
        ("enclosure", "tiny_thick", {"inner_width": 20, "inner_depth": 20, "inner_height": 10, "wall": 5,
                                     "corner_radius": 20, "vents": "sides", "pcb_mounts": True}),
        ("hinge", "even_knuckles_short", {"knuckles": 4, "length": 20, "leaf_width": 10}),
        ("knob", "round_setscrew", {"shaft": "round", "set_screw": True, "ridges": 0}),
        ("knob", "d_odd_ridges", {"shaft": "d", "ridges": 7, "diameter": 40, "set_screw": True}),
        ("standoff", "thread_male_M8", {"screw": "M8", "hole": "thread", "male": True, "length": 30,
                                        "outer": 14}),
        ("standoff", "insert_round", {"hole": "insert", "shape": "round", "length": 20}),
        ("standoff", "insert_male_M4", {"hole": "insert", "screw": "M4", "male": True, "length": 12}),
        ("standoff", "M2_thread_fallback", {"screw": "M2", "hole": "thread", "male": True}),
        ("standoff", "clearance_x6", {"hole": "clearance", "count": 6, "screw": "M5"}),
        ("standoff", "solid_spacer", {"hole": "none", "shape": "round"}),
        ("bracket", "center_cs", {"gusset": "center", "countersink": True, "width": 40, "holes": 3}),
        ("bracket", "no_gusset_sharp", {"gusset": "none", "bend_radius": 0, "holes": 1}),
        ("cable_clip", "adhesive_3", {"mount": "adhesive", "cables": 3}),
        ("cable_clip", "two_tabs_6", {"mount": "two_tabs", "cables": 6, "cable_diameter": 3}),
    ]
    return out


# --------------------------------------------------------------------------- checks

def mesh_closed(v: np.ndarray, t: np.ndarray) -> tuple[bool, float]:
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    key = e[:, 0].astype(np.int64) * (len(v) + 1) + e[:, 1]
    rkey = e[:, 1].astype(np.int64) * (len(v) + 1) + e[:, 0]
    uniq = len(np.unique(key)) == len(key)
    ok = uniq and bool(np.all(np.isin(rkey, key)))
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    vol = float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0)
    return ok, vol


def check_3mf(path: str, n_bodies: int, single: bool) -> list[str]:
    errs = []
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        for req in ("[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"):
            if req not in names:
                errs.append(f"3mf missing {req}")
        root = ET.fromstring(z.read("3D/3dmodel.model"))
    ns = {"m": "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"}
    if root.get("unit") != "millimeter":
        errs.append("3mf unit not millimeter")
    objs = root.findall("m:resources/m:object", ns)
    meshes = [o for o in objs if o.find("m:mesh", ns) is not None]
    if len(meshes) != n_bodies:
        errs.append(f"3mf has {len(meshes)} meshes, expected {n_bodies}")
    items = root.findall("m:build/m:item", ns)
    if len(items) != (1 if single else n_bodies):
        errs.append(f"3mf has {len(items)} build items")
    for o in meshes:
        m = o.find("m:mesh", ns)
        v = np.array([[float(x.get("x")), float(x.get("y")), float(x.get("z"))]
                      for x in m.find("m:vertices", ns)])
        t = np.array([[int(x.get("v1")), int(x.get("v2")), int(x.get("v3"))]
                      for x in m.find("m:triangles", ns)], dtype=np.int64)
        ok, vol = mesh_closed(v, t)
        if not ok or vol <= 0:
            errs.append(f"3mf object {o.get('name')} not closed/oriented (vol {vol:.1f})")
    return errs


def run_case(kind: str, name: str, params: dict, keep: bool) -> dict:
    import trimesh
    import build123d as bd

    out_dir = os.path.join(OUT_ROOT, f"{kind}-{name}")
    shutil.rmtree(out_dir, ignore_errors=True)
    t0 = time.time()
    proc = subprocess.run([sys.executable, GEN, "--kind", kind, "--params", json.dumps(params), "--out", out_dir,
                           "--formats", "stl,step,3mf", "--timeout", "120"],
                          capture_output=True, text=True, encoding="utf-8")
    wall = time.time() - t0
    errs: list[str] = []
    try:
        res = json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:
        return {"kind": kind, "name": name, "ok": False, "errors": [f"no JSON (exit {proc.returncode}): "
                                                                     f"{proc.stderr[-300:]}"], "seconds": wall}
    if not res.get("ok") or proc.returncode != 0:
        return {"kind": kind, "name": name, "ok": False, "seconds": wall,
                "errors": [f"{res.get('error')}: {res.get('detail')}", proc.stderr[-400:]]}
    for k in ("files", "bbox", "volume_mm3", "seconds", "params", "bodies"):
        if k not in res:
            errs.append(f"missing key {k}")
    files = res["files"]
    n_bodies = len(res["bodies"])
    # STL
    m = trimesh.load(files["stl"], force="mesh")
    if not m.is_watertight:
        errs.append("STL not watertight")
    if not m.is_winding_consistent:
        errs.append("STL winding inconsistent")
    if len(m.faces) != res["triangles"]:
        errs.append(f"STL triangles {len(m.faces)} != {res['triangles']}")
    parts = m.split(only_watertight=False)
    if len(parts) < n_bodies:
        errs.append(f"STL has {len(parts)} shells, expected >= {n_bodies}")
    if abs(m.volume - res["volume_mm3"]) > 0.02 * res["volume_mm3"] + 1:
        errs.append(f"STL volume {m.volume:.1f} vs B-rep {res['volume_mm3']:.1f}")
    # 3MF
    errs += check_3mf(files["3mf"], n_bodies, bool(res.get("single_object")))
    # STEP
    try:
        shp = bd.import_step(files["step"])
        sols = shp.solids()
        if len(sols) != n_bodies:
            errs.append(f"STEP has {len(sols)} solids, expected {n_bodies}")
        if not all(s.is_valid for s in sols):
            errs.append("STEP solid invalid")
        vol = sum(s.volume for s in sols)
        if abs(vol - res["volume_mm3"]) > 0.005 * res["volume_mm3"] + 0.5:
            errs.append(f"STEP volume {vol:.1f} vs {res['volume_mm3']:.1f}")
    except Exception as e:
        errs.append(f"STEP import failed: {e}")
    # bbox
    exp, tol = EXPECT[kind](res["params"])
    for axis, (got, want, tl) in enumerate(zip(res["bbox"], exp, tol)):
        if abs(got - want) > tl + 0.002 * want:
            errs.append(f"bbox {'xyz'[axis]} {got:.2f} != expected {want:.2f}")
    bb = m.bounds
    if abs(bb[0][2]) > 0.01:
        errs.append(f"not on the bed (z min {bb[0][2]:.3f})")
    if not keep and not errs:
        shutil.rmtree(out_dir, ignore_errors=True)
    return {"kind": kind, "name": name, "ok": not errs, "errors": errs, "seconds": wall,
            "gen_seconds": res["seconds"], "timing": res.get("timing", {}), "bbox": res["bbox"],
            "triangles": res["triangles"], "notes": res.get("notes", [])}


def contract_tests() -> list[tuple[str, bool, str]]:
    """CLI contract: schema, error codes, clamping, timeout."""
    out = []
    py = sys.executable

    def run(args, inp=None):
        p = subprocess.run([py, GEN] + args, capture_output=True, text=True, encoding="utf-8", input=inp)
        last = (p.stdout.strip().splitlines() or ["{}"])[-1]
        try:
            return p.returncode, json.loads(last), p.stdout
        except ValueError:
            return p.returncode, {}, p.stdout

    t = time.time()
    code, _, raw = run(["--schema"])
    try:
        sch = json.loads(raw)
        kinds = [g["kind"] for g in sch["generators"]]
        good = code == 0 and set(kinds) == set(MODULES)
        for g in sch["generators"]:
            good = good and bool(g["description"]) and bool(g["label"])
            for prm in g["params"]:
                good = good and all(k in prm for k in ("key", "type", "default", "label"))
                if prm["type"] in ("number", "integer"):
                    good = good and all(k in prm for k in ("min", "max", "step", "unit"))
        out.append(("schema", good, f"{len(kinds)} generators, {time.time() - t:.2f} s"))
    except Exception as e:
        out.append(("schema", False, str(e)))

    tmp = os.path.join(OUT_ROOT, "contract")
    code, res, _ = run(["--kind", "nope", "--out", tmp])
    out.append(("unknown_kind", code == 1 and res.get("error") == "unknown_kind", str(res)[:120]))
    code, res, _ = run(["--kind", "knob", "--params", "{bad json", "--out", tmp])
    out.append(("bad_params", code == 1 and res.get("error") == "bad_params", str(res)[:120]))
    code, res, _ = run(["--kind", "knob", "--params", "[1,2]", "--out", tmp])
    out.append(("params_not_object", code == 1 and res.get("error") == "bad_params", str(res)[:120]))
    code, res, _ = run(["--kind", "knob", "--formats", "stl,obj", "--out", tmp])
    out.append(("bad_formats", code == 1 and res.get("error") == "bad_formats", str(res)[:120]))
    code, res, _ = run(["--kind", "knob", "--params", json.dumps(
        {"diameter": 1e9, "height": "abc", "ridges": -5, "shaft": "hex", "evil": "x" * 50, "pointer": "yes"}),
        "--out", tmp])
    p = res.get("params", {})
    good = (code == 0 and res.get("ok") and p.get("diameter") == 80 and p.get("height") == 16 and
            p.get("ridges") == 0 and p.get("shaft") == "d" and p.get("pointer") is True and
            "evil" in res.get("ignored", []) and set(res.get("adjusted", [])) >= {"diameter", "height", "ridges"})
    out.append(("clamping", bool(good), json.dumps({k: res.get(k) for k in ("adjusted", "ignored")})[:160]))
    code, res, _ = run(["--kind", "bracket", "--params", "-", "--out", tmp, "--name", "../../x y"],
                       inp=json.dumps({"leg_a": 50}))
    good = code == 0 and res.get("ok") and res["params"]["leg_a"] == 50 and \
        os.path.dirname(res["files"]["stl"]) == os.path.abspath(tmp) and \
        os.path.basename(res["files"]["stl"]) == "______x_y.stl"
    out.append(("stdin_params_and_name_sanitised", bool(good), str(res.get("files"))[:160]))
    t = time.time()
    code, res, _ = run(["--kind", "thread", "--params", json.dumps({"part": "rod", "size": "M3", "length": 60}),
                        "--out", tmp, "--name", "slow", "--timeout", "5"])
    left = [f for f in os.listdir(tmp) if f.startswith("slow")] if os.path.isdir(tmp) else []
    out.append(("timeout", code == 1 and res.get("error") == "timeout" and not left,
                f"{time.time() - t:.1f} s, leftovers {left}"))
    shutil.rmtree(tmp, ignore_errors=True)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--jobs", type=int, default=1)
    ap.add_argument("--keep", action="store_true", help="keep output files of passing cases")
    ap.add_argument("--skip-contract", action="store_true")
    args = ap.parse_args()
    os.makedirs(OUT_ROOT, exist_ok=True)
    failures = 0

    if not args.skip_contract and not args.only:
        for name, ok, info in contract_tests():
            print(f"{'PASS' if ok else 'FAIL'}  contract/{name}  {info}", flush=True)
            failures += 0 if ok else 1

    todo = [c for c in cases() if not args.only or c[0] == args.only]
    results = []
    with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as ex:
        futs = [ex.submit(run_case, k, n, prm, args.keep) for k, n, prm in todo]
        for f in futs:
            r = f.result()
            results.append(r)
            tm = r.get("timing", {})
            info = (f"{r['seconds']:.1f} s (import {tm.get('import', 0):.1f}, build {tm.get('build', 0):.1f}, "
                    f"mesh {tm.get('mesh', 0):.1f}) bbox {r.get('bbox')} tris {r.get('triangles')}")
            print(f"{'PASS' if r['ok'] else 'FAIL'}  {r['kind']}/{r['name']}  {info}", flush=True)
            for e in r["errors"]:
                print(f"      ! {e}")
            for n_ in r.get("notes", []):
                print(f"      note: {n_}")
            failures += 0 if r["ok"] else 1

    print("\nTimings per generator (wall clock of generate.py, seconds):")
    by = {}
    for r in results:
        by.setdefault(r["kind"], []).append(r)
    for kind, rs in by.items():
        default = next((r["seconds"] for r in rs if r["name"] == "default"), float("nan"))
        worst = max(rs, key=lambda r: r["seconds"])
        print(f"  {kind:11s} default {default:5.1f}   worst {worst['seconds']:5.1f} ({worst['name']})   "
              f"cases {len(rs)}")
    total = len(results) + (0 if args.skip_contract or args.only else 9)
    print(f"\n{total - failures}/{total} passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
