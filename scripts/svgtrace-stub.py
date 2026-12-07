"""Test stand-in for gpu/svgtrace.py (no GPU, no model): a fake SVG from the image (a frame, a disc and a text
element, sized like the image), with the same PROGRESS / JSON contract. Used by local tests of the AI tracing
(SVG_TRACE_SCRIPT=scripts/svgtrace-stub.py). SVGTRACE_STUB_SVG=<file> replays a real model output instead.
--fail incomplete_svg simulates a drawing the model could not finish."""
import argparse
import json
import os
import shutil
import time

from PIL import Image, ImageOps

ap = argparse.ArgumentParser()
ap.add_argument("--in", dest="inp", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--kind", default="drawing")
ap.add_argument("--max-tokens", type=int, default=30000)
ap.add_argument("--fail", default="")
a = ap.parse_args()
t = time.time()
print("PROGRESS 0.1 loading", flush=True)
w, h = ImageOps.exif_transpose(Image.open(a.inp)).size
print("PROGRESS 0.6 tracing", flush=True)
if a.fail:
    print(json.dumps({"ok": False, "error": a.fail, "detail": "stub"}), flush=True)
    raise SystemExit(1)
if os.environ.get("SVGTRACE_STUB_SVG"):  # replay a real model output (browser checks)
    shutil.copyfile(os.environ["SVGTRACE_STUB_SVG"], a.out)
    print(json.dumps({"ok": True, "out": a.out, "in_size": [w, h], "kind": a.kind, "device": "stub", "model": "replay"}), flush=True)
    raise SystemExit(0)
r = min(w, h) * 0.3
svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}">'
       f'<rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff"/>'
       f'<rect x="{w * 0.05:.1f}" y="{h * 0.05:.1f}" width="{w * 0.9:.1f}" height="{h * 0.9:.1f}" fill="none" stroke="#1d3f72" stroke-width="{min(w, h) * 0.03:.1f}"/>'
       f'<circle cx="{w / 2:.1f}" cy="{h * 0.45:.1f}" r="{r:.1f}" fill="#c0392b"/>'
       f'<text x="{w / 2:.1f}" y="{h * 0.88:.1f}" font-family="sans-serif" font-size="{h * 0.1:.1f}" text-anchor="middle" fill="#000000">STUB</text>'
       '</svg>')
with open(a.out, "w", encoding="utf-8") as f:
    f.write(svg)
print(json.dumps({"ok": True, "out": a.out, "in_size": [w, h], "kind": a.kind, "tokens": 120, "elements": 5,
                  "seconds": round(time.time() - t, 2), "device": "stub", "model": "stub"}), flush=True)
