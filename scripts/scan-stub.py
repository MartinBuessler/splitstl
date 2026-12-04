"""Test stand-in for gpu/scan.py (no GPU, no AliceVision): same arguments, same PROGRESS lines and final JSON.
It counts the photos, reads camera.json, then publishes the committed example scan (public/showcase/
scan-buddha-preview.stl.gz, photos: Buddha dataset by AliceVision, CC BY 4.0) as scan.stl and preview.stl, scaled to
--size-mm along --axis. SCAN_STUB_FAIL=<code> makes it fail with that error code (error paths of the page).
Standard library only, so any Python runs it."""
import argparse
import gzip
import json
import os
import struct
import sys
import time
from pathlib import Path

SAMPLE = Path(__file__).resolve().parent.parent / "public" / "showcase" / "scan-buddha-preview.stl.gz"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".bmp"}

ap = argparse.ArgumentParser()
ap.add_argument("--images", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--quality", default="standard", choices=["fast", "standard"])
ap.add_argument("--size-mm", type=float, default=0.0)
ap.add_argument("--axis", default="longest", choices=["longest", "x", "y", "z"])
ap.add_argument("--keep-ground", action="store_true")
ap.add_argument("--timeout", type=float, default=0.0)
ap.add_argument("--work-root", default="")
a = ap.parse_args()
t0 = time.time()
out = Path(a.out)
out.mkdir(parents=True, exist_ok=True)


def progress(f, stage):
    print(f"PROGRESS {f:.3f} {stage}", flush=True)
    time.sleep(float(os.environ.get("SCAN_STUB_DELAY", "0.25")))


def fail(code, detail, used=0, total=0):
    print(json.dumps({"ok": False, "error": code, "detail": detail, "images_used": used, "images_total": total, "seconds": round(time.time() - t0, 1)}), flush=True)
    sys.exit(1)


photos = sorted(p for p in Path(a.images).iterdir() if p.suffix.lower() in IMAGE_EXT)
total = len(photos)
cams = {}
try:
    cams = json.loads((Path(a.images) / "camera.json").read_text(encoding="utf-8"))
except Exception:  # noqa: BLE001
    pass
progress(0.01, "preparing")
if total < 20:
    fail("too_few_images", f"{total} usable photos of {total} (need 20)", 0, total)
code = os.environ.get("SCAN_STUB_FAIL", "")
for f, stage in ((0.03, "preparing"), (0.2, "features"), (0.35, "matching"), (0.45, "aligning"), (0.6, "depth"), (0.75, "meshing"), (0.86, "cleaning"), (0.9, "solidifying")):
    progress(f, stage)
    if code and stage == "meshing":
        fail(code, "stub failure", total, total)

data = gzip.decompress(SAMPLE.read_bytes())
n = struct.unpack_from("<I", data, 80)[0]
tris = list(struct.iter_unpack("<12f2x", data[84:84 + 50 * n]))
lo = [min(t[3 + 3 * v + k] for t in tris for v in range(3)) for k in range(3)]
hi = [max(t[3 + 3 * v + k] for t in tris for v in range(3)) for k in range(3)]
ext = [hi[k] - lo[k] for k in range(3)]
k = 1.0
if a.size_mm:
    along = {"x": ext[0], "y": ext[1], "z": ext[2]}.get(a.axis, max(ext))
    k = a.size_mm / along
buf = bytearray(data[:84])
for t in tris:
    buf += struct.pack("<12f2x", t[0], t[1], t[2], *[(t[3 + i] - lo[i % 3]) * k for i in range(9)])
progress(0.97, "exporting")
(out / "scan.stl").write_bytes(buf)
(out / "preview.stl").write_bytes(buf)
size = [round(e * k, 1) for e in ext]
print(json.dumps({
    "ok": True,
    "stl": str(out / "scan.stl"),
    "preview": str(out / "preview.stl"),
    "watertight": True,
    "faces": n,
    "size_mm": size if a.size_mm else None,
    "size": size,
    "units": "mm" if a.size_mm else "arbitrary",
    "volume_cm3": round(828.5 * (k * max(ext) / 150) ** 3, 1) if a.size_mm else None,
    "images_used": max(0, total - 1),
    "images_total": total,
    "quality": a.quality,
    "note": "stub" + (", keep ground" if a.keep_ground else ""),
    "exif_photos": len(cams) if isinstance(cams, dict) else 0,
    "timings": {},
    "seconds": round(time.time() - t0, 1),
}), flush=True)
