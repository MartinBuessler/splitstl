"""End-to-end check of gpu/scan.py on a photo set (default: AliceVision's Buddha dataset, CC-BY-4.0, test use only, never
shipped; dataset_monstree, no licence file, also test only).

1. Picks --count photos evenly spread over the set and resizes them to ~--mp megapixels (like the site's client-side
   resizing), keeping make / model / focal length in the EXIF (or, with --strip-exif, writing them to camera.json).
2. GPU courtesy: waits until the live API reports empty GPU queues (image3d and repair) and takes the lock file
   E:\\SplitSTL\\gpu-test.lock (retry every 60 s, give up after 60 min); the lock is removed right after the run.
3. Runs scan.py, timing each PROGRESS stage, sampling the GPU memory with nvidia-smi every 0.5 s.
4. Checks the STL: watertight solid, one main shell, face budget, size equal to --size-mm along the longest axis.

usage: test_scan.py [--dataset DIR] [--count 40] [--mp 2.0] [--quality fast|standard] [--size-mm 150]
                    [--keep-ground] [--strip-exif] [--work-root DIR] [--keep-work] [--from-mesh WORK_DIR] [--no-gpu-guard]
                    [--script scan.py] [--masks-check WORK_DIR]
--from-mesh re-runs only the post-processing on a kept AliceVision cache (no GPU, no lock needed).
--masks-check WORK_DIR (CPU only, on a kept cache of an object on a table, e.g. the Buddha): the object silhouettes
  1. leave a clean scene as it was (volume within 2 %), 2. remove a box added against the object (clutter the photos
  don't show; without masks it stays glued), 3. are ignored when they show something else (masks replaced by a disc
  in a corner: same result as without masks).
Exit 0 when every check passes. A JSON report is written next to the outputs.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
PY = Path(os.environ.get("SCAN_PYTHON", r"E:\PortraitChessCNC\venv311\Scripts\python.exe"))
DATASET = Path(r"E:\SplitSTL\scan-test\dataset_buddha\buddha")
TEST_ROOT = Path(r"E:\SplitSTL\scan-test")
LOCK = Path(r"E:\SplitSTL\gpu-test.lock")
HEALTH = "http://localhost:8787/api/health"


def make_subset(src: Path, dst: Path, count: int, mp: float, strip_exif: bool) -> int:
    from PIL import Image, ImageOps

    files = sorted(p for p in src.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    if count and count < len(files):
        step = len(files) / count
        files = [files[int(i * step)] for i in range(count)]
    dst.mkdir(parents=True, exist_ok=True)
    for old in dst.iterdir():
        old.unlink()
    cams = {}
    for p in files:
        with Image.open(p) as im:
            ex = im.getexif()
            sub = ex.get_ifd(0x8769)
            cam = {"make": ex.get(0x010F), "model": ex.get(0x0110), "focal_mm": sub.get(0x920A), "focal35": sub.get(0xA405)}
            cam = {k: (float(v) if k.startswith("focal") else str(v)) for k, v in cam.items() if v}
            im = ImageOps.exif_transpose(im).convert("RGB")
            s = (mp * 1e6 / (im.width * im.height)) ** 0.5
            if s < 1:
                im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
            exif = Image.Exif()
            if not strip_exif:
                if cam.get("make"):
                    exif[0x010F] = cam["make"]
                if cam.get("model"):
                    exif[0x0110] = cam["model"]
                e2 = exif.get_ifd(0x8769)
                if cam.get("focal_mm"):
                    e2[0x920A] = cam["focal_mm"]
                if cam.get("focal35"):
                    e2[0xA405] = int(cam["focal35"])
            else:
                cams[p.stem + ".jpg"] = cam
            im.save(dst / (p.stem + ".jpg"), "JPEG", quality=90, exif=exif.tobytes())
    if strip_exif:
        (dst / "camera.json").write_text(json.dumps(cams), encoding="utf-8")
    return len(files)


def gpu_queues_empty() -> tuple[bool, str]:
    try:
        with urllib.request.urlopen(HEALTH, timeout=10) as r:
            h = json.loads(r.read().decode("utf-8"))
        g = h.get("gpuQueue") or {}  # every GPU tool goes through it (server/tasks.ts)
        running, waiting = len(g.get("running") or []), int(g.get("waiting") or 0)
        q = int((h.get("image3d") or {}).get("queue") or 0)
        rq = int(h.get("repairQueue") or 0)
        free = running == 0 and waiting == 0 and q == 0 and rq == 0
        return free, f"gpuQueue running={running} waiting={waiting} image3d.queue={q} repairQueue={rq}"
    except Exception as exc:  # noqa: BLE001 - API down: nothing of the live service is using the GPU through it
        return True, f"health unreachable ({type(exc).__name__})"


def take_gpu(max_wait: float = 3600) -> None:
    t0 = time.time()
    while True:
        free, why = gpu_queues_empty()
        if free:
            try:
                fd = os.open(str(LOCK), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, f"test_scan.py pid {os.getpid()} {time.ctime()}\n".encode())
                os.close(fd)
                print(f"[gpu] lock taken ({why})", flush=True)
                return
            except FileExistsError:
                why = "lock file present (another agent is testing)"
        if time.time() - t0 > max_wait:
            raise SystemExit(f"[gpu] gave up after {max_wait / 60:.0f} min: {why}")
        print(f"[gpu] waiting: {why}", flush=True)
        time.sleep(60)


def release_gpu() -> None:
    try:
        LOCK.unlink()
        print("[gpu] lock released", flush=True)
    except FileNotFoundError:
        pass


class VramSampler:
    """Total GPU memory in use, sampled every 0.5 s (Windows WDDM gives no per-process figure)."""

    def __init__(self):
        self.samples: list[int] = []
        self.proc = subprocess.Popen(["nvidia-smi", "--query-gpu=memory.used,utilization.gpu", "--format=csv,noheader,nounits",
                                      "-lms", "500"], stdout=subprocess.PIPE, text=True)
        self.util: list[int] = []
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.proc.stdout:
            try:
                mem, util = (int(x.strip()) for x in line.split(","))
                self.samples.append(mem)
                self.util.append(util)
            except ValueError:
                pass

    def stop(self):
        self.proc.terminate()


def run_post(script: Path, work: Path, out: Path, masks: str, extra: list[str] | None = None) -> dict:
    """scan.py --from-mesh on a kept cache: the result JSON (CPU only)."""
    cmd = [str(PY), str(script), "--images", "-", "--out", str(out), "--quality", "standard", "--size-mm", "150",
           "--axis", "z", "--from-mesh", str(work), "--masks", masks] + (extra or [])
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="-1")
    p = subprocess.run(cmd, capture_output=True, text=True, env=env)
    res = next((json.loads(ln) for ln in p.stdout.splitlines() if ln.startswith("{")), None)
    if not res:
        raise SystemExit(f"no result from {' '.join(cmd)}: {p.stderr[-800:]}")
    return res


def copy_work(src: Path, dst: Path, mesh=None) -> None:
    import shutil

    if dst.exists():
        shutil.rmtree(dst)
    for sub in ["sfm", "images"] + [p.name for p in src.glob("masks-*")]:
        if (src / sub).exists():
            shutil.copytree(src / sub, dst / sub)
    (dst / "meshFiltered").mkdir(parents=True)
    if mesh is None:
        shutil.copyfile(src / "meshFiltered" / "mesh.obj", dst / "meshFiltered" / "mesh.obj")
    else:
        mesh.export(dst / "meshFiltered" / "mesh.obj")


def masks_check(script: Path, work: Path) -> int:
    import importlib.util

    import numpy as np
    import trimesh
    from PIL import Image, ImageDraw

    spec = importlib.util.spec_from_file_location("scan_under_test", script)
    scan = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(scan)
    root = TEST_ROOT / "masks-check"
    checks: dict[str, bool] = {}
    info: dict = {}

    # 1. Clean scene (this also computes the masks once, cached in the kept cache's masks/ folder).
    off = run_post(script, work, root / "clean-off", "off")
    on = run_post(script, work, root / "clean-auto", "auto")
    m = on.get("masks") or {}
    info["clean"] = {"off_cm3": off["volume_cm3"], "auto_cm3": on["volume_cm3"], "masks": m}
    checks["clean_masks_used"] = bool(m.get("used"))
    checks["clean_coverage_ge_90pct"] = float(m.get("coverage") or 0) >= 0.9
    checks["clean_volume_within_2pct"] = abs(on["volume_cm3"] - off["volume_cm3"]) <= 0.02 * off["volume_cm3"]

    # 2. A box against the object, standing on the support plane, a third of its width, half its height.
    mesh = scan.load_mesh(work / "meshFiltered" / "mesh.obj")
    _, cams = scan.read_cameras(work / "sfm" / "cameras.sfm")
    sample = mesh.vertices[np.random.default_rng(0).choice(len(mesh.vertices), 2000, replace=False)]
    up, look, Cs, dist = scan.camera_frame(cams, sample)
    ground = scan.find_ground(mesh, up, look, Cs, dist)
    if ground is None:
        raise SystemExit("masks-check needs a cache of an object standing on a table")
    n, dd, cut = ground
    T = np.eye(4)
    T[:3, :3] = scan.rotation_to_z(n)
    T[2, 3] = dd
    m2 = mesh.copy()
    m2.apply_transform(T)
    lookT = trimesh.transform_points(look[None], T)[0]
    near = np.linalg.norm(m2.vertices - lookT, axis=1) < 0.9 * dist
    m2 = trimesh.Trimesh(m2.vertices, m2.faces[near[m2.faces].all(1)], process=False)
    lo, hi = scan.keep_object(m2, lookT[:2], dist, cut).bounds
    size = hi - lo
    bx = np.array([size[0] / 3, size[1] / 3, size[2] / 2])
    box = trimesh.creation.box(extents=bx).subdivide().subdivide().subdivide()
    box.apply_translation([hi[0] + bx[0] / 2 - 0.01 * size[0], (lo[1] + hi[1]) / 2, bx[2] / 2])
    box.apply_transform(np.linalg.inv(T))
    copy_work(work, root / "work-clutter", trimesh.util.concatenate([mesh, box]))
    c_off = run_post(script, root / "work-clutter", root / "clutter-off", "off")
    c_on = run_post(script, root / "work-clutter", root / "clutter-auto", "auto")
    w_clean = max(on["size_mm"][:2])
    info["clutter"] = {"clean_width_mm": w_clean, "off_size_mm": c_off["size_mm"], "auto_size_mm": c_on["size_mm"],
                       "off_cm3": c_off["volume_cm3"], "auto_cm3": c_on["volume_cm3"], "masks": c_on.get("masks")}
    checks["clutter_glued_without_masks"] = max(c_off["size_mm"][:2]) >= 1.2 * w_clean
    checks["clutter_removed_with_masks"] = abs(max(c_on["size_mm"][:2]) - w_clean) <= 0.03 * w_clean and         abs(c_on["volume_cm3"] - on["volume_cm3"]) <= 0.03 * on["volume_cm3"]

    # 3. Masks that show something else: a disc in a corner of every photo.
    copy_work(work, root / "work-wrong")
    for f in (root / "work-wrong").glob("masks-*/*.png"):
        with Image.open(f) as im:
            w, h = im.size
        wrong = Image.new("L", (w, h), 0)
        ImageDraw.Draw(wrong).ellipse([0, 0, w // 4, w // 4], fill=255)
        wrong.save(f)
    wr = run_post(script, root / "work-wrong", root / "wrong-auto", "auto")
    info["wrong"] = {"auto_cm3": wr["volume_cm3"], "masks": wr.get("masks")}
    checks["wrong_masks_ignored"] = not (wr.get("masks") or {}).get("used") and         abs(wr["volume_cm3"] - off["volume_cm3"]) <= 0.02 * off["volume_cm3"]

    report = {"work": str(work), "script": str(script), "checks": checks, "info": info}
    root.mkdir(parents=True, exist_ok=True)
    (root / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if all(checks.values()) else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default=str(DATASET))
    ap.add_argument("--count", type=int, default=40)
    ap.add_argument("--mp", type=float, default=2.0)
    ap.add_argument("--quality", default="standard", choices=["fast", "standard"])
    ap.add_argument("--size-mm", type=float, default=150.0)
    ap.add_argument("--keep-ground", action="store_true")
    ap.add_argument("--strip-exif", action="store_true")
    ap.add_argument("--work-root", default=str(TEST_ROOT / "work"))
    ap.add_argument("--keep-work", action="store_true")
    ap.add_argument("--from-mesh", default="")
    ap.add_argument("--no-gpu-guard", action="store_true")
    ap.add_argument("--script", default=str(HERE / "scan.py"), help="the scan.py to test (a development copy)")
    ap.add_argument("--masks-check", default="", help="CPU-only checks of the object masks on a kept cache")
    args = ap.parse_args()
    if args.masks_check:
        return masks_check(Path(args.script), Path(args.masks_check))

    noexif = "-noexif" if args.strip_exif else ""
    tag = f"{args.quality}-{args.count}x{args.mp:g}MP{noexif}"
    inp = TEST_ROOT / f"input-{args.count}x{args.mp:g}MP{noexif}"
    out = TEST_ROOT / (f"out-{tag}" + ("-ground" if args.keep_ground else ""))
    out.mkdir(parents=True, exist_ok=True)
    if not args.from_mesh:
        n = make_subset(Path(args.dataset), inp, args.count, args.mp, args.strip_exif)
        mb = sum(p.stat().st_size for p in inp.iterdir()) / 1e6
        print(f"[test] {n} photos at ~{args.mp} MP in {inp} ({mb:.1f} MB upload)", flush=True)
    cmd = [str(PY), str(args.script), "--images", str(inp), "--out", str(out), "--quality", args.quality,
           "--work-root", args.work_root]
    if args.size_mm:
        cmd += ["--size-mm", str(args.size_mm)]
    if args.keep_ground:
        cmd.append("--keep-ground")
    if args.keep_work:
        cmd.append("--keep-work")
    if args.from_mesh:
        cmd += ["--from-mesh", args.from_mesh]
    guard = not args.no_gpu_guard and not args.from_mesh
    if guard:
        take_gpu()
    sampler = VramSampler()
    time.sleep(1.5)
    baseline = min(sampler.samples) if sampler.samples else 0
    stages: dict[str, float] = {}
    result = None
    t0 = time.time()
    try:
        env = dict(os.environ, TMP=r"E:\SplitSTL\tmp", TEMP=r"E:\SplitSTL\tmp")
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
        cur, since = None, t0
        for line in proc.stdout:
            line = line.rstrip()
            if line.startswith("PROGRESS"):
                _, f, stage = line.split(" ", 2)
                if stage != cur:
                    if cur:
                        stages[cur] = round(stages.get(cur, 0) + time.time() - since, 1)
                    print(f"[{time.time() - t0:7.1f}s] {f} {stage}", flush=True)
                    cur, since = stage, time.time()
            elif line.startswith("{"):
                result = json.loads(line)
            else:
                print("   ", line, flush=True)
        proc.wait()
        if cur:
            stages[cur] = round(stages.get(cur, 0) + time.time() - since, 1)
    finally:
        sampler.stop()
        if guard:
            release_gpu()
    peak = max(sampler.samples) if sampler.samples else 0
    report = {"tag": tag, "cmd": cmd, "result": result, "stages_wallclock": stages,
              "vram_baseline_mib": baseline, "vram_peak_mib": peak, "vram_peak_delta_mib": peak - baseline,
              "gpu_util_max": max(sampler.util) if sampler.util else None, "seconds": round(time.time() - t0, 1)}
    checks = {}
    if result and result.get("ok"):
        import trimesh

        m = trimesh.load(result["stl"], force="mesh")
        pv = trimesh.load(result["preview"], force="mesh")
        shells = m.split(only_watertight=False)
        vols = sorted((abs(float(s.volume)) for s in shells), reverse=True)
        checks["watertight"] = bool(m.is_watertight and m.is_volume)
        checks["main_shell_ge_95pct"] = bool(vols and vols[0] >= 0.95 * sum(vols))
        checks["faces_le_300k"] = len(m.faces) <= 300_000
        checks["preview_le_60k"] = len(pv.faces) <= 60_000
        if args.size_mm:
            checks["size_matches"] = abs(float(max(m.extents)) - args.size_mm) <= 0.02 * args.size_mm
            checks["not_flat"] = float(min(m.extents)) >= 0.05 * args.size_mm
        checks["on_bed"] = abs(float(m.bounds[0][2])) < 1e-3
        if (result.get("masks") or {}).get("model"):
            checks["masks_used"] = bool(result["masks"].get("used"))
        report["mesh"] = {"faces": len(m.faces), "extents": [round(float(v), 2) for v in m.extents], "shells": len(shells),
                          "volume_cm3": round(abs(float(m.volume)) / 1000, 2)}
    else:
        checks["ok"] = False
    report["checks"] = checks
    (out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if checks and all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
