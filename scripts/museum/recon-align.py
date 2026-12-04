"""Align an image->3D reconstruction to the museum's laser scan and measure how close it is.

usage: python recon-align.py SCAN.stl RECON.stl OUT_DIR [--keep-pedestal] [--fit-scale]
Run with E:\\PortraitChessCNC\\venv311 Python (trimesh, scipy). CPU only.

Steps: the reconstruction comes from a photo of the bust ON its pedestal, the scan has no pedestal, so the pedestal is
cut off (first height where the cross-section reaches 70 % of the widest one). Then the bust is scaled to the scan's
height (a single photo carries no absolute scale), centred, turned about the vertical axis (grid search, 3 degrees) and
refined with ICP (rigid, or with a uniform scale under --fit-scale). Metrics on 120k surface samples per mesh:
  chamfer = (mean d(scan->recon) + mean d(recon->scan)) / 2, as % of the scan height
  F-score at tau = 2 % of the height (precision: recon points near the scan, recall: scan points near the recon)
Writes OUT_DIR/recon-aligned.stl (full resolution, scan frame), recon-aligned-lo.stl, scan-lo.stl, metrics.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import trimesh
from scipy.spatial import cKDTree


def decimate(m: trimesh.Trimesh, faces: int) -> trimesh.Trimesh:
    if len(m.faces) <= faces:
        return m
    try:
        import pymeshlab
        ms = pymeshlab.MeshSet()
        ms.add_mesh(pymeshlab.Mesh(m.vertices, m.faces))
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=int(faces), preservenormal=True, qualitythr=0.3)
        c = ms.current_mesh()
        return trimesh.Trimesh(c.vertex_matrix(), c.face_matrix(), process=True)
    except Exception:
        return m.simplify_quadric_decimation(face_count=faces)


def width_profile(m: trimesh.Trimesh, n: int = 200):
    zs = np.linspace(m.bounds[0][2], m.bounds[1][2], n)
    v = m.vertices
    w = []
    band = (zs[1] - zs[0]) * 0.75
    for z in zs:
        sel = v[np.abs(v[:, 2] - z) < band]
        w.append(0.0 if len(sel) < 3 else float(max(np.ptp(sel[:, 0]), np.ptp(sel[:, 1]))))
    return zs, np.array(w)


def cut_pedestal(m: trimesh.Trimesh) -> tuple[trimesh.Trimesh, float]:
    zs, w = width_profile(m)
    wmax = w.max()
    i = int(np.argmax(w >= 0.7 * wmax))
    z = float(zs[i])
    bust = m.slice_plane([0, 0, z], [0, 0, 1], cap=True)
    return bust, z


def chamfer(a: np.ndarray, b: np.ndarray):
    da, _ = cKDTree(b).query(a)
    db, _ = cKDTree(a).query(b)
    return da, db


def rz(deg: float) -> np.ndarray:
    return trimesh.transformations.rotation_matrix(np.radians(deg), [0, 0, 1])


def main() -> int:
    scan_p, recon_p, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    keep = "--keep-pedestal" in sys.argv
    fit_scale = "--fit-scale" in sys.argv
    out.mkdir(parents=True, exist_ok=True)
    scan = trimesh.load(scan_p, force="mesh")
    recon_full = trimesh.load(recon_p, force="mesh")
    scan_h = float(scan.extents[2])
    if keep:
        bust, zcut = recon_full.copy(), float(recon_full.bounds[0][2])
    else:
        bust, zcut = cut_pedestal(recon_full)
    ped_frac = (zcut - recon_full.bounds[0][2]) / recon_full.extents[2]
    # Scale by height, centre on the scan's bounding-box centre.
    s = scan_h / float(bust.extents[2])
    bust.apply_scale(s)
    bust.apply_translation(scan.bounds.mean(0) - bust.bounds.mean(0))
    rng = np.random.default_rng(1)
    ps, _ = trimesh.sample.sample_surface(scan, 120_000, seed=1)
    pr0, _ = trimesh.sample.sample_surface(bust, 120_000, seed=2)
    c = scan.bounds.mean(0)
    sub_s = ps[rng.choice(len(ps), 8000, replace=False)]
    sub_r = pr0[rng.choice(len(pr0), 8000, replace=False)]
    tree_s = cKDTree(sub_s)
    best = (1e9, 0.0)
    for deg in np.arange(0, 360, 3):
        R = rz(deg)[:3, :3]
        q = (sub_r - c) @ R.T + c
        d1, _ = tree_s.query(q)
        d2, _ = cKDTree(q).query(sub_s)
        cd = d1.mean() + d2.mean()
        if cd < best[0]:
            best = (cd, float(deg))
    T0 = trimesh.transformations.concatenate_matrices(
        trimesh.transformations.translation_matrix(c), rz(best[1]), trimesh.transformations.translation_matrix(-c))
    M, _, cost = trimesh.registration.icp(sub_r, sub_s, initial=T0, threshold=1e-6, max_iterations=60,
                                           reflection=False, translation=True, scale=fit_scale)
    bust.apply_transform(M)
    pr = trimesh.transform_points(pr0, M)
    d_r2s, d_s2r = chamfer(pr, ps)
    tau = 0.02 * scan_h
    prec = float((d_r2s < tau).mean())
    rec = float((d_s2r < tau).mean())
    f = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    cd = (d_r2s.mean() + d_s2r.mean()) / 2
    # Viewing angles: rotation about Z applied to the reconstruction (degrees, from the transform).
    yaw = float(np.degrees(np.arctan2(M[1, 0], M[0, 0])))
    metrics = {
        "scan_height_mm": round(scan_h, 2),
        "scan_volume_cm3": round(abs(float(scan.volume)) / 1000, 1) if scan.is_watertight else None,
        "recon_full_height_mm": round(float(recon_full.extents[2]), 2),
        "pedestal_removed": not keep,
        "pedestal_fraction_of_height": round(float(ped_frac), 3),
        "recon_scale_factor": round(s * float(np.cbrt(abs(np.linalg.det(M[:3, :3])))), 4),
        "scale_fitted_by_icp": fit_scale,
        "recon_bust_volume_cm3": round(abs(float(bust.volume)) / 1000, 1) if bust.is_watertight else None,
        "yaw_deg": round(yaw, 1),
        "grid_yaw_deg": best[1],
        "chamfer_mm": round(float(cd), 3),
        "chamfer_pct_height": round(float(cd / scan_h * 100), 2),
        "chamfer_recon_to_scan_pct": round(float(d_r2s.mean() / scan_h * 100), 2),
        "chamfer_scan_to_recon_pct": round(float(d_s2r.mean() / scan_h * 100), 2),
        "p95_pct_height": round(float(np.percentile(np.r_[d_r2s, d_s2r], 95) / scan_h * 100), 2),
        "fscore_tau_pct": 2.0,
        "precision": round(prec, 3),
        "recall": round(rec, 3),
        "fscore": round(f, 3),
        "samples": 120000,
        "transform": M.tolist(),
    }
    bust.export(out / "recon-aligned.stl")
    decimate(bust, 120_000).export(out / "recon-aligned-lo.stl")
    decimate(bust, 15_000).export(out / "recon-aligned-wire.stl")
    decimate(scan, 160_000).export(out / "scan-lo.stl")
    # Point cloud for the build-up animation: surface samples of the aligned reconstruction.
    pr[:40_000].astype("<f4").tofile(out / "points.bin")
    metrics["center"] = [float(x) for x in scan.bounds.mean(0)]
    (out / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps({k: v for k, v in metrics.items() if k != "transform"}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
