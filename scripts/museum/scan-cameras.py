"""Camera poses of a finished photo scan, moved into the frame of the final scan.stl (Z up, mm), for the home-page
figure (scripts/museum/scan-render.mjs). CPU only, no GPU.

usage (the Python of gpu/scan.py, which has trimesh + open3d):
  E:\\PortraitChessCNC\\venv311\\Scripts\\python.exe scripts/museum/scan-cameras.py ^
      E:\\SplitSTL\\scan-test\\work-std\\scan-<id> E:\\SplitSTL\\scan-test\\out-standard-40x2MP\\scan.stl OUT.json

Replays gpu/scan.py's postprocess() on the kept AliceVision work folder (meshFiltered/mesh.obj + sfm/cameras.sfm):
ground rotation, ground offset, footprint PCA turn, centring and scale to the requested height. The small final
re-scale after solidify is recovered from the bounding boxes, then an ICP pass on the surface removes what is left
(the RANSAC ground plane is random, so a replay is a few tenths of a degree off).
Writes {cameras: [{image, C: [x,y,z], R: 3x3 world->camera rows, fx, w, h}], views, aligned, rmsMm}.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "gpu"))
import scan as S  # noqa: E402  (gpu/scan.py: no side effects on import)


def main() -> int:
    work, stl, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    import trimesh

    sfm = json.loads((work / "sfm" / "cameras.sfm").read_text(encoding="utf-8", errors="ignore"))
    intr = sfm["intrinsics"][0]
    w, h = float(intr["width"]), float(intr["height"])
    fx = float(intr["focalLength"]) / float(intr["sensorWidth"]) * w
    poses = {}
    for p in sfm["poses"]:
        tr = p["pose"]["transform"]
        poses[str(p["poseId"])] = (np.array([float(v) for v in tr["rotation"]]).reshape(3, 3, order="F"),
                                   np.array([float(v) for v in tr["center"]]))
    views = [(Path(v["path"]).name, poses[str(v["poseId"])]) for v in sfm["views"] if str(v["poseId"]) in poses]
    views.sort(key=lambda x: x[0])
    names = [n for n, _ in views]
    cams = [rc for _, rc in views]

    mesh = S.load_mesh(work / "meshFiltered" / "mesh.obj")
    sample = mesh.vertices[np.random.default_rng(0).choice(len(mesh.vertices), min(2000, len(mesh.vertices)), replace=False)]
    up, look, Cs, dist = S.camera_frame(cams, sample)
    flip = np.diag([1.0, -1.0, -1.0])
    Rs = np.array([R for R, _ in cams]) @ flip  # world->camera rows, in the mesh frame
    ground = S.find_ground(mesh, up, look, Cs, dist)
    if ground is None:
        raise SystemExit("no ground plane found: this replay expects the scan.py ground path")
    n, dd, cut = ground
    R = S.rotation_to_z(n)
    T = np.eye(4)
    T[:3, :3] = R
    mesh.apply_transform(T)
    look = R @ look
    Cs = Cs @ R.T
    Rs = Rs @ R.T
    z0 = -dd
    mesh.apply_translation([0, 0, -z0])
    look[2] -= z0
    Cs[:, 2] -= z0
    near = np.linalg.norm(mesh.vertices - look, axis=1) < 0.9 * dist
    mesh = trimesh.Trimesh(mesh.vertices, mesh.faces[near[mesh.faces].all(1)], process=False)
    mesh.remove_unreferenced_vertices()
    obj = S.keep_object(mesh, look[:2], dist, cut)
    xy = obj.vertices[:, :2] - obj.vertices[:, :2].mean(0)
    wv, V = np.linalg.eigh(np.cov(xy.T))
    a = V[:, np.argmax(wv)]
    ang = -np.arctan2(a[1], a[0])
    Rz = trimesh.transformations.rotation_matrix(ang, [0, 0, 1])[:3, :3]
    obj.apply_transform(trimesh.transformations.rotation_matrix(ang, [0, 0, 1]))
    Cs = Cs @ Rz.T
    Rs = Rs @ Rz.T
    shift = np.array([-(obj.bounds[0][0] + obj.bounds[1][0]) / 2, -(obj.bounds[0][1] + obj.bounds[1][1]) / 2, 0.0])
    obj.apply_translation(shift)
    Cs = Cs + shift

    # Final similarity: uniform scale from the heights (object stands on z = 0 in both), then ICP to refine.
    target = trimesh.load(stl, force="mesh")
    s = float(target.bounds[1][2] / obj.bounds[1][2])
    obj.apply_scale(s)
    Cs = Cs * s
    pts = obj.sample(20000)
    M, _, cost = trimesh.registration.icp(pts, target, initial=np.eye(4), threshold=1e-6, max_iterations=60,
                                          reflection=False, scale=True)
    moved = trimesh.transform_points(pts, M)
    _, dists, _ = trimesh.proximity.closest_point(target, moved[::4])
    rms = float(np.sqrt(np.mean(dists ** 2)))
    sc = float(np.cbrt(np.linalg.det(M[:3, :3])))
    Rm = M[:3, :3] / sc
    Cs = (Cs @ M[:3, :3].T) + M[:3, 3]
    Rs = Rs @ Rm.T
    print(f"scale {s:.2f} mm/unit, ICP scale {sc:.4f}, rotation {np.degrees(np.arccos(np.clip((np.trace(Rm) - 1) / 2, -1, 1))):.2f} deg, "
          f"shift {np.round(M[:3, 3], 2).tolist()}, surface rms {rms:.2f} mm")
    res = {
        "views": len(sfm["views"]),
        "aligned": len(cams),
        "rmsMm": round(rms, 2),
        "cameras": [{"image": nm, "C": np.round(C, 3).tolist(), "R": np.round(Rr, 6).tolist(), "fx": round(fx, 2), "w": w, "h": h}
                    for nm, C, Rr in zip(names, Cs, Rs)],
    }
    out.write_text(json.dumps(res, indent=1))
    d = np.linalg.norm(Cs[:, :2], axis=1)
    print(f"{len(cams)} cameras, horizontal distance {d.min():.0f}-{d.max():.0f} mm, height {Cs[:, 2].min():.0f}-{Cs[:, 2].max():.0f} mm")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
