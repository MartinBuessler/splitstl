"""Stand-in for gpu/image3d.py in tests: no GPU, returns the stored dragon figure after a short fake run.
usage: image3d-stub.py IMAGE OUT_DIR [--quality ..] [--size ..] [--colors N] [--prompt-file F]   (same contract as gpu/image3d.py)
Text mode writes a picture to IMAGE first; --colors paints the dragon in height bands (painted 3MF + coloured GLB preview).
"""
import argparse
import gzip
import json
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ap = argparse.ArgumentParser()
ap.add_argument("image")
ap.add_argument("out_dir")
ap.add_argument("--quality", default="standard")
ap.add_argument("--size", type=float, default=120)
ap.add_argument("--seed", default="random")
ap.add_argument("--colors", type=int, default=0)
ap.add_argument("--prompt-file", default="")
args = ap.parse_args()
out = Path(args.out_dir)
out.mkdir(parents=True, exist_ok=True)
if args.prompt_file:
    print("PROGRESS 0.050 drawing", flush=True)
    shutil.copyfile(ROOT / "public" / "showcase" / "dragon.webp", args.image)
src = ROOT / "public" / "showcase" / "dragon-preview.stl.gz"
for f, stage in [(0.1, "generating"), (0.5, "generating"), (0.85, "solidifying"), (0.97, "exporting")]:
    print(f"PROGRESS {f:.3f} {stage}", flush=True)
    time.sleep(0.6)
data = gzip.decompress(src.read_bytes())
(out / "figure.stl").write_bytes(data)
(out / "preview.stl").write_bytes(data)
palette = []
if args.colors:
    import numpy as np
    import trimesh

    sys.path.insert(0, str(ROOT / "gpu"))
    from paint3mf import quantize, write_painted_3mf

    m = trimesh.load(out / "figure.stl", force="mesh")
    z = m.triangles_center[:, 2]
    bands = np.array([[200, 60, 40], [240, 200, 80], [60, 120, 200], [40, 40, 40], [230, 230, 230], [90, 170, 90], [150, 80, 160], [250, 140, 30]])
    rgb = bands[np.minimum((z - z.min()) / max(1e-6, np.ptp(z)) * args.colors, args.colors - 1).astype(int)].astype(np.uint8)
    labels, pal = quantize(rgb, m.area_faces, args.colors, m.face_adjacency)
    (out / "figure.3mf").write_bytes(write_painted_3mf(m.vertices, m.faces, labels, pal, "stub"))
    shown = m.copy()
    shown.unmerge_vertices()
    shown.visual = trimesh.visual.ColorVisuals(shown, vertex_colors=np.repeat(np.c_[pal[labels], np.full(len(labels), 255)], 3, axis=0))
    shown.export(out / "preview.glb")
    palette = ["#%02X%02X%02X" % tuple(int(v) for v in c) for c in pal]
print(json.dumps({"ok": True, "stl": str(out / "figure.stl"), "preview": str(out / "preview.stl"), "watertight": True,
                  "faces": 200000, "size_mm": [149.9, 89.9, 52.8], "volume_cm3": 61.9, "palette": palette, "note": "stub",
                  "timings": {"total": 2.4}}), flush=True)
