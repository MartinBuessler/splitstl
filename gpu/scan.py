"""3D scan from photos: 20-100 photos of a real object -> one watertight STL, optionally at real scale.

Photogrammetry by AliceVision 3.3.0 (Meshroom 2025.1.0 Windows release, MPL-2.0, unmodified binaries, see
docs/LICENSES.md): the executables of Meshroom's default "photogrammetry" graph are run one by one, headless, on
downscaled photos and depth maps, without texturing. Meanwhile the object is segmented in up to 12 placed photos
(BiRefNet lite through rembg, CPU). Then the clean-up here: the table / ground plane is found (RANSAC, checked against the camera
positions) and cut away, the surface kept is the one inside the object's silhouettes in most photos (clutter and table
edges touching the object go; masks that don't match what the cameras circled are ignored), floating debris dropped,
the object kept, turned upright (ground normal = +Z), scaled, made watertight (ray-parity occupancy like
gpu/image3d.py's solidify, voting only with upward rays so the open bottom left by the cut can't leak), decimated.

Run with the engine's Python (E:\\PortraitChessCNC\\venv311: trimesh, open3d, scipy, scikit-image, pymeshlab, Pillow,
rembg + onnxruntime).

usage: scan.py --images DIR --out DIR [--quality fast|standard] [--size-mm 120 --axis longest|x|y|z] [--keep-ground]
               [--masks auto|off] [--timeout S] [--work-root DIR] [--keep-work] [--from-mesh WORK_DIR]
  --masks off    geometry only (the object = the piece the cameras look at, plus the pieces touching it).
  --size-mm      real size of the object along --axis (after it is turned upright, z = height). Without it the
                 model keeps the reconstruction's arbitrary units ("units": "arbitrary" in the result).
  --keep-ground  keep the support surface as a round plinth under the object instead of cutting it away (objects
                 that are glued to their base, terrain, rocks).
  camera.json    optional, in --images: focal length when the photos lost their EXIF (client-side resizing), either
                 {"make": "Apple", "model": "iPhone 7", "focal_mm": 3.99, "focal35": 28} for all photos or
                 {"<file name>": {...}, ...} per photo.
stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line {"ok": true, ...} or {"ok": false, "error": ..., "detail": ...}
        (exit 1). Error codes: too_few_images, engine_missing, reconstruction_failed, no_object, timeout, internal.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

import numpy as np

MESHROOM_DIR = Path(os.environ.get("SCAN_MESHROOM_DIR", r"E:\SplitSTL\meshroom\Meshroom-2025.1.0"))
AV_ROOT = MESHROOM_DIR / "aliceVision"
AV_BIN = AV_ROOT / "bin"
AV_SHARE = AV_ROOT / "share" / "aliceVision"
WORK_ROOT = Path(os.environ.get("SCAN_WORK_ROOT", r"E:\SplitSTL\tmp"))

MIN_IMAGES = 20        # below this SfM is unreliable for a full turn around an object
MAX_IMAGES = 100       # above, an evenly spaced subset is used (time grows ~quadratically with exhaustive matching)
MIN_SIDE_PX = 640      # smaller photos carry too little texture detail
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".bmp"}

QUALITY = {
    # long edge of the photos fed to AliceVision, describer density, depth-map downscale, meshing points,
    # solid voxel resolution (largest dimension / pitch), final faces, default timeout (s)
    "fast": {"long_edge": 1600, "describer": "medium", "dm_downscale": 4, "max_points": 1_000_000,
             "pitch_div": 220, "faces": 150_000, "timeout": 1200},
    "standard": {"long_edge": 2048, "describer": "medium", "dm_downscale": 2, "max_points": 3_000_000,
                 "pitch_div": 320, "faces": 300_000, "timeout": 1800},
}
PREVIEW_FACES = 60_000
# Speed choices measured on this PC (i5-12400, 20 photos): Meshroom's defaults spend most of the sparse stage in
# AC-RANSAC running all 50 000 iterations on photo pairs that don't overlap (53 s -> 1.8 s at 4096, same pairs kept),
# in kd-tree matching (cascade hashing: 33 s -> 9 s) and in bundle adjustment over 20 000 features per photo
# (preset "medium" = 10 000: SfM 60-137 s -> 14 s, every photo still placed).
RANSAC_ITERS = 4096
# Windows priority class of the AliceVision processes: below normal keeps the API and the desktop responsive.
PRIORITY = {"below_normal": 0x00004000, "normal": 0x00000020}.get(os.environ.get("SCAN_PRIORITY", "below_normal"), 0x00004000)

# Object masks (silhouettes): BiRefNet lite (Zheng et al. 2024, MIT; the ONNX export of rembg's release, md5-checked by
# rembg, the same file as gpu/image3d.py's cut-out; see docs/LICENSES.md) on the CPU, ~7 s a photo at its fixed 1024 x
# 1024 input, so only MASK_MAX_VIEWS photos spread over the turn, computed while AliceVision builds the depth maps.
# ISNet would take 0.9 s a photo but its weights have no stated licence. The photogrammetry itself still sees the whole
# photos (the table and the room help to place the cameras and to turn the object upright); the masks only decide which
# surface is the object, as in a visual hull (Laurentini 1994): a point of the object falls inside its silhouette in
# every photo, clutter and the table around it don't.
MASK_MODEL = os.environ.get("SCAN_MASK_MODEL", "birefnet-general-lite")
MASK_ALLOWED = {"birefnet-general-lite", "birefnet-general", "u2net"}
MASK_MAX_VIEWS = int(os.environ.get("SCAN_MASK_VIEWS", "12"))  # photos segmented, evenly spread over the placed ones
MASK_EDGE = 1024      # long edge of the masks (the models work at 1024 anyway)
MASK_DILATE = 0.012   # tolerance around a silhouette, share of the long edge (calibration and mask-edge errors)
MASK_AGREE = 0.8      # a surface point is the object when it is inside the silhouette in this share of the photos seeing it
MASK_MIN_VIEWS = 8    # fewer usable masks: not used
MASK_MIN_COVER = 0.6  # the kept object must cover this share of the silhouettes (median over the photos)

_last = {"f": 0.0}


class ScanError(Exception):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def debug(msg: str) -> None:
    if os.environ.get("SCAN_DEBUG"):
        print(f"DEBUG {msg}", file=sys.stderr, flush=True)


def progress(f: float, stage: str) -> None:
    if f < _last["f"]:
        return
    _last["f"] = f
    print(f"PROGRESS {f:.3f} {stage}", flush=True)


class Ticker:
    """Advance the progress with the clock inside one pipeline step (AliceVision gives no usable percentage):
    towards 95 % of the step's slice over its expected duration."""

    def __init__(self, lo: float, hi: float, seconds: float, stage: str):
        self.stop = threading.Event()
        t0 = time.time()

        def run():
            while not self.stop.wait(2):
                progress(lo + (hi - lo) * min(0.95, (time.time() - t0) / max(1.0, seconds)), stage)

        progress(lo, stage)
        threading.Thread(target=run, daemon=True).start()

    def done(self):
        self.stop.set()


# --------------------------------------------------------------------------------------------- photos

def _exif_camera(img) -> dict:
    """Make, model and focal lengths from the EXIF, the only metadata AliceVision needs for the intrinsics."""
    out = {}
    try:
        ex = img.getexif()
        if ex.get(0x010F):
            out["make"] = str(ex.get(0x010F)).strip("\x00 ")
        if ex.get(0x0110):
            out["model"] = str(ex.get(0x0110)).strip("\x00 ")
        sub = ex.get_ifd(0x8769)
        if sub.get(0x920A):
            out["focal_mm"] = float(sub.get(0x920A))
        if sub.get(0xA405):
            out["focal35"] = float(sub.get(0xA405))
    except Exception:  # noqa: BLE001 - broken EXIF: AliceVision falls back to its default field of view
        pass
    return out


def _sidecar(images: Path) -> dict:
    f = images / "camera.json"
    if not f.exists():
        return {}
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def prepare_images(src: Path, dst: Path, long_edge: int) -> tuple[int, int, dict]:
    """Upright (EXIF orientation applied), resized, re-encoded JPEGs with a minimal EXIF (make, model, focal) so the
    camera intrinsics survive. Returns (usable, total, info)."""
    from PIL import Image, ImageOps

    files = sorted(p for p in src.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXT)
    total = len(files)
    side = _sidecar(src)
    default_cam = {k: side[k] for k in ("make", "model", "focal_mm", "focal35") if k in side}
    seen: set[str] = set()
    kept: list[tuple[Path, dict]] = []
    skipped = {"unreadable": 0, "too_small": 0, "duplicate": 0}
    for p in files:
        try:
            digest = hashlib.sha1(p.read_bytes()).hexdigest()
            if digest in seen:
                skipped["duplicate"] += 1
                continue
            seen.add(digest)
            with Image.open(p) as im:
                im.load()
                if min(im.size) < MIN_SIDE_PX:
                    skipped["too_small"] += 1
                    continue
                kept.append((p, _exif_camera(im)))
        except Exception:  # noqa: BLE001
            skipped["unreadable"] += 1
    if len(kept) > MAX_IMAGES:
        idx = np.round(np.linspace(0, len(kept) - 1, MAX_IMAGES)).astype(int)
        kept = [kept[i] for i in idx]
    dst.mkdir(parents=True, exist_ok=True)
    with_focal = 0
    for i, (p, cam) in enumerate(kept):
        cam = {**default_cam, **(side.get(p.name) if isinstance(side.get(p.name), dict) else {}), **cam}
        with Image.open(p) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            scale = long_edge / max(im.size)
            if scale < 1:
                im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
            exif = Image.Exif()
            if cam.get("make"):
                exif[0x010F] = str(cam["make"])[:64]
            if cam.get("model"):
                exif[0x0110] = str(cam["model"])[:64]
            sub = exif.get_ifd(0x8769)
            if cam.get("focal_mm"):
                sub[0x920A] = float(cam["focal_mm"])
            if cam.get("focal35"):
                sub[0xA405] = int(round(float(cam["focal35"])))
            if cam.get("focal_mm") or cam.get("focal35"):
                with_focal += 1
            im.save(dst / f"img_{i:03d}.jpg", "JPEG", quality=92, exif=exif.tobytes())
    return len(kept), total, {"skipped": skipped, "with_focal": with_focal}


# --------------------------------------------------------------------------------------------- AliceVision

_JOB: dict = {}


def _assign_to_job(proc: subprocess.Popen) -> None:
    """Windows job object with KILL_ON_JOB_CLOSE: if this script is killed (server timeout, cancel), the running
    AliceVision executable dies with it instead of holding the GPU as an orphan."""
    if os.name != "nt":
        return
    try:
        import ctypes
        from ctypes import wintypes

        if "job" not in _JOB:
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            class Basic(ctypes.Structure):
                _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                            ("SchedulingClass", wintypes.DWORD)]

            class Extended(ctypes.Structure):
                _fields_ = [("BasicLimitInformation", Basic), ("IoInfo", ctypes.c_uint64 * 6),
                            ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                            ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

            k32.CreateJobObjectW.restype = wintypes.HANDLE
            k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
            k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
            job = k32.CreateJobObjectW(None, None)
            info = Extended()
            info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
            _JOB["job"], _JOB["k32"] = job, k32
        _JOB["k32"].AssignProcessToJobObject(_JOB["job"], int(proc._handle))
    except Exception:  # noqa: BLE001 - best effort: the deadline below still applies
        pass


def av_env(work: Path) -> dict:
    env = dict(os.environ)
    env["PATH"] = f"{AV_BIN};{env.get('PATH', '')}"
    env["ALICEVISION_ROOT"] = str(AV_ROOT)
    env["ALICEVISION_SENSOR_DB"] = str(AV_SHARE / "cameraSensors.db")
    ocio = AV_SHARE / "config.ocio"
    if ocio.exists():
        env["ALICEVISION_OCIO"] = str(ocio)
    env["TMP"] = env["TEMP"] = str(work)
    return env


def run_step(name: str, exe: str, args: list, env: dict, log: Path, deadline: float, lo: float, hi: float,
             expected: float, stage: str, timings: dict) -> None:
    cmd = [str(AV_BIN / f"{exe}.exe")] + [str(a) for a in args]
    remaining = deadline - time.time()
    if remaining <= 5:
        raise ScanError("timeout", f"no time left before {name}")
    t0 = time.time()
    ticker = Ticker(lo, hi, expected, stage)
    try:
        with open(log, "a", encoding="utf-8", errors="replace") as fh:
            fh.write(f"\n===== {name}: {' '.join(cmd)}\n")
            fh.flush()
            proc = subprocess.Popen(cmd, stdout=fh, stderr=subprocess.STDOUT, env=env, cwd=str(log.parent),
                                    creationflags=PRIORITY if os.name == "nt" else 0)
            _assign_to_job(proc)
            try:
                rc = proc.wait(timeout=remaining)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(30)
                raise ScanError("timeout", f"{name} still running at the deadline")
    finally:
        ticker.done()
    timings[name] = round(time.time() - t0, 1)
    if rc != 0:
        raise ScanError("reconstruction_failed", f"{name} exited with {rc}: {tail(log)}")
    progress(hi, stage)


def tail(log: Path, n: int = 400) -> str:
    try:
        lines = [ln for ln in log.read_text(encoding="utf-8", errors="replace").splitlines() if ln.strip()]
        errs = [ln for ln in lines if "error" in ln.lower() or "fatal" in ln.lower()]
        return (" | ".join((errs or lines)[-3:]))[-n:]
    except Exception:  # noqa: BLE001
        return ""


def read_cameras(sfm: Path) -> tuple[int, list[tuple[np.ndarray, np.ndarray]]]:
    """(number of views, [(R world->camera, centre)]) of the reconstructed cameras. AliceVision writes Eigen matrices
    in column-major order."""
    data = json.loads(sfm.read_text(encoding="utf-8", errors="ignore"))
    views = data.get("views", [])
    poses = {}
    for p in data.get("poses", []):
        tr = p["pose"]["transform"]
        R = np.array([float(v) for v in tr["rotation"]]).reshape(3, 3, order="F")
        C = np.array([float(v) for v in tr["center"]])
        poses[str(p["poseId"])] = (R, C)
    cams = [poses[str(v.get("poseId"))] for v in views if str(v.get("poseId")) in poses]
    return len(views), cams


def read_views(sfm: Path) -> list[dict]:
    """Placed photos with their pinhole camera: file name, R (world->camera), centre, focal and principal point in
    pixels, radial distortion (k1, k2, k3). AliceVision 3 stores the focal length in mm with the sensor width, and the
    principal point as an offset from the image centre."""
    data = json.loads(sfm.read_text(encoding="utf-8", errors="ignore"))
    intr = {str(i.get("intrinsicId")): i for i in data.get("intrinsics", [])}
    poses = {}
    for p in data.get("poses", []):
        tr = p["pose"]["transform"]
        poses[str(p["poseId"])] = (np.array([float(v) for v in tr["rotation"]]).reshape(3, 3, order="F"),
                                   np.array([float(v) for v in tr["center"]]))
    out = []
    for v in data.get("views", []):
        ii = intr.get(str(v.get("intrinsicId")))
        pose = poses.get(str(v.get("poseId")))
        if ii is None or pose is None:
            continue
        w, h = float(ii["width"]), float(ii["height"])
        if ii.get("focalLength") and float(ii.get("sensorWidth") or 0) > 0:
            # sensorWidth is the sensor's long side, also for portrait photos
            f = float(ii["focalLength"]) / float(ii["sensorWidth"]) * max(w, h)
        elif ii.get("pxFocalLength"):
            pf = ii["pxFocalLength"]
            f = float(pf[0] if isinstance(pf, list) else pf)
        else:
            continue
        pp = [float(x) for x in ii.get("principalPoint", [0, 0])]
        k = [float(x) for x in ii.get("distortionParams", [])] if ii.get("distortionType") == "radialk3" else []
        out.append({"name": Path(v.get("path", "")).name, "R": pose[0], "C": pose[1], "f": f, "cx": w / 2 + pp[0],
                    "cy": h / 2 + pp[1], "w": w, "h": h, "k": k[:3]})
    return out


class Masks:
    """Object silhouettes of up to MASK_MAX_VIEWS placed photos, in a thread (ONNX Runtime releases the GIL) so they
    are ready when the mesh is. Cached as PNG in the work folder (one folder per model), so a --from-mesh run reuses
    them; the photos without a mask simply don't vote."""

    def __init__(self, photos: list[Path], out_dir: Path):
        photos = sorted(photos)
        if len(photos) > MASK_MAX_VIEWS:
            photos = [photos[i] for i in np.round(np.linspace(0, len(photos) - 1, MASK_MAX_VIEWS)).astype(int)]
        self.masks: dict[str, np.ndarray] = {}  # dilated by MASK_DILATE: what the votes use
        self.raw: dict[str, np.ndarray] = {}    # as segmented: what the coverage check uses
        self.rejected = 0
        self.error = ""
        self.seconds = 0.0
        self._t = threading.Thread(target=self._run, args=(photos, out_dir), daemon=True)
        self._t.start()

    def _run(self, photos: list[Path], out_dir: Path) -> None:
        t0 = time.time()
        try:
            if MASK_MODEL not in MASK_ALLOWED:
                raise ValueError(f"mask model {MASK_MODEL} is not on the licence allowlist")
            from PIL import Image
            from scipy import ndimage

            out_dir.mkdir(parents=True, exist_ok=True)
            session = None
            for p in photos:
                f = out_dir / f"{p.stem}.png"
                if f.exists():
                    with Image.open(f) as im:
                        m = np.asarray(im.convert("L")) > 127
                else:
                    if session is None:
                        from rembg import new_session

                        session = new_session(MASK_MODEL)
                    from rembg import remove

                    with Image.open(p) as im:
                        im = im.convert("RGB")
                        s = MASK_EDGE / max(im.size)
                        if s < 1:
                            im = im.resize((round(im.width * s), round(im.height * s)), Image.BILINEAR)
                        mi = remove(im, session=session, only_mask=True)
                    mi.save(f)
                    m = np.asarray(mi) > 127
                cover = float(m.mean())
                if not 0.003 < cover < 0.9:  # nothing found, or the whole picture: this photo doesn't vote
                    self.rejected += 1
                    continue
                r = MASK_DILATE * max(m.shape)
                self.raw[p.name] = m
                self.masks[p.name] = ndimage.distance_transform_edt(~m) <= r
        except Exception as exc:  # noqa: BLE001 - masks are an improvement, never a reason to fail the scan
            self.error = f"{type(exc).__name__}: {str(exc)[:200]}"
        self.seconds = round(time.time() - t0, 1)

    def wait(self, timeout: float) -> bool:
        self._t.join(max(0.0, timeout))
        return not self._t.is_alive()


def silhouette_votes(pts: np.ndarray, views: list[dict], masks: dict[str, np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
    """For points in the mesh's frame: (photos whose silhouette contains the point, photos that see it in frame)."""
    X = pts * np.array([1.0, -1.0, -1.0])  # mesh frame -> SfM frame (see camera_frame)
    inside = np.zeros(len(X), np.int32)
    seen = np.zeros(len(X), np.int32)
    for v in views:
        m = masks.get(v["name"])
        if m is None:
            continue
        ui, vi, ok = _project(X, v, m.shape)
        seen += ok
        inside[ok] += m[vi[ok], ui[ok]]
    return inside, seen


def _project(X: np.ndarray, v: dict, shape: tuple) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Pixel (column, row) of SfM-frame points in a mask of the given shape, and whether they are in front, in frame."""
    xc = (X - v["C"]) @ v["R"].T
    z = xc[:, 2]
    front = z > 1e-9
    zs = np.where(front, z, 1.0)
    # Far outside the field of view anyway: clipped so the distortion polynomial can't overflow.
    x, y = np.clip(xc[:, 0] / zs, -4, 4), np.clip(xc[:, 1] / zs, -4, 4)
    if len(v["k"]) == 3:
        r2 = x * x + y * y
        d = 1 + r2 * (v["k"][0] + r2 * (v["k"][1] + r2 * v["k"][2]))
        x, y = x * d, y * d
    s = shape[1] / v["w"]
    ui = np.floor((v["f"] * x + v["cx"]) * s).astype(np.int64)
    vi = np.floor((v["f"] * y + v["cy"]) * s).astype(np.int64)
    ok = front & (ui >= 0) & (ui < shape[1]) & (vi >= 0) & (vi < shape[0])
    return ui, vi, ok


def mask_faces(mesh, views: list[dict], masks: "Masks", deadline: float, info: dict):
    """Faces of the object according to the silhouettes (mesh in its OBJ frame), or None when the masks can't be used
    (info["skipped"] says why)."""
    if not masks.wait(deadline - time.time() - 120):
        info["skipped"] = "not ready in time"
        return None
    info.update(model=MASK_MODEL, views=len(masks.masks), rejected=masks.rejected, seconds=masks.seconds)
    if masks.error:
        info["skipped"] = masks.error
        return None
    if len(masks.masks) < MASK_MIN_VIEWS:
        info["skipped"] = f"only {len(masks.masks)} usable masks"
        return None
    inside, seen = silhouette_votes(np.asarray(mesh.vertices), views, masks.masks)
    vpass = (seen >= 3) & (inside >= MASK_AGREE * seen)
    debug(f"masks: {len(masks.masks)} views, {vpass.mean():.2f} of the vertices inside the silhouettes")
    return vpass[mesh.faces].sum(1) >= 2


def mask_coverage(pts: np.ndarray, views: list[dict], masks: "Masks") -> float:
    """Median share of each silhouette covered by the projection of the kept object (points in the OBJ frame): low when
    the masks found something else than what the cameras circled (a person behind, a poster, the wrong object)."""
    from scipy import ndimage

    X = pts * np.array([1.0, -1.0, -1.0])
    cov = []
    for v in views:
        m = masks.raw.get(v["name"])
        if m is None:
            continue
        ui, vi, ok = _project(X, v, m.shape)
        hit = np.zeros(m.shape, bool)
        hit[vi[ok], ui[ok]] = True
        hit = ndimage.binary_closing(ndimage.binary_dilation(hit, iterations=2), iterations=3)
        cov.append(float((hit & m).sum()) / max(1, int(m.sum())))
    return float(np.median(cov)) if cov else 0.0


def photogrammetry(img_dir: Path, work: Path, q: dict, n_images: int, deadline: float, timings: dict,
                   use_masks: bool = False) -> tuple[Path, Path, "Masks | None"]:
    env = av_env(work)
    log = work / "aliceVision.log"
    sensor_db = AV_SHARE / "cameraSensors.db"
    d = {k: work / k for k in ("cameraInit", "features", "imageMatching", "matches", "sfm", "dense", "depth",
                               "depthFiltered", "meshing", "meshFiltered")}
    for p in d.values():
        p.mkdir(parents=True, exist_ok=True)
    n = n_images
    pairs = n * (n - 1) / 2
    # Expected seconds per step on the RTX 4070 Ti SUPER / 12 threads (measured on 41 photos, see test_scan.py),
    # used only to pace the progress bar.
    fast = q["dm_downscale"] >= 4
    exp = {
        "CameraInit": 2, "FeatureExtraction": 1.2 * n, "ImageMatching": 3 + 0.1 * n, "FeatureMatching": 0.12 * pairs,
        "StructureFromMotion": 1.5 * n, "PrepareDenseScene": 0.3 * n, "DepthMap": (1.0 if fast else 3.0) * n,
        "DepthMapFilter": (0.3 if fast else 1.0) * n, "Meshing": 40 if fast else 150, "MeshFiltering": 10 if fast else 30,
    }
    total = sum(exp.values())
    pos = [0.03]

    def slice_(name):
        lo = pos[0]
        pos[0] = lo + 0.80 * exp[name] / total
        return lo, pos[0], exp[name]

    # Meshroom's node defaults (AliceVision 3.3.0 meshroom/aliceVision/*.py) are passed where the executables' own
    # defaults differ, so the run matches Meshroom's tested "photogrammetry" graph.
    common = ["--verboseLevel", "info"]
    cam_sfm = d["cameraInit"] / "cameraInit.sfm"
    run_step("CameraInit", "aliceVision_cameraInit",
             ["--imageFolder", img_dir, "--sensorDatabase", sensor_db, "--defaultFieldOfView", 45.0,
              "--groupCameraFallback", "folder", "--allowSingleView", 1, "--output", cam_sfm] + common,
             env, log, deadline, *slice_("CameraInit"), "preparing", timings)
    run_step("FeatureExtraction", "aliceVision_featureExtraction",
             ["--input", cam_sfm, "--describerTypes", "dspsift", "--describerPreset", q["describer"],
              "--describerQuality", "normal", "--contrastFiltering", "GridSort", "--gridFiltering", "True",
              "--forceCpuExtraction", "True", "--output", d["features"]] + common,
             env, log, deadline, *slice_("FeatureExtraction"), "features", timings)
    pairs_txt = d["imageMatching"] / "imageMatches.txt"
    # All pairs, as Meshroom does below 200 photos (its vocabulary tree only kicks in above): no 266 MB tree needed.
    run_step("ImageMatching", "aliceVision_imageMatching",
             ["--input", cam_sfm, "--featuresFolders", d["features"], "--method", "Exhaustive",
              "--output", pairs_txt] + common,
             env, log, deadline, *slice_("ImageMatching"), "matching", timings)
    run_step("FeatureMatching", "aliceVision_featureMatching",
             ["--input", cam_sfm, "--featuresFolders", d["features"], "--imagePairsList", pairs_txt,
              "--describerTypes", "dspsift", "--photometricMatchingMethod", "CASCADE_HASHING_L2",
              "--geometricEstimator", "acransac", "--geometricFilterType", "fundamental_matrix", "--distanceRatio", 0.8,
              "--maxIteration", RANSAC_ITERS,
              "--output", d["matches"]] + common,
             env, log, deadline, *slice_("FeatureMatching"), "matching", timings)
    sfm_abc = d["sfm"] / "sfm.abc"
    cameras = d["sfm"] / "cameras.sfm"
    run_step("StructureFromMotion", "aliceVision_incrementalSfM",
             ["--input", cam_sfm, "--featuresFolders", d["features"], "--matchesFolders", d["matches"],
              "--describerTypes", "dspsift", "--useAutoTransform", "True", "--observationConstraint", "Scale",
              "--lockScenePreviouslyReconstructed", "False", "--useLocalBA", "True", "--filterTrackForks", "False",
              "--localizerEstimatorMaxIterations", RANSAC_ITERS, "--output", sfm_abc,
              "--outputViewsAndPoses", cameras, "--extraInfoFolder", d["sfm"]] + common,
             env, log, deadline, *slice_("StructureFromMotion"), "aligning", timings)
    if not cameras.exists():
        raise ScanError("reconstruction_failed", "no camera could be placed")
    n_views, cams = read_cameras(cameras)
    timings["images_used"] = len(cams)
    if len(cams) < max(10, 0.4 * n_views):
        raise ScanError("reconstruction_failed", f"only {len(cams)} of {n_views} photos could be placed: "
                                                 "more overlap between photos, more texture, less shine")
    masks = None
    if use_masks:
        placed = sorted({v["name"] for v in read_views(cameras)})
        masks = Masks([img_dir / n for n in placed], work / f"masks-{MASK_MODEL}")
    run_step("PrepareDenseScene", "aliceVision_prepareDenseScene",
             ["--input", sfm_abc, "--outputFileType", "exr", "--output", d["dense"]] + common,
             env, log, deadline, *slice_("PrepareDenseScene"), "depth", timings)
    run_step("DepthMap", "aliceVision_depthMapEstimation",
             ["--input", sfm_abc, "--imagesFolder", d["dense"], "--downscale", q["dm_downscale"],
              "--sgmDepthListPerTile", "True", "--output", d["depth"]] + common,
             env, log, deadline, *slice_("DepthMap"), "depth", timings)
    run_step("DepthMapFilter", "aliceVision_depthMapFiltering",
             ["--input", sfm_abc, "--depthMapsFolder", d["depth"], "--output", d["depthFiltered"]] + common,
             env, log, deadline, *slice_("DepthMapFilter"), "depth", timings)
    mesh_obj = d["meshing"] / "mesh.obj"
    run_step("Meshing", "aliceVision_meshing",
             ["--input", sfm_abc, "--depthMapsFolder", d["depthFiltered"], "--maxPoints", q["max_points"],
              "--maxPointsPerVoxel", 1_000_000, "--partitioning", "singleBlock", "--repartition", "multiResolution",
              "--pixSizeMarginFinalCoef", 4.0, "--minAngleThreshold", 1.0, "--outputMesh", mesh_obj, "--output", d["meshing"] / "densePointCloud.abc"] + common,
             env, log, deadline, *slice_("Meshing"), "meshing", timings)
    filtered = d["meshFiltered"] / "mesh.obj"
    run_step("MeshFiltering", "aliceVision_meshFiltering",
             ["--inputMesh", mesh_obj, "--keepLargestMeshOnly", "False", "--smoothingIterations", 5,
              "--outputMesh", filtered] + common,
             env, log, deadline, *slice_("MeshFiltering"), "meshing", timings)
    if not filtered.exists() or filtered.stat().st_size < 1000:
        raise ScanError("reconstruction_failed", "empty mesh")
    return filtered, cameras, masks


# --------------------------------------------------------------------------------------------- geometry

def load_mesh(path: Path):
    """Open3D reads the large OBJ fast; duplicates merged so connected components mean something."""
    import open3d as o3d
    import trimesh

    m = o3d.io.read_triangle_mesh(str(path))
    m.remove_duplicated_vertices()
    m.remove_degenerate_triangles()
    m.remove_unreferenced_vertices()
    v = np.asarray(m.vertices, dtype=np.float64)
    f = np.asarray(m.triangles, dtype=np.int64)
    if len(f) == 0:
        raise ScanError("reconstruction_failed", "empty mesh")
    return trimesh.Trimesh(v, f, process=False)


def camera_frame(cams, mesh_pts: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """Up direction (mean image-up of the cameras: people hold the camera upright), the point all cameras look at,
    the camera centres and their typical distance to that point, all in the mesh's frame.
    AliceVision 3.3 writes the mesh OBJ with Y and Z negated relative to the SfM frame of cameras.sfm (Mesh::save in
    src/aliceVision/mesh/Mesh.cpp: OpenGL-style axes), so the cameras are moved into the mesh's frame."""
    flip = np.diag([1.0, -1.0, -1.0])
    Rs = np.array([R for R, _ in cams]) @ flip  # x_cam = R (X - C) = (R F)(F X - F C)
    Cs = np.array([C for _, C in cams]) @ flip
    to = mesh_pts[None, :, :] - Cs[:, None, :]
    to /= np.linalg.norm(to, axis=2, keepdims=True) + 1e-12
    debug(f"share of mesh points in front of the cameras: {np.mean(np.einsum('cj,cpj->cp', Rs[:, 2, :], to) > 0.5):.2f}")
    axes = Rs[:, 2, :]
    A = np.zeros((3, 3))
    b = np.zeros(3)
    for C, dvec in zip(Cs, axes):
        P = np.eye(3) - np.outer(dvec, dvec)
        A += P
        b += P @ C
    look = np.linalg.lstsq(A, b, rcond=None)[0]
    dist = float(np.median(np.linalg.norm(Cs - look, axis=1)))
    up = estimate_up(Rs, Cs, look)
    return up, look, Cs, dist


def estimate_up(Rs: np.ndarray, Cs: np.ndarray, look: np.ndarray) -> np.ndarray:
    """World up from the camera axes. A photo is taken in landscape or portrait, either way up, and phones that lost
    their EXIF orientation (or rotated PNGs) don't say which: the true up matches one of +-X / +-Y of every camera.
    So the direction that best matches one of those four axes for all cameras wins (a few restarts, then assign /
    average), signed so that the cameras are above the aimed point (people shoot level or from above)."""
    cand = np.concatenate([Rs[:, 0, :], -Rs[:, 0, :], Rs[:, 1, :], -Rs[:, 1, :]], 0).reshape(4, len(Rs), 3)
    starts = [-Rs[:, 1, :].mean(0), -Rs[:, 0, :].mean(0), Rs[:, 0, :].mean(0)]
    if len(Cs) >= 3:
        w, V = np.linalg.eigh(np.cov((Cs - Cs.mean(0)).T))
        starts.append(V[:, 0])  # normal of the camera ring
    best = None
    for u in starts:
        if np.linalg.norm(u) < 1e-9:
            continue
        u = u / np.linalg.norm(u)
        for _ in range(20):
            dots = np.einsum("kcj,j->kc", cand, u)
            pick = cand[np.argmax(dots, 0), np.arange(len(Rs))]
            new = pick.mean(0)
            new /= np.linalg.norm(new) + 1e-12
            if np.allclose(new, u, atol=1e-6):
                break
            u = new
        score = float(np.mean(np.max(np.einsum("kcj,j->kc", cand, u), 0)))
        if best is None or score > best[0]:
            best = (score, u)
    u = best[1]
    above = float(np.mean((Cs - look) @ u > 0))
    if 0.35 < above < 0.65:  # shot level all around: trust the photos' own "up" (most are held upright)
        if float(np.mean(-Rs[:, 1, :] @ u > 0.5)) < float(np.mean(Rs[:, 1, :] @ u > 0.5)):
            u = -u
    elif above < 0.5:
        u = -u
    debug(f"up {np.round(u, 3).tolist()} agreement {best[0]:.3f} (1 = every camera exactly level or portrait)")
    return u


def find_ground(mesh, up: np.ndarray, look: np.ndarray, Cs: np.ndarray, dist: float):
    """The support plane: among the biggest RANSAC planes, those facing the camera-up direction (+-40 deg), with the
    cameras above them and the looked-at point above or on them; the closest one under the object wins.
    Returns (unit normal pointing up, offset d with n.x + d = 0, inlier threshold) or None."""
    import open3d as o3d

    pts = np.asarray(mesh.sample(min(400_000, max(50_000, len(mesh.faces)))), dtype=np.float64)
    thr = 0.006 * dist
    pcd = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(pts))
    cands = []
    rest = pcd
    for _ in range(5):
        if len(rest.points) < 2000:
            break
        model, inl = rest.segment_plane(distance_threshold=thr, ransac_n=3, num_iterations=2000)
        n = np.array(model[:3], dtype=np.float64)
        dd = float(model[3])
        norm = np.linalg.norm(n)
        n, dd = n / norm, dd / norm
        if n @ up < 0:
            n, dd = -n, -dd
        cands.append((n, dd, len(inl)))
        rest = rest.select_by_index(inl, invert=True)
    best = None
    biggest = max((c[2] for c in cands), default=0)
    debug(f"ground candidates (up={np.round(up, 3).tolist()}, dist={dist:.3f}, thr={thr:.4f}): " + "; ".join(
        f"n.up={n @ up:.2f} cams_above={np.mean(Cs @ n + dd > 0):.2f} look_h={(look @ n + dd) / dist:.3f}D count={c}"
        for n, dd, c in cands))
    for n, dd, count in cands:
        if n @ up < np.cos(np.radians(40)):
            continue
        cam_h = Cs @ n + dd
        look_h = float(look @ n + dd)
        if np.mean(cam_h > 0) < 0.8 or look_h < -3 * thr or look_h > 0.6 * dist:  # a floor far below: not the support
            continue
        if count < 0.15 * biggest or count < 3000:
            continue
        if best is None or look_h < best[3]:
            best = (n, dd, count, look_h)
    if best is None:
        return None
    n, dd = best[0], best[1]
    # Table noise from the points near the plane: the cut goes just above it, not a fixed fraction of the scene.
    h = pts @ n + dd
    near = np.abs(h) < thr
    sigma = float(np.std(h[near])) if near.sum() > 100 else thr / 2
    cut = float(np.clip(4 * sigma, 0.002 * dist, 2.5 * thr))
    return n, dd, cut


def rotation_to_z(n: np.ndarray) -> np.ndarray:
    z = np.array([0.0, 0.0, 1.0])
    v = np.cross(n, z)
    s = np.linalg.norm(v)
    c = float(n @ z)
    if s < 1e-9:
        return np.eye(3) if c > 0 else np.diag([1.0, -1.0, -1.0])
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx * ((1 - c) / s**2)


def keep_object(mesh, look_xy: np.ndarray, size_hint: float, z_min: float | None):
    """Main object = the big connected piece nearest the point the cameras look at, plus the fragments touching
    it (thin parts the meshing split off). Faces below z_min (the cut ground) are removed first."""
    import trimesh

    if z_min is not None:
        keep = mesh.vertices[mesh.faces][:, :, 2].min(1) > z_min
        mesh = trimesh.Trimesh(mesh.vertices, mesh.faces[keep], process=False)
        mesh.remove_unreferenced_vertices()
    if len(mesh.faces) == 0:
        raise ScanError("no_object", "nothing left above the ground")
    labels = trimesh.graph.connected_component_labels(mesh.face_adjacency, node_count=len(mesh.faces))
    areas = np.bincount(labels, weights=mesh.area_faces)
    order = np.argsort(-areas)
    comps = []
    for lab in order[:200]:
        if areas[lab] < 0.02 * areas[order[0]]:
            break
        fidx = np.flatnonzero(labels == lab)
        vv = mesh.vertices[np.unique(mesh.faces[fidx])]
        lo, hi = vv.min(0), vv.max(0)
        gap = np.maximum(0, np.maximum(lo[:2] - look_xy, look_xy - hi[:2]))
        comps.append({"lab": lab, "area": areas[lab], "lo": lo, "hi": hi, "d": float(np.linalg.norm(gap))})
    if not comps:
        raise ScanError("no_object", "no surface found")
    # Nearest the aim point among the pieces of at least 15 % of the biggest one's area.
    big = [c for c in comps if c["area"] >= 0.15 * comps[0]["area"]]
    main = min(big, key=lambda c: (round(c["d"] / (0.05 * size_hint)), -c["area"]))
    tol = 0.03 * float(np.max(main["hi"] - main["lo"]))
    chosen = [main["lab"]]
    for c in comps:
        if c is main:
            continue
        gap = np.maximum(0, np.maximum(c["lo"] - main["hi"], main["lo"] - c["hi"]))
        if np.linalg.norm(gap) <= tol:
            chosen.append(c["lab"])
    mask = np.isin(labels, chosen)
    out = trimesh.Trimesh(mesh.vertices, mesh.faces[mask], process=False)
    out.remove_unreferenced_vertices()
    return out


def _directions(n: int, upward: bool) -> np.ndarray:
    """n directions spread over the sphere, or over the upper cap (z >= 0.25) when only upward rays may vote."""
    i = np.arange(n) + 0.5
    if upward:
        z = 1 - i / n * 0.75
    else:
        z = 1 - 2 * i / n
    r = np.sqrt(np.maximum(0, 1 - z * z))
    theta = np.pi * (1 + 5 ** 0.5) * i + 0.37
    return np.c_[np.cos(theta) * r, np.sin(theta) * r, z].astype(np.float32)


def solidify(mesh, pitch_div: int, target_faces: int, upward: bool, z_floor: float | None):
    """Watertight solid, same method as gpu/image3d.py solidify(): ray-parity occupancy with a majority vote (holes
    and open sheets can't flip whole regions), clean-up of voting crumbs, smoothed signed distance field, marching
    cubes, topology-preserving decimation. With upward=True only rays of the upper cap vote: the ground cut leaves the
    object open at the bottom, and an upward ray from inside still crosses the shell exactly once. Voxels below
    z_floor are cleared (flat bottom)."""
    import open3d as o3d
    import trimesh
    from scipy import ndimage
    from skimage import measure

    pitch = float(max(mesh.extents)) / pitch_div
    pad = 3
    lo = mesh.bounds[0] - pad * pitch
    if z_floor is not None:
        lo[2] = z_floor - pad * pitch
    hi = mesh.bounds[1] + pad * pitch
    dims = np.ceil((hi - lo) / pitch).astype(int) + 1
    axes = [lo[i] + pitch * np.arange(dims[i]) for i in range(3)]
    scene = o3d.t.geometry.RaycastingScene()
    legacy = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(np.asarray(mesh.vertices)),
                                       o3d.utility.Vector3iVector(np.asarray(mesh.faces)))
    scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(legacy))
    n_dirs = 9
    dirs = _directions(n_dirs, upward)
    votes = np.zeros(dims, np.uint8)
    # Slab by slab along x to bound the memory (rays = points x directions).
    gy, gz = np.meshgrid(axes[1], axes[2], indexing="ij")
    per = max(1, 2_000_000 // (dims[1] * dims[2]))
    for x0 in range(0, dims[0], per):
        xs = axes[0][x0:x0 + per]
        pts = np.stack(np.broadcast_arrays(xs[:, None, None], gy[None], gz[None]), -1).reshape(-1, 3).astype(np.float32)
        rays = np.concatenate([np.tile(pts, (n_dirs, 1)), np.repeat(dirs, len(pts), axis=0)], 1)
        odd = scene.count_intersections(o3d.core.Tensor(rays)).numpy().reshape(n_dirs, len(pts)) & 1
        votes[x0:x0 + len(xs)] = odd.sum(0).reshape(len(xs), dims[1], dims[2])
    occ = votes * 2 > n_dirs
    # Surface voxels, to tell a closed object from an open surface (only one side photographed, a relief on a wall,
    # a trunk). Inside a closed surface nearly every ray agrees (a few holes cost a vote or two); behind an open one
    # the votes split. When little volume is enclosed with near-unanimous votes, the surface is thickened into a shell.
    n_pts = int(min(6_000_000, max(200_000, mesh.area / (0.5 * pitch) ** 2)))
    sp = np.asarray(mesh.sample(n_pts))
    ijk = np.clip(np.rint((sp - lo) / pitch).astype(int), 0, dims - 1)
    surf = np.zeros(dims, bool)
    surf[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = True
    away = ~ndimage.binary_dilation(surf, iterations=2)
    interior = int((occ & away).sum())
    sure = int(((votes >= n_dirs - 1) & away).sum())
    open_surface = bool(interior < 0.25 * surf.sum() or sure < 0.6 * interior)
    debug(f"solidify dims={dims.tolist()} surf={int(surf.sum())} interior={interior} sure={sure} open={open_surface}")
    if open_surface:
        half = max(1.5, 0.015 * pitch_div)  # shell ~3 % of the largest dimension
        occ = ndimage.distance_transform_edt(~surf) <= half
    if z_floor is not None:
        occ[:, :, axes[2] < z_floor] = False
    occ = ndimage.binary_opening(occ, iterations=1)  # thin skirts of ground noise, voting specks
    occ = ndimage.binary_fill_holes(occ)
    labels, n = ndimage.label(occ)
    if n == 0:
        raise ScanError("no_object", "empty occupancy")
    sizes = ndimage.sum(occ, labels, range(1, n + 1))
    occ = np.isin(labels, 1 + np.flatnonzero(sizes >= 0.01 * sizes.max()))
    occ = np.pad(occ, 2)
    lo = lo - 2 * pitch
    sdf = ndimage.distance_transform_edt(~occ).astype(np.float32) - ndimage.distance_transform_edt(occ).astype(np.float32)
    sdf = ndimage.gaussian_filter(sdf, 0.8)
    verts, faces, _, _ = measure.marching_cubes(sdf, 0.0, spacing=(pitch,) * 3)
    solid = trimesh.Trimesh(verts + lo, faces, process=False)
    trimesh.smoothing.filter_taubin(solid, iterations=10)
    solid = decimate(solid, target_faces)
    shells = solid.split(only_watertight=False)
    if len(shells) > 1:
        vols = [abs(float(s.volume)) for s in shells]
        solid = trimesh.util.concatenate([s for s, v in zip(shells, vols) if v >= 0.01 * max(vols)])
    if not solid.is_watertight:
        trimesh.repair.fill_holes(solid)
    if not solid.is_watertight:
        raise ScanError("internal", "solid not watertight")
    solid.fix_normals()
    return solid, open_surface


def decimate(mesh, target: int):
    import pymeshlab
    import trimesh

    if len(mesh.faces) <= target:
        return mesh
    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(mesh.vertices, mesh.faces))
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=int(target), preservetopology=True, preservenormal=True,
                                                qualitythr=0.3)
    cur = ms.current_mesh()
    return trimesh.Trimesh(cur.vertex_matrix(), cur.face_matrix(), process=False)


def postprocess(mesh_path: Path, cameras: Path, q: dict, keep_ground: bool, size_mm: float | None, axis: str,
                timings: dict, masks: "Masks | None" = None, deadline: float = float("inf")) -> tuple:
    import trimesh

    t0 = time.time()
    mesh = load_mesh(mesh_path)
    _, cams = read_cameras(cameras)
    sample = mesh.vertices[np.random.default_rng(0).choice(len(mesh.vertices), min(2000, len(mesh.vertices)), replace=False)]
    up, look, Cs, dist = camera_frame(cams, sample)
    notes = []
    mask_info: dict = {}
    fpass = None
    views = []
    if masks is not None:
        progress(0.85, "cleaning")
        views = read_views(cameras)
        fpass = mask_faces(mesh, views, masks, deadline, mask_info)
    progress(0.86, "cleaning")
    ground = find_ground(mesh, up, look, Cs, dist)
    if ground is not None:
        n, dd, cut = ground
        R = rotation_to_z(n)
    else:
        notes.append("no ground plane found: upright from the camera orientation")
        R = rotation_to_z(up)
        cut = 0.004 * dist
    T = np.eye(4)
    T[:3, :3] = R
    mesh.apply_transform(T)
    look = R @ look
    Cs = Cs @ R.T
    if ground is not None:
        z0 = -dd  # plane n.x + d = 0 -> z = -d after the rotation
        mesh.apply_translation([0, 0, -z0])
        look[2] -= z0
        Cs[:, 2] -= z0
        T[2, 3] -= z0
    # Crop to a generous sphere around the aim point first: background (walls, furniture) out.
    near = np.linalg.norm(mesh.vertices - look, axis=1) < 0.9 * dist
    fkeep = near[mesh.faces].all(1)
    mesh = trimesh.Trimesh(mesh.vertices, mesh.faces[fkeep], process=False)
    mesh.remove_unreferenced_vertices()
    if fpass is not None:
        fpass = fpass[fkeep]

    def pick(z_min):
        """The object: the piece the cameras look at, among the faces inside the silhouettes when the masks agree with
        what was photographed, else among all faces."""
        full = keep_object(mesh, look[:2], dist, z_min)
        if fpass is None:
            return full
        try:
            obj = keep_object(trimesh.Trimesh(mesh.vertices, mesh.faces[fpass], process=False), look[:2], dist, z_min)
        except ScanError as exc:
            mask_info["skipped"] = f"nothing inside the silhouettes ({exc.detail})"
            return full
        back = trimesh.transform_points(np.asarray(obj.sample(100_000)), np.linalg.inv(T))
        cov = mask_coverage(back, views, masks)
        mask_info.update(coverage=round(cov, 2), area_share=round(float(obj.area / max(full.area, 1e-12)), 2))
        debug(f"masks: coverage {cov:.2f}, object area {obj.area / max(full.area, 1e-12):.2f} of the unmasked one")
        if cov < MASK_MIN_COVER:
            mask_info["skipped"] = f"the silhouettes show something else (coverage {cov:.2f})"
            return full
        mask_info["used"] = True
        return obj

    if ground is not None and not keep_ground:
        # The surface just above the table goes with the table; the solid is rebuilt down to the plane (z = 0) from
        # the upward rays, so the object keeps its full height.
        obj = pick(cut)
        upward, z_floor = True, 0.0
    elif ground is not None:
        above = pick(cut)
        c = (above.bounds[0][:2] + above.bounds[1][:2]) / 2
        radius = 0.6 * float(np.linalg.norm(above.bounds[1][:2] - above.bounds[0][:2]))
        base_t = max(0.04 * float(above.extents[2]), 2 * cut)
        inside = np.linalg.norm(mesh.vertices[:, :2] - c, axis=1) < radius
        ring = inside[mesh.faces].all(1) & (mesh.vertices[mesh.faces][:, :, 2].min(1) <= cut)
        ground_part = trimesh.Trimesh(mesh.vertices, mesh.faces[ring], process=False)
        obj = trimesh.util.concatenate([above, ground_part])
        upward, z_floor = True, -base_t
    else:
        obj = pick(None)
        upward, z_floor = False, None
    if mask_info.get("skipped"):
        notes.append(f"masks not used: {mask_info['skipped']}")
    timings["clean"] = round(time.time() - t0, 1)
    # Longest horizontal direction along X (principal axes of the footprint), centred, standing on z = 0.
    xy = obj.vertices[:, :2] - obj.vertices[:, :2].mean(0)
    w, V = np.linalg.eigh(np.cov(xy.T))
    a = V[:, np.argmax(w)]
    ang = -np.arctan2(a[1], a[0])
    Rz = trimesh.transformations.rotation_matrix(ang, [0, 0, 1])
    obj.apply_transform(Rz)
    shift = np.array([-(obj.bounds[0][0] + obj.bounds[1][0]) / 2, -(obj.bounds[0][1] + obj.bounds[1][1]) / 2, 0.0])
    obj.apply_translation(shift)
    scale = 1.0
    if size_mm:
        ext = obj.extents.copy()
        if z_floor is not None:
            ext[2] = obj.bounds[1][2] - z_floor
        ref = float(max(ext)) if axis == "longest" else float(ext["xyz".index(axis)])
        scale = size_mm / max(ref, 1e-9)
        obj.apply_scale(scale)
        if z_floor is not None:
            z_floor *= scale
    progress(0.9, "solidifying")
    t1 = time.time()
    solid, open_surface = solidify(obj, q["pitch_div"], q["faces"], upward, z_floor)
    if open_surface:
        notes.append("open surface (not photographed all around): made into a shell")
    solid.apply_translation([0, 0, -solid.bounds[0][2]])
    if size_mm:
        # The voxel smoothing (or the shell of an open surface) moves the outline a little: exact size again.
        ext = solid.extents
        got = float(max(ext)) if axis == "longest" else float(ext["xyz".index(axis)])
        solid.apply_scale(size_mm / max(got, 1e-9))
        scale *= size_mm / max(got, 1e-9)
    timings["solidify"] = round(time.time() - t1, 1)
    return solid, scale, notes, mask_info


def main() -> int:
    ap = argparse.ArgumentParser(description="3D scan from photos (AliceVision photogrammetry) -> watertight STL")
    ap.add_argument("--images", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--quality", default="standard", choices=list(QUALITY))
    ap.add_argument("--size-mm", type=float, default=0.0)
    ap.add_argument("--axis", default="longest", choices=["longest", "x", "y", "z"])
    ap.add_argument("--keep-ground", action="store_true")
    ap.add_argument("--timeout", type=float, default=0.0, help="overall limit in seconds (default per quality)")
    ap.add_argument("--work-root", default=str(WORK_ROOT))
    ap.add_argument("--keep-work", action="store_true", help="keep the AliceVision cache (debugging)")
    ap.add_argument("--from-mesh", default="", help="skip the photogrammetry: post-process WORK_DIR from a previous --keep-work run")
    ap.add_argument("--masks", default="auto", choices=["auto", "off"],
                    help="auto: object silhouettes decide which surface is the object (off: geometry only)")
    args = ap.parse_args()
    q = QUALITY[args.quality]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    deadline = t0 + (args.timeout or q["timeout"])
    timings: dict = {}
    work = Path(args.from_mesh) if args.from_mesh else Path(args.work_root) / f"scan-{uuid.uuid4().hex[:12]}"
    used = total = 0
    try:
        if not args.from_mesh and not (AV_BIN / "aliceVision_meshing.exe").exists():
            raise ScanError("engine_missing", f"AliceVision not found in {AV_BIN}")
        progress(0.01, "preparing")
        if args.from_mesh:
            mesh_path = work / "meshFiltered" / "mesh.obj"
            cameras = work / "sfm" / "cameras.sfm"
            n_views, cams = read_cameras(cameras)
            used, total = len(cams), n_views
            masks = None
            if args.masks == "auto":
                placed = sorted({v["name"] for v in read_views(cameras)})
                masks = Masks([work / "images" / n for n in placed], work / f"masks-{MASK_MODEL}")
        else:
            work.mkdir(parents=True, exist_ok=True)
            img_dir = work / "images"
            n_ok, total, info = prepare_images(Path(args.images), img_dir, q["long_edge"])
            timings["prepare"] = round(time.time() - t0, 1)
            if n_ok < MIN_IMAGES:
                sk = info["skipped"]
                raise ScanError("too_few_images", f"{n_ok} usable photos of {total} (need {MIN_IMAGES}; "
                                                  f"{sk['too_small']} too small, {sk['duplicate']} duplicates, "
                                                  f"{sk['unreadable']} unreadable)")
            progress(0.03, "preparing")
            mesh_path, cameras, masks = photogrammetry(img_dir, work, q, n_ok, deadline, timings, args.masks == "auto")
            used = int(timings.pop("images_used", 0))
        progress(0.84, "cleaning")
        if time.time() > deadline:
            raise ScanError("timeout", "after the reconstruction")
        solid, scale, notes, mask_info = postprocess(mesh_path, cameras, q, args.keep_ground, args.size_mm or None,
                                                     args.axis, timings, masks, deadline)
        progress(0.97, "exporting")
        stl = out / "scan.stl"
        solid.export(stl)
        preview = decimate(solid, PREVIEW_FACES)
        preview.export(out / "preview.stl")
        if not args.size_mm:
            notes.append("arbitrary units: give --size-mm for real scale")
        print(json.dumps({
            "ok": True,
            "stl": str(stl),
            "preview": str(out / "preview.stl"),
            "watertight": bool(solid.is_watertight),
            "faces": int(len(solid.faces)),
            "size_mm": [round(float(v), 1) for v in solid.extents] if args.size_mm else None,
            "size": [round(float(v), 4) for v in solid.extents],
            "units": "mm" if args.size_mm else "arbitrary",
            "volume_cm3": round(float(abs(solid.volume)) / 1000, 1) if args.size_mm else None,
            "images_used": used,
            "images_total": total,
            "quality": args.quality,
            "masks": mask_info or None,
            "note": "; ".join(notes),
            "timings": timings,
            "seconds": round(time.time() - t0, 1),
        }), flush=True)
        return 0
    except ScanError as exc:
        print(json.dumps({"ok": False, "error": exc.code, "detail": exc.detail[:600], "images_used": used,
                          "images_total": total, "timings": timings, "seconds": round(time.time() - t0, 1)}), flush=True)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": "internal", "detail": f"{type(exc).__name__}: {str(exc)[:500]}",
                          "timings": timings, "seconds": round(time.time() - t0, 1)}), flush=True)
        return 1
    finally:
        if not args.keep_work and not args.from_mesh:
            try:
                log = work / "aliceVision.log"
                if log.exists():
                    shutil.copyfile(log, out / "scan.log")
            except Exception:  # noqa: BLE001
                pass
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
