"""Test stand-in for gpu/upscale.py (no GPU): resizes x2 with Pillow and prints the same JSON contract."""
import argparse
import json
import time

from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument("--in", dest="inp", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--scale", default="4")
ap.add_argument("--max-side", type=int, default=4096)
ap.add_argument("--face-safe", action="store_true")
a = ap.parse_args()
t = time.time()
print("PROGRESS 0.2 loading", flush=True)
im = Image.open(a.inp)
w, h = im.size
f = min(2.0, a.max_side / max(w, h))
out = im.resize((max(1, int(w * f)), max(1, int(h * f))), Image.LANCZOS)
if a.out.lower().endswith((".jpg", ".jpeg")):
    out = out.convert("RGB")
print("PROGRESS 0.8 saving", flush=True)
out.save(a.out)
print(json.dumps({"ok": True, "in_size": [w, h], "out_size": list(out.size), "seconds": round(time.time() - t, 2), "device": "stub"}), flush=True)
