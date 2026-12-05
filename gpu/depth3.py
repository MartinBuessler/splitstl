#!/usr/bin/env python3
"""SplitSTL HD depth for the photo relief: Depth Anything 3 **Mono Large** on the GPU, written as a 16-bit depth PNG.

The photo relief page estimates depth in the visitor's browser with Depth Anything V2 Small. This paid option runs
a much larger Depth Anything 3 model on our GPU at a higher resolution; the page then builds the relief from the PNG
with its usual code (src/client/tools/relief.ts, decoder in src/shared/png16.ts).

Models (ByteDance Seed), both **Apache 2.0** (model cards and the official repository's model table; DA3-Large /
Giant / Nested are CC BY-NC 4.0 and must never be used, see docs/LICENSES.md):
  da3mono-large (default since 5 Dec 2026): 0.35 B parameters, trained for single-image relative depth, DinoV2-L
                backbone + DPT head with a sky head (the network itself pushes the sky to the far plane);
  da3-base      (before): 0.12 B, multi-view model used on one view, DualDPT head. Kept as the fallback.
--model auto takes the first one whose weights are on disk, in that order. Code: the official `depth_anything_3`
package (github.com/ByteDance-Seed/Depth-Anything-3, Apache 2.0), installed with --no-deps into gpu/.venv; only its
network code is used (built from the package's yaml configs), so torchvision, OpenCV, xformers and the export
libraries are not needed. Weights: the official model.safetensors at a pinned revision, checked by sha256, in
E:\\SplitSTL\\models\\<model> (SPLITSTL_MODELS overrides the parent folder).

usage:
  python depth3.py --in photo.jpg --out depth.png [--res 1008] [--device auto|cuda|cpu] [--max-pixels 40000000]
                   [--model auto|da3mono-large|da3-base]
  python depth3.py --probe        # {"cuda": .., "device": .., "weights": true|false, "model": .., "package": true|false}
  python depth3.py --download [--model da3mono-large]   # fetches the official weight file and checks its sha256

stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line
  {"ok": true, "out": .., "in_size": [w, h], "out_size": [w, h], "seconds": s, "device": "cuda", "vram_mb": n, ...}
  or {"ok": false, "error": "<code>", "detail": ".."} with exit code 1.
error codes: bad_args, bad_input, bad_format, too_large, too_small, model_missing, model_mismatch, out_of_memory,
             depth_failed

Output PNG: greyscale, 16 bits per sample, the size the network worked at (longest side --res, both sides multiples of
14, the photo's aspect ratio). Values are normalised inverse depth, like the browser's model: 0 = far, 65535 = near,
stretched between the 2nd and 98th percentiles (the same normalisation the page applies to its own estimate).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import sys
import time
import warnings
import zlib
from pathlib import Path

T_START = time.perf_counter()

MODELS_ROOT = Path(os.environ.get("SPLITSTL_MODELS", r"E:\SplitSTL\models"))
_HF = "https://huggingface.co/depth-anything"
# Pinned official weights (sha256 = the Hugging Face LFS object id), in order of preference for --model auto.
MODELS = {
    "da3mono-large": {
        "label": "DA3MONO-LARGE", "registry": "da3mono-large", "size": 1_336_734_448,
        "url": f"{_HF}/DA3MONO-LARGE/resolve/f465978e618db8cc79c83b8bbf24964857db1875/model.safetensors",
        "sha": "7a799a7f95eb8d4c404c2ca8be3dc3276b350a417ddc4420db72ba850cc0e960",
        "licence": "Apache-2.0 (Depth Anything 3 Mono Large, ByteDance Seed)",
    },
    "da3-base": {
        "label": "DA3-BASE", "registry": "da3-base", "size": 541_518_028,
        "url": f"{_HF}/DA3-BASE/resolve/f4a6c9b3c95e41c82048423d3493a81ec3fa810e/model.safetensors",
        "sha": "e01067dc1659613083d9145a9a2547ccdbe6ccbbf83c4fe7b3e8a4e2bdae78b5",
        "licence": "Apache-2.0 (Depth Anything 3 Base, ByteDance Seed)",
    },
}
IN_FORMATS = ("JPEG", "PNG", "WEBP", "BMP", "TIFF")
PATCH = 14
MIN_SIDE = 32
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
LO_PCT, HI_PCT = 2.0, 98.0


class DepthError(Exception):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


_last = {"f": -1.0}


def progress(f: float, stage: str) -> None:
    if f <= _last["f"]:
        return
    _last["f"] = f
    print(f"PROGRESS {f:.3f} {stage}", flush=True)


# ---------------------------------------------------------------- image in

def load_image(path: str, max_pixels: int):
    """Opens and validates a photo; returns it upright as RGB."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    p = Path(path)
    if not p.is_file():
        raise DepthError("bad_input", f"file not found: {path}")
    if p.stat().st_size == 0:
        raise DepthError("bad_input", "empty file")
    Image.MAX_IMAGE_PIXELS = max_pixels
    warnings.simplefilter("ignore", Image.DecompressionBombWarning)
    try:
        im = Image.open(p, formats=IN_FORMATS)
    except Image.DecompressionBombError as exc:
        raise DepthError("too_large", str(exc)[:200]) from None
    except (UnidentifiedImageError, OSError) as exc:
        raise DepthError("bad_format", f"not a JPEG, PNG, WebP, BMP or TIFF image ({type(exc).__name__})") from None
    w, h = im.size
    if w * h > max_pixels:
        raise DepthError("too_large", f"{w}x{h} = {w * h / 1e6:.1f} MP, limit {max_pixels / 1e6:.1f} MP")
    if min(w, h) < MIN_SIDE:
        raise DepthError("too_small", f"{w}x{h}, at least {MIN_SIDE} px per side")
    try:
        im.seek(0)
        im.load()
    except Exception as exc:  # noqa: BLE001 - truncated or corrupt file
        raise DepthError("bad_input", f"cannot decode the image: {type(exc).__name__}: {str(exc)[:200]}") from None
    try:
        im = ImageOps.exif_transpose(im)
    except Exception:  # noqa: BLE001 - broken EXIF: keep the pixels as stored
        pass
    if im.mode in ("I", "I;16", "I;16B", "I;16L", "I;16N", "F"):
        import numpy as np

        a = np.asarray(im, dtype=np.float32)
        if a.max() > 255:
            a = a / 257.0
        im = Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8), "L")
    if im.mode in ("RGBA", "LA", "PA", "P", "RGBa", "La"):
        # Transparent background → white, as the page shows it.
        rgba = im.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, rgba)
    return im.convert("RGB")


def network_size(w: int, h: int, res: int) -> tuple[int, int]:
    """Longest side `res`, aspect kept, each side rounded to the nearest multiple of 14 (DA3's own
    upper_bound_resize rule, done in one resize)."""
    s = res / max(w, h)
    nw, nh = max(1, round(w * s)), max(1, round(h * s))

    def mult(x: int) -> int:
        down = (x // PATCH) * PATCH
        up = down + PATCH
        return max(PATCH, up if abs(up - x) < abs(x - down) else down)

    return mult(nw), mult(nh)


# ---------------------------------------------------------------- model

def weights_path(name: str) -> Path:
    return MODELS_ROOT / name / "model.safetensors"


def pick_model(choice: str) -> str:
    """--model auto: the first model whose weights are on disk (else the preferred one, which then reports
    model_missing)."""
    if choice != "auto":
        return choice
    return next((n for n in MODELS if weights_path(n).is_file()), next(iter(MODELS)))


def load_model(dev, name: str):
    """DA3 network from the package's own config, official weights checked by sha256."""
    import torch
    from safetensors.torch import load as load_safetensors

    try:
        from depth_anything_3.cfg import create_object, load_config
        from depth_anything_3.registry import MODEL_REGISTRY
    except ImportError as exc:
        raise DepthError("model_missing", f"depth_anything_3 package not installed: {exc}") from None
    m = MODELS[name]
    path = weights_path(name)
    if not path.is_file():
        raise DepthError("model_missing", f"{path} not found (run depth3.py --download --model {name})")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != m["sha"]:
        raise DepthError("model_mismatch", f"{path.name}: sha256 differs from the official file")
    state = load_safetensors(data)
    del data
    # Saved from the API wrapper (DepthAnything3.model = the network): keys start with "model.".
    state = {k.removeprefix("model."): v for k, v in state.items()}
    net = create_object(load_config(MODEL_REGISTRY[m["registry"]]))
    # The official loader (huggingface_hub's mixin) is not strict: the checkpoint has no weights for three of the
    # auxiliary ray-head outputs, which depth does not use. Anything else missing or unexpected is an error.
    res = net.load_state_dict(state, strict=False)
    bad = [k for k in res.missing_keys if "_aux." not in k] + list(res.unexpected_keys)
    if bad:
        raise DepthError("model_mismatch", f"weights do not fit the network: {', '.join(bad[:5])}")
    del state
    return net.eval().to(dev)


def estimate(rgb_img, res: int, dev, name: str):
    """Returns (normalised inverse depth float32 HxW in [0, 1], network size, info)."""
    import numpy as np
    import torch
    from PIL import Image

    w, h = rgb_img.size
    nw, nh = network_size(w, h, res)
    small = rgb_img.resize((nw, nh), Image.BICUBIC if nw > w else Image.BOX if nw * 2 <= w else Image.LANCZOS)
    x = torch.from_numpy(np.asarray(small, dtype=np.float32) / 255.0).permute(2, 0, 1)
    x = (x - torch.tensor(MEAN).view(3, 1, 1)) / torch.tensor(STD).view(3, 1, 1)
    x = x[None, None].to(dev)  # (batch 1, views 1, 3, H, W)
    progress(0.35, "loading")
    t0 = time.perf_counter()
    net = load_model(dev, name)
    t_load = time.perf_counter() - t0
    progress(0.6, "estimating")
    t1 = time.perf_counter()
    with torch.inference_mode():
        if dev.type == "cuda":
            dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
            with torch.autocast(device_type="cuda", dtype=dtype):
                out = net(x, None, None, [], False, False, "first")
        else:
            out = net(x, None, None, [], False, False, "first")
        depth = out["depth"].float().reshape(-1, nh, nw)[0]
    if dev.type == "cuda":
        torch.cuda.synchronize()
    t_net = time.perf_counter() - t1
    d = depth.cpu().numpy().astype(np.float64)
    if not np.isfinite(d).all():
        d = np.nan_to_num(d, nan=float(np.nanmedian(d)), posinf=float(np.nanmax(d[np.isfinite(d)])), neginf=0.0)
    # Depth (far = large) → inverse depth (near = large), the convention of the browser's model.
    inv = 1.0 / np.maximum(d, max(1e-6, float(np.percentile(d, 0.1)) * 0.5))
    lo, hi = np.percentile(inv, [LO_PCT, HI_PCT])
    n = np.clip((inv - lo) / max(1e-9, hi - lo), 0.0, 1.0).astype(np.float32)
    info = {"timings": {"model": round(t_load, 2), "network": round(t_net, 2)}}
    if dev.type == "cuda":
        info["vram_mb"] = round(torch.cuda.max_memory_allocated() / 2**20)
        info["vram_reserved_mb"] = round(torch.cuda.max_memory_reserved() / 2**20)
    return n, (nw, nh), info


# ---------------------------------------------------------------- PNG out (16-bit greyscale)

def png16(values, out: Path) -> None:
    """Writes a float array in [0, 1] as a 16-bit greyscale PNG (colour type 0, big-endian samples, filter "Up")."""
    import numpy as np

    h, w = values.shape
    v = np.round(np.clip(values, 0, 1) * 65535).astype(">u2")
    raw = v.view(np.uint8).reshape(h, w * 2)
    # Filter 2 ("Up": byte minus the byte above) compresses smooth depth much better than no filter.
    up = raw.copy()
    up[1:] = raw[1:] - raw[:-1]
    rows = np.concatenate([np.full((h, 1), 2, np.uint8), up], axis=1)
    rows[0, 0] = 0  # first row: nothing above, plain
    rows[0, 1:] = raw[0]

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 16, 0, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(rows.tobytes(), 6)) + chunk(b"IEND", b"")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    try:
        tmp.write_bytes(png)
        os.replace(tmp, out)  # the server never sees a half-written file
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


# ---------------------------------------------------------------- probe / download

def probe() -> dict:
    import torch

    cuda = torch.cuda.is_available()
    try:
        import depth_anything_3.registry  # noqa: F401

        package = True
    except ImportError:
        package = False
    name = pick_model("auto")
    return {"cuda": cuda, "device": torch.cuda.get_device_name(0) if cuda else "CPU", "weights": weights_path(name).is_file(),
            "model": name, "models": {n: weights_path(n).is_file() for n in MODELS}, "package": package,
            "dir": str(MODELS_ROOT), "licence": MODELS[name]["licence"]}


def download(name: str) -> str:
    import urllib.request

    m = MODELS[name]
    dst = weights_path(name)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_file() and dst.stat().st_size == m["size"] and hashlib.sha256(dst.read_bytes()).hexdigest() == m["sha"]:
        return "present"
    tmp = dst.with_name(dst.name + ".part")
    h = hashlib.sha256()
    with urllib.request.urlopen(m["url"], timeout=60) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            h.update(chunk)
            f.write(chunk)
    if h.hexdigest() != m["sha"]:
        tmp.unlink()
        raise DepthError("model_mismatch", f"{name}: downloaded file does not match the official sha256")
    os.replace(tmp, dst)
    return "downloaded"


class _Parser(argparse.ArgumentParser):
    def error(self, message):  # keep the JSON contract for bad arguments too
        raise DepthError("bad_args", message)


def main(argv=None) -> int:
    ap = _Parser(description="Depth Anything 3 → 16-bit depth PNG")
    ap.add_argument("--in", dest="inp")
    ap.add_argument("--out")
    ap.add_argument("--res", type=int, default=1008, help="longest side the network works at (px)")
    ap.add_argument("--max-pixels", type=int, default=40_000_000)
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    ap.add_argument("--model", default="auto", choices=["auto", *MODELS])
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--download", action="store_true")
    try:
        args = ap.parse_args(argv)
        if args.probe:
            print(json.dumps(probe()), flush=True)
            return 0
        if args.download:
            name = next(iter(MODELS)) if args.model == "auto" else args.model
            print(json.dumps({"ok": True, "model": name, "weights": download(name)}), flush=True)
            return 0
        model = pick_model(args.model)
        if not args.inp or not args.out:
            raise DepthError("bad_args", "--in and --out are required")
        if not 252 <= args.res <= 2016:
            raise DepthError("bad_args", "--res must be between 252 and 2016")
        if not 1 <= args.max_pixels <= 64_000_000:
            raise DepthError("bad_args", "--max-pixels must be between 1 and 64000000")
        out = Path(args.out)
        if out.suffix.lower() != ".png":
            raise DepthError("bad_args", "--out must end with .png")
        progress(0.02, "starting")
        im = load_image(args.inp, args.max_pixels)
        import torch

        if args.device == "cuda" and not torch.cuda.is_available():
            raise DepthError("bad_args", "CUDA is not available")
        dev = torch.device("cuda" if args.device != "cpu" and torch.cuda.is_available() else "cpu")
        progress(0.1, "starting")
        depth, (nw, nh), info = estimate(im, args.res, dev, model)
        progress(0.92, "exporting")
        png16(depth, out)
        print(json.dumps({
            "ok": True,
            "out": str(out.resolve()),
            "in_size": [im.width, im.height],
            "out_size": [nw, nh],
            "seconds": round(time.perf_counter() - T_START, 2),
            "device": dev.type,
            "model": MODELS[model]["label"],
            **info,
            "licence": MODELS[model]["licence"],
        }), flush=True)
        return 0
    except DepthError as exc:
        print(json.dumps({"ok": False, "error": exc.code, "detail": exc.detail}), flush=True)
        return 1
    except Exception as exc:  # noqa: BLE001
        code = "out_of_memory" if "out of memory" in str(exc).lower() else "depth_failed"
        print(json.dumps({"ok": False, "error": code, "detail": f"{type(exc).__name__}: {str(exc)[:500]}"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
