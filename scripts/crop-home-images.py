"""Crops the home page renders to their subject and saves public/home/*.webp (run after scripts/render-home-images.mjs).
usage: python scripts/crop-home-images.py [names…]"""
import sys
from PIL import Image
import numpy as np
src, dst = "node_modules/.cache/home-renders", "public/home"
jobs = {"text-3d": (1.0, 900), "gift": (1.0, 900), "relief": (4/3, 900)}
jobs.update({n: (4/3, 1200) for n in ("dragon-grid", "dragon-natural", "robot-grid", "robot-natural")})


def subject_box(name: str, threshold: int):
    im = Image.open(f"{src}/{name}.png").convert("RGB")
    a = np.asarray(im).astype(np.int16)
    m = 24
    edge = np.concatenate([a[:, m:m + 40], a[:, -m - 40:-m]], axis=1)
    bg = np.median(edge, axis=1)[:, None, :]
    diff = np.abs(a - bg).max(axis=2)
    diff[:m, :] = 0; diff[-m:, :] = 0; diff[:, :m] = 0; diff[:, -m:] = 0
    ys, xs = np.nonzero(diff > threshold)
    return im, (xs.min(), ys.min(), xs.max(), ys.max())


def frame(box, aspect: float, size):
    l, t, r, b = box
    pad = int(0.07 * max(r - l, b - t))
    l, t, r, b = l - pad, t - pad, r + pad, b + pad
    w, h = r - l, b - t
    if w / h < aspect:
        nw = int(h * aspect); l -= (nw - w) // 2; r = l + nw
    else:
        nh = int(w / aspect); t -= (nh - h) // 2; b = t + nh
    return l, t, r, b


names = sys.argv[1:]
for name, (aspect, width) in jobs.items():
    if names and name not in names:
        continue
    im, box = subject_box(name, 60 if name.startswith(("text", "dragon", "robot")) else 22)
    if name.startswith(("dragon", "robot")):
        # Headroom for the grid / joints toggle drawn over the top left of the image.
        box = (box[0], box[1] - int(0.12 * (box[3] - box[1])), box[2], box[3])
    crop = im.crop(frame(box, aspect, im.size)).resize((width, int(width / aspect)), Image.LANCZOS)
    crop.save(f"{dst}/{name}.webp", "WEBP", quality=82, method=6)
    print(name, crop.size)
