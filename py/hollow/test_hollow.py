#!/usr/bin/env python3
"""Tests for hollow.py. Run with the venv python:

    E:\\SplitSTL\\venv-mesh\\Scripts\\python.exe py/hollow/test_hollow.py [--work DIR] [--quick]

For every model: runs the CLI, then checks
  - JSON contract (PROGRESS lines, ok, fields) and run time
  - result is watertight / consistently wound, volume matches the JSON
  - every cavity opens to the outside: flood fill of the voxelised result from
    the outside reaches the cavity, and no enclosed air pocket remains
    (independent voxelization along X; the tool itself uses Z)
  - minimum wall >= 0.9 x requested (exact point-to-mesh distances from the
    inner surface to the original outer surface, away from the hole bores)
  - the outer surface is kept: original vertices are still there
  - plugs: one closed cylinder per hole
Error cases: open mesh -> not_closed, thin plate -> no_cavity, bad arguments.
Prints PASS/FAIL lines; exit code 1 if anything fails.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import subprocess
import sys
import tempfile
import time

import numpy as np
import trimesh
from scipy import ndimage
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
import hollow as H  # noqa: E402

FAILS: list[str] = []
SUMMARY: list[str] = []


def check(name: str, cond: bool, detail: str = '') -> bool:
    print(f"{'PASS' if cond else 'FAIL'} {name}{(': ' + detail) if detail else ''}", flush=True)
    if not cond:
        FAILS.append(name)
    return cond


def run_cli(inp: str, out: str, *extra: str):
    cmd = [sys.executable, os.path.join(HERE, 'hollow.py'), '--in', inp, '--out', out, *extra]
    t = time.time()
    p = subprocess.run(cmd, capture_output=True, text=True)
    secs = time.time() - t
    lines = [l for l in p.stdout.splitlines() if l.strip()]
    prog = [l for l in lines if l.startswith('PROGRESS ')]
    try:
        js = json.loads(lines[-1]) if lines else None
    except json.JSONDecodeError:
        js = None
    return p.returncode, js, prog, secs, p.stderr


def outer_of(path: str):
    V, F = H.load_mesh(path)
    V, F = H.check_closed(V, F)
    man = H.build_outer(V, F)[0]
    return H.manifold_arrays(man)


def axis_dist(pts, hole):
    pos = np.array(hole[:3])
    d = np.array(hole[3:])
    rel = pts - pos
    along = rel @ d
    perp = np.linalg.norm(rel - along[:, None] * d, axis=1)
    return perp, along


def check_model(name: str, src: str, work: str, wall: float = 2.0, hole_d: float = 3.0, holes: int = 2,
                extra: tuple = (), max_seconds: float = 60.0, min_cavities: int = 1, negative_control: bool = False,
                keep_below_z: float | None = None, expect_warning: str | None = None):
    """keep_below_z: everything under this height (thin features) must be left untouched by the holes."""
    out = os.path.join(work, 'out', name)
    args = ['--wall', str(wall), '--holes', str(holes), '--hole-d', str(hole_d), *extra]
    if negative_control:
        args.append('--save-cavity')
    code, js, prog, secs, err = run_cli(src, out, *args)
    if not check(f'{name} cli ok', code == 0 and js is not None and js.get('ok') is True,
                 f'exit {code} json {js} stderr {err[-400:]}'):
        return
    check(f'{name} progress lines', len(prog) >= 5 and prog[-1].startswith('PROGRESS 1'), f'{len(prog)} lines')
    for k in ('stl', 'volume_before_mm3', 'volume_after_mm3', 'resin_saved_pct', 'wall_mm', 'holes', 'seconds'):
        if k not in js:
            check(f'{name} json field {k}', False)
    check(f'{name} time < {max_seconds:.0f}s', secs < max_seconds, f'{secs:.1f}s wall-clock, tool {js["seconds"]}s')
    check(f'{name} resin saved', js['resin_saved_pct'] > 5, f"{js['resin_saved_pct']}%")
    nh = len(js['holes'])
    check(f'{name} cavities and holes', js['cavities'] >= min_cavities and nh >= js['cavities'] * min(holes, 1)
          and (holes > 0 or nh == 0), f"{js['cavities']} cavities, {nh} holes")
    if expect_warning:
        check(f'{name} warning "{expect_warning}"', any(expect_warning in w for w in js['warnings']), str(js['warnings']))

    OV, OF = outer_of(src)
    outer_tm = trimesh.Trimesh(OV, OF, process=False)
    res = trimesh.load(js['stl'], force='mesh', process=True)
    check(f'{name} watertight', bool(res.is_watertight and res.is_winding_consistent),
          f'{len(res.faces)} triangles')
    check(f'{name} volume matches', abs(res.volume - js['volume_after_mm3']) <= 0.01 * js['volume_after_mm3'] + 1,
          f"mesh {res.volume:.1f} vs json {js['volume_after_mm3']}")
    n_outer_bodies = len(outer_tm.split(only_watertight=False))
    n_res_bodies = len(res.split(only_watertight=False))
    if holes > 0:
        check(f'{name} cavities connected to the skin', n_res_bodies == n_outer_bodies,
              f'{n_res_bodies} shells in result, {n_outer_bodies} in input')

    # --- outer surface kept
    tree_r = cKDTree(res.vertices)
    d_o, _ = tree_r.query(OV, k=1)
    kept = np.mean(d_o < 1e-4)
    check(f'{name} outer surface kept', kept > 0.97, f'{kept * 100:.2f}% of outer vertices unchanged')
    # a hole at the lowest point may remove the extreme vertex, so: inside the original box, extents kept
    within = np.all(res.bounds[0] >= outer_tm.bounds[0] - 1e-3) and np.all(res.bounds[1] <= outer_tm.bounds[1] + 1e-3)
    check(f'{name} bounding box kept', bool(within and np.all(res.extents >= 0.95 * outer_tm.extents)),
          f'{np.round(res.extents, 2).tolist()} vs {np.round(outer_tm.extents, 2).tolist()}')

    # --- wall thickness
    RV = np.asarray(res.vertices)
    tree_o = cKDTree(OV)
    d_ov, _ = tree_o.query(RV, k=1)
    cand = d_ov > 1e-4                                   # not an original outer vertex
    r = hole_d / 2.0
    for hl in js['holes']:
        perp, along = axis_dist(RV, hl)
        cand &= ~((perp < r + 0.6) & (along > -(3.0 * wall + r + 1.0)) & (along < 2.0))
    inner = RV[cand]
    if check(f'{name} inner surface present', len(inner) > 50, f'{len(inner)} inner vertices'):
        samples, _ = H.surface_samples(OV, OF, 0.25)
        d_apx, _ = cKDTree(samples).query(inner, k=1, workers=-1)
        pick = np.argsort(d_apx)[:4000]
        rng = np.random.default_rng(1)
        pick = np.unique(np.concatenate([pick, rng.choice(len(inner), min(4000, len(inner)), replace=False)]))
        pts = inner[pick]
        _, d_ex, _ = trimesh.proximity.closest_point(outer_tm, pts)
        # points that lie on the outer surface (not original vertices) are hole rims missed by the filter
        on_skin = d_ex < 1e-3
        dmin = float(d_ex[~on_skin].min()) if np.any(~on_skin) else 0.0
        check(f'{name} min wall >= 0.9 x {wall}', dmin >= 0.9 * wall and np.sum(on_skin) == 0,
              f'min {dmin:.3f} mm, median {np.median(d_ex):.3f} mm over {len(pts)} inner points'
              f'{", %d inner points on the skin" % int(np.sum(on_skin)) if np.any(on_skin) else ""}')

    # --- cavity reachable from outside (independent voxelization along X)
    ext = outer_tm.extents
    ht = min(hole_d / 6.0, wall / 3.0)
    ht = max(ht, float(np.cbrt(np.prod(ext + 4 * ht) / 25e6)))
    pad = 3
    lo = outer_tm.bounds[0]
    shape = tuple((np.ceil(ext / ht).astype(int) + 2 * pad + 1).tolist())
    origin = lo - pad * ht + np.array([0.0171, 0.0093, 0.0217]) * ht
    in_o = H.winding_voxelize(OV, OF, origin, ht, shape, axis=0)
    in_r = H.winding_voxelize(np.asarray(res.vertices), np.asarray(res.faces), origin, ht, shape, axis=0)
    air = ~in_r
    lab, n = ndimage.label(air)
    outside = lab[0, 0, 0]
    cav = in_o & air                      # removed material: cavity + hole bores
    reached = float(np.mean(lab[cav] == outside)) if np.any(cav) else 0.0
    # enclosed air inside the original solid = resin trap (crevices of the original skin don't count)
    trapped = np.bincount(lab[cav & (lab != outside)], minlength=n + 1)
    trapped_mm3 = float(trapped.max() * ht ** 3) if trapped.size else 0.0
    if holes > 0:
        check(f'{name} cavity drains to outside', reached > 0.999 and trapped_mm3 < 1.0,
              f'{reached * 100:.3f}% of {int(cav.sum())} cavity voxels reached, largest sealed pocket {trapped_mm3:.2f} mm3 '
              f'(voxel {ht:.3f} mm)')
    else:
        check(f'{name} no holes -> cavity sealed', trapped_mm3 > 100, f'{trapped_mm3:.0f} mm3 enclosed')
    if keep_below_z is not None:
        from manifold3d import Manifold  # noqa: F401
        vb = H.to_manifold(OV, OF).trim_by_plane([0.0, 0.0, -1.0], -keep_below_z).volume()
        va = H.to_manifold(np.asarray(res.vertices), np.asarray(res.faces)).trim_by_plane([0.0, 0.0, -1.0],
                                                                                          -keep_below_z).volume()
        check(f'{name} thin features under z={keep_below_z} untouched', abs(va - vb) <= 1e-3 * vb + 0.01,
              f'{va:.2f} vs {vb:.2f} mm3')
    if negative_control:
        cv = trimesh.load(os.path.join(out, 'cavity.stl'), force='mesh', process=True)
        sealed_V = np.concatenate([OV, cv.vertices])
        sealed_F = np.concatenate([OF, np.asarray(cv.faces)[:, ::-1] + len(OV)])
        in_s = H.winding_voxelize(sealed_V, sealed_F, origin, ht, shape, axis=0)
        lab2, n2 = ndimage.label(~in_s)
        s2 = np.bincount(lab2.reshape(-1), minlength=n2 + 1)
        s2[0] = 0
        s2[lab2[0, 0, 0]] = 0
        check(f'{name} negative control (no holes -> sealed pocket found)', s2.max() * ht ** 3 > 100,
              f'{s2.max() * ht ** 3:.0f} mm3 enclosed')

    # --- plugs
    if js.get('plugs'):
        pl = trimesh.load(js['plugs'], force='mesh', process=True)
        parts = pl.split(only_watertight=False)
        check(f'{name} plugs', pl.is_watertight and len(parts) == nh,
              f'{len(parts)} plugs for {nh} holes, d {js["plug_d_mm"]} mm')
    SUMMARY.append(f"{name:28s} tris {js['triangles_in']:>7} -> {js['triangles_out']:>7}  voxel {js['voxel_mm']:.3f} mm"
                   f"  {js['seconds']:6.1f} s  peak {js['peak_mem_mb']} MB  saved {js['resin_saved_pct']:5.1f}%"
                   f"  cavities {js['cavities']} holes {nh}  {js['timings']}")


def expect_error(name: str, src: str, work: str, code_expected: str, *extra: str):
    code, js, _, _, err = run_cli(src, os.path.join(work, 'out', name), *extra)
    check(f'{name} -> {code_expected}', code == 1 and js is not None and js.get('ok') is False
          and js.get('error') == code_expected, f'exit {code} json {js} {err[-300:]}')


def scaled_copy(src: str, dst: str, size: float) -> str:
    m = trimesh.load(src, force='mesh', process=False)
    m.apply_scale(size / float(m.extents.max()))
    m.apply_translation(-m.bounds[0])
    m.export(dst)
    return dst


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', default=None)
    ap.add_argument('--quick', action='store_true', help='synthetic shapes + one real model only')
    a = ap.parse_args()
    work = a.work or tempfile.mkdtemp(prefix='hollow-test-')
    inp = os.path.join(work, 'in')
    os.makedirs(inp, exist_ok=True)
    print(f'work dir {work}', flush=True)
    t_all = time.time()

    # synthetic shapes
    s = trimesh.creation.icosphere(subdivisions=5, radius=20.0)
    s.apply_translation([0, 0, 20])
    s.export(os.path.join(inp, 'sphere.stl'))
    b = trimesh.creation.box(extents=[40, 30, 25])
    b.apply_translation([20, 15, 12.5])
    b.export(os.path.join(inp, 'cube.stl'))
    # two balls joined by a thin rod: two cavities, each needs its own holes
    s1 = trimesh.creation.icosphere(subdivisions=4, radius=12.0)
    s2 = s1.copy()
    s2.apply_translation([40, 0, 0])
    rod = trimesh.creation.cylinder(radius=1.5, height=30, sections=24)
    rod.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [0, 1, 0]))
    rod.apply_translation([20, 0, 0])
    trimesh.util.concatenate([s1, s2, rod]).export(os.path.join(inp, 'dumbbell.stl'))
    # sphere that already has a sealed void (inward-facing inner shell)
    so = trimesh.creation.icosphere(subdivisions=5, radius=25.0)
    sv = trimesh.creation.icosphere(subdivisions=3, radius=8.0)
    sv.apply_translation([4, 3, 6])
    sv.invert()
    v_s = trimesh.util.concatenate([so, sv])
    v_s.apply_translation([0, 0, 25])
    v_s.export(os.path.join(inp, 'void-sphere.stl'))
    # box with 0.8 mm fins under its floor: holes must fall between the fins
    parts = [trimesh.creation.box(extents=[40, 40, 20])]
    parts[0].apply_translation([20, 20, 10])
    for x in (4, 12, 20, 28, 36):
        fin = trimesh.creation.box(extents=[0.8, 40, 6.5])
        fin.apply_translation([x, 20, -6 + 3.25])
        parts.append(fin)
    trimesh.util.concatenate(parts).export(os.path.join(inp, 'finned-box.stl'))
    # error inputs
    op = trimesh.creation.box(extents=[30, 30, 30])
    op.update_faces(np.arange(len(op.faces)) != 0)
    op.export(os.path.join(inp, 'open.stl'))
    trimesh.creation.box(extents=[60, 60, 3]).export(os.path.join(inp, 'plate.stl'))

    check_model('sphere', os.path.join(inp, 'sphere.stl'), work, negative_control=True)
    check_model('cube', os.path.join(inp, 'cube.stl'), work)
    check_model('cube-top-wall3', os.path.join(inp, 'cube.stl'), work, wall=3.0, hole_d=4.0, holes=3,
                extra=('--hole-side', 'top'))
    check_model('dumbbell', os.path.join(inp, 'dumbbell.stl'), work, min_cavities=2)
    check_model('dumbbell-fine-hole5', os.path.join(inp, 'dumbbell.stl'), work, hole_d=5.0, min_cavities=2,
                extra=('--resolution', '300'))
    check_model('void-sphere', os.path.join(inp, 'void-sphere.stl'), work, expect_warning='sealed inner voids')
    check_model('finned-box', os.path.join(inp, 'finned-box.stl'), work, keep_below_z=0.0)
    check_model('sphere-no-holes', os.path.join(inp, 'sphere.stl'), work, holes=0, expect_warning='no drain holes')
    expect_error('open-box', os.path.join(inp, 'open.stl'), work, 'not_closed')
    expect_error('thin-plate', os.path.join(inp, 'plate.stl'), work, 'no_cavity')
    expect_error('bad-wall', os.path.join(inp, 'cube.stl'), work, 'bad_args', '--wall', '-1')
    expect_error('bad-resolution', os.path.join(inp, 'cube.stl'), work, 'bad_args', '--resolution', '5')
    expect_error('missing-file', os.path.join(inp, 'nope.stl'), work, 'read_failed')

    real = os.path.join(REPO, 'data', 'image3d-test', 'text-dragon-colour', 'figure.stl')
    if os.path.isfile(real):
        check_model('text-dragon-colour', real, work)
    else:
        print('SKIP text-dragon-colour (file not found)')
    if not a.quick:
        d2 = os.path.join(REPO, 'data', 'image3d-test', 'dragon', 'figure.stl')
        if os.path.isfile(d2):
            check_model('dragon', d2, work)
            check_model('dragon-200mm', scaled_copy(d2, os.path.join(inp, 'dragon200.stl'), 200.0), work)
            check_model('dragon-wall1.5-auto', d2, work, wall=1.5, hole_d=2.5, extra=('--hole-side', 'auto'))
        conv = sorted(glob.glob(os.path.join(REPO, 'examples-src', 'converted', '*.stl')))
        for f in conv:
            nm = os.path.splitext(os.path.basename(f))[0]
            m = trimesh.load(f, force='mesh', process=True)
            if not m.is_watertight:
                expect_error(nm, f, work, 'not_closed')
                continue
            check_model(nm + '-120mm', scaled_copy(f, os.path.join(inp, nm + '.stl'), 120.0), work)

    print('\nSUMMARY')
    for line in SUMMARY:
        print(line)
    print(f'total {time.time() - t_all:.1f} s')
    if FAILS:
        print(f'\n{len(FAILS)} FAILED: ' + ', '.join(FAILS))
        return 1
    print('\nALL PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
