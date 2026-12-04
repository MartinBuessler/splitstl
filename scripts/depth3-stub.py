"""Test stand-in for gpu/depth3.py (no GPU, no model): a fake depth from the photo's brightness, blurred, written as
the same 16-bit greyscale PNG with the same PROGRESS / JSON contract. Used by the local e2e test of the HD relief."""
import argparse
import json
import struct
import time
import zlib

import numpy as np
from PIL import Image, ImageFilter, ImageOps

ap = argparse.ArgumentParser()
ap.add_argument("--in", dest="inp", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--res", type=int, default=1008)
a = ap.parse_args()
t = time.time()
print("PROGRESS 0.1 loading", flush=True)
im = ImageOps.exif_transpose(Image.open(a.inp)).convert("L")
w, h = im.size
s = a.res / max(w, h)
nw, nh = max(14, round(w * s / 14) * 14), max(14, round(h * s / 14) * 14)
print("PROGRESS 0.6 estimating", flush=True)
g = np.asarray(im.resize((nw, nh), Image.BICUBIC).filter(ImageFilter.GaussianBlur(3)), dtype=np.float64)
lo, hi = np.percentile(g, [2, 98])
v = np.round(np.clip((g - lo) / max(1e-9, hi - lo), 0, 1) * 65535).astype(">u2")
rows = np.concatenate([np.zeros((nh, 1), np.uint8), v.view(np.uint8).reshape(nh, nw * 2)], axis=1)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


print("PROGRESS 0.9 exporting", flush=True)
with open(a.out, "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", nw, nh, 16, 0, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows.tobytes(), 6)) + chunk(b"IEND", b""))
print(json.dumps({"ok": True, "in_size": [w, h], "out_size": [nw, nh], "seconds": round(time.time() - t, 2), "device": "stub", "model": "stub"}), flush=True)
