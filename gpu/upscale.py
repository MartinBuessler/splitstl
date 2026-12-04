#!/usr/bin/env python3
"""SplitSTL photo upscaler (x2 / x4) with the official Real-ESRGAN weights.

Used before lithophanes and photo reliefs so that small photos still give fine detail.

Model: Real-ESRGAN x4plus / x2plus (Xintao Wang et al., BSD-3-Clause), official release files only, checked by sha256:
  https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth
  https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth
The RRDBNet architecture below is ported from BasicSR (Apache-2.0), so no extra package is needed (spandrel would
pull torchvision and a different torch build into this venv). Weights live in E:\\SplitSTL\\models\\realesrgan
(SPLITSTL_MODELS overrides the parent folder).

usage:
  python upscale.py --in photo.jpg --out out.png [--scale 2|4] [--max-side 4096] [--face-safe]
                    [--max-pixels 16000000] [--tile N] [--device auto|cuda|cpu] [--no-color-fix]
  python upscale.py --probe        # {"cuda": .., "device": .., "weights": {..}}
  python upscale.py --download     # fetches the two official weight files and checks their sha256

stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line
  {"ok": true, "out": .., "in_size": [w, h], "out_size": [w, h], "seconds": s, "device": "cuda", ...}
  or {"ok": false, "error": "<code>", "detail": ".."} with exit code 1.
error codes: bad_args, bad_input, bad_format, too_large, too_small, model_missing, model_mismatch, out_of_memory,
             upscale_failed

Behaviour:
- Output is capped at --max-side: when scale x input would exceed it, the input is first downscaled (Lanczos). If the
  ratio left is 2 or less, the x2 model is used (it keeps more real pixels than x4 on a smaller input).
- Tiled inference with overlapping tiles blended by linear ramps (outermost pixels of every tile ignored), plus a
  reflected border around the whole image, so there are no seams. fp16 on CUDA; on CUDA out-of-memory the tile is
  halved, and without CUDA (or after repeated OOM) it runs on the CPU in fp32 (slow, reported in "note").
- Alpha is kept (upscaled with Lanczos); fully opaque alpha is dropped. Greyscale stays greyscale. EXIF rotation applied.
- Tones are pulled back to the input's at low frequency (color_fix): Real-ESRGAN brightens smooth light areas, and for a
  lithophane or relief a tone is a thickness or a height. --no-color-fix keeps the raw model output.
- --face-safe mixes the GAN output 50/50 with a plain Lanczos upscale: Real-ESRGAN can repaint skin, eyes and teeth
  (waxy look, changed expression); the mix keeps the person recognisable while still sharpening edges.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import os
import sys
import time
import warnings
from pathlib import Path

T_START = time.perf_counter()

MODELS_DIR = Path(os.environ.get("SPLITSTL_MODELS", r"E:\SplitSTL\models")) / "realesrgan"
LICENCE = "BSD-3-Clause (Real-ESRGAN, Xintao Wang)"
WEIGHTS = {
    4: ("RealESRGAN_x4plus.pth", "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
        "4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1"),
    2: ("RealESRGAN_x2plus.pth", "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth",
        "49fafd45f8fd7aa8d31ab2a22d14d91b536c34494a5cfe31eb5d89c2fa266abb"),
}
IN_FORMATS = ("JPEG", "PNG", "WEBP", "BMP", "TIFF")
OUT_FORMATS = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".webp": "WEBP"}
MIN_SIDE = 16
FACE_SAFE_MIX = 0.5   # share of the GAN output kept with --face-safe
PRE_PAD = 10          # reflected border around the whole image (input pixels)
OVERLAP = 32          # overlap between neighbouring tiles (input pixels)
COLOR_FIX_SIGMA = 2.0 # blur of the tone correction (input pixels), see color_fix()


class UpscaleError(Exception):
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


# ---------------------------------------------------------------- architecture (BasicSR RRDBNet, Apache-2.0)

_ARCH = {}


def rrdbnet(scale: int):
    """Builds BasicSR's RRDBNet (num_feat 64, 23 blocks, grow 32), the network of RealESRGAN_x4plus / x2plus."""
    if "cls" not in _ARCH:
        import torch
        from torch import nn
        from torch.nn import functional as F

        class ResidualDenseBlock(nn.Module):
            def __init__(self, nf=64, gc=32):
                super().__init__()
                self.conv1 = nn.Conv2d(nf, gc, 3, 1, 1)
                self.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
                self.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1)
                self.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
                self.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1)
                self.lrelu = nn.LeakyReLU(negative_slope=0.2, inplace=True)

            def forward(self, x):
                x1 = self.lrelu(self.conv1(x))
                x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
                x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
                x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
                x5 = self.conv5(torch.cat((x, x1, x2, x3, x4), 1))
                return x5 * 0.2 + x

        class RRDB(nn.Module):
            def __init__(self, nf, gc=32):
                super().__init__()
                self.rdb1 = ResidualDenseBlock(nf, gc)
                self.rdb2 = ResidualDenseBlock(nf, gc)
                self.rdb3 = ResidualDenseBlock(nf, gc)

            def forward(self, x):
                return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x

        class RRDBNet(nn.Module):
            def __init__(self, scale=4, num_in_ch=3, num_out_ch=3, nf=64, nb=23, gc=32):
                super().__init__()
                self.scale = scale
                in_ch = num_in_ch * {4: 1, 2: 4, 1: 16}[scale]
                self.conv_first = nn.Conv2d(in_ch, nf, 3, 1, 1)
                self.body = nn.Sequential(*[RRDB(nf, gc) for _ in range(nb)])
                self.conv_body = nn.Conv2d(nf, nf, 3, 1, 1)
                self.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1)
                self.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
                self.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1)
                self.conv_last = nn.Conv2d(nf, num_out_ch, 3, 1, 1)
                self.lrelu = nn.LeakyReLU(negative_slope=0.2, inplace=True)

            @staticmethod
            def unshuffle(x, r):
                b, c, hh, hw = x.size()
                h, w = hh // r, hw // r
                return x.reshape(b, c, h, r, w, r).permute(0, 1, 3, 5, 2, 4).reshape(b, c * r * r, h, w)

            def forward(self, x):
                feat = x if self.scale == 4 else self.unshuffle(x, 2 if self.scale == 2 else 4)
                feat = self.conv_first(feat)
                feat = feat + self.conv_body(self.body(feat))
                feat = self.lrelu(self.conv_up1(F.interpolate(feat, scale_factor=2, mode="nearest")))
                feat = self.lrelu(self.conv_up2(F.interpolate(feat, scale_factor=2, mode="nearest")))
                return self.conv_last(self.lrelu(self.conv_hr(feat)))

        _ARCH["cls"] = RRDBNet
    return _ARCH["cls"](scale=scale)


def weights_path(scale: int) -> Path:
    return MODELS_DIR / WEIGHTS[scale][0]


def load_model(scale: int, dev, half: bool):
    import torch

    name, _url, sha = WEIGHTS[scale]
    path = weights_path(scale)
    if not path.is_file():
        raise UpscaleError("model_missing", f"{path} not found (run: python upscale.py --download)")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha:
        raise UpscaleError("model_mismatch", f"{name}: sha256 differs from the official release file")
    state = torch.load(io.BytesIO(data), map_location="cpu", weights_only=True)
    state = state.get("params_ema") or state.get("params") or state
    net = rrdbnet(scale)
    net.load_state_dict(state, strict=True)
    net.eval().requires_grad_(False)
    # channels_last: same result, about 30 % faster and 40 % less VRAM on the 4070 Ti SUPER (10 % faster on the CPU)
    net = net.to(dev, memory_format=torch.channels_last)
    return net.half() if half else net


# ---------------------------------------------------------------- image in / out

def load_image(path: str, max_pixels: int):
    """Opens and validates an image. Returns (PIL image upright, rgb uint8 HxWx3, alpha uint8 HxW or None, grey)."""
    import numpy as np
    from PIL import Image, ImageOps, UnidentifiedImageError

    p = Path(path)
    if not p.is_file():
        raise UpscaleError("bad_input", f"file not found: {path}")
    if p.stat().st_size == 0:
        raise UpscaleError("bad_input", "empty file")
    Image.MAX_IMAGE_PIXELS = max_pixels
    warnings.simplefilter("ignore", Image.DecompressionBombWarning)
    try:
        im = Image.open(p, formats=IN_FORMATS)
    except Image.DecompressionBombError as exc:
        raise UpscaleError("too_large", str(exc)[:200]) from None
    except (UnidentifiedImageError, OSError) as exc:
        raise UpscaleError("bad_format", f"not a JPEG, PNG, WebP, BMP or TIFF image ({type(exc).__name__})") from None
    w, h = im.size
    if w * h > max_pixels:
        raise UpscaleError("too_large", f"{w}x{h} = {w * h / 1e6:.1f} MP, limit {max_pixels / 1e6:.1f} MP")
    if min(w, h) < MIN_SIDE:
        raise UpscaleError("too_small", f"{w}x{h}, at least {MIN_SIDE} px per side")
    try:
        im.seek(0)
        im.load()
    except Exception as exc:  # noqa: BLE001 - truncated or corrupt file
        raise UpscaleError("bad_input", f"cannot decode the image: {type(exc).__name__}: {str(exc)[:200]}") from None
    try:
        im = ImageOps.exif_transpose(im)
    except Exception:  # noqa: BLE001 - broken EXIF: keep the pixels as stored
        pass
    if im.mode in ("I", "I;16", "I;16B", "I;16L", "I;16N", "F"):
        a = np.asarray(im, dtype=np.float32)
        if a.max() > 255:
            a = a / 257.0
        im = Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8), "L")
    if im.mode in ("P", "PA", "RGBa", "La"):
        im = im.convert("RGBA")
    elif im.mode == "1":
        im = im.convert("L")
    grey = im.mode in ("L", "LA")
    has_alpha = im.mode in ("LA", "RGBA")
    arr = np.asarray(im.convert("RGBA" if has_alpha else "RGB"))
    alpha = arr[..., 3].copy() if has_alpha else None
    if alpha is not None and int(alpha.min()) == 255:
        alpha = None
    return im, np.ascontiguousarray(arr[..., :3]), alpha, grey


def save_image(rgb, alpha, grey: bool, out: Path) -> Path:
    from PIL import Image

    fmt = OUT_FORMATS[out.suffix.lower()]
    img = Image.fromarray(rgb, "RGB")
    if grey:
        img = img.convert("L")
    if alpha is not None:
        a = Image.fromarray(alpha, "L")
        if fmt == "JPEG":  # no alpha in JPEG: flatten on white
            bg = Image.new(img.mode, img.size, "white")
            bg.paste(img, (0, 0), a)
            img = bg
        else:
            img.putalpha(a)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    opts = {"PNG": {"compress_level": 3}, "JPEG": {"quality": 95, "subsampling": 0}, "WEBP": {"quality": 95, "method": 4}}[fmt]
    try:
        img.save(tmp, format=fmt, **opts)
        os.replace(tmp, out)  # the server never sees a half-written file
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    return out


# ---------------------------------------------------------------- tiled inference

def tile_starts(n: int, tile: int, ov: int):
    """Evenly spaced tiles of one size covering [0, n) with at least `ov` overlap. Returns (starts, size)."""
    if n <= tile:
        return [0], n
    k = math.ceil((n - ov) / (tile - ov))
    t = math.ceil((n - ov) / k) + ov
    return [min(i * (t - ov), n - t) for i in range(k)], t


def ramp(n: int, lo: bool, hi: bool, ov: int):
    """Blend weights along one tile axis (output pixels): 0 on the outer quarter of the overlap, linear over the next
    half, 1 inside. Two neighbours overlapping by exactly `ov` sum to 1. Image borders (lo/hi False) get no ramp."""
    import numpy as np

    d = np.arange(n, dtype=np.float32) + 0.5
    w = np.ones(n, dtype=np.float32)
    m, r = ov / 4, ov / 2
    if lo:
        w = np.minimum(w, np.clip((d - m) / r, 1e-4, 1))
    if hi:
        w = np.minimum(w, np.clip((n - d - m) / r, 1e-4, 1))
    return w


def run_tiles(net, rgb, scale: int, tile: int, dev, half: bool, on_tile=None):
    """rgb uint8 HxWx3 -> float32 3x(H*scale)x(W*scale) in [0, 1]."""
    import numpy as np
    import torch
    from torch.nn import functional as F

    with torch.inference_mode():
        mod = 2 if scale == 2 else 1
        x = torch.from_numpy(np.array(rgb, dtype=np.float32)).permute(2, 0, 1).unsqueeze(0).div_(255.0)
        py, px = min(PRE_PAD, x.shape[2] - 1), min(PRE_PAD, x.shape[3] - 1)  # reflect needs pad < size
        x = F.pad(x, (px, px, py, py), mode="reflect")
        _, _, H, W = x.shape
        ys, th = tile_starts(H, tile, OVERLAP)
        xs, tw = tile_starts(W, tile, OVERLAP)
        acc = torch.zeros((3, H * scale, W * scale), dtype=torch.float32)
        wsum = torch.zeros((H * scale, W * scale), dtype=torch.float32)
        dtype = torch.float16 if half else torch.float32
        total, done = len(ys) * len(xs), 0
        for y0 in ys:
            wy = ramp(th * scale, y0 > 0, y0 + th < H, OVERLAP * scale)
            for x0 in xs:
                patch = x[:, :, y0:y0 + th, x0:x0 + tw]
                ph, pw = (-th) % mod, (-tw) % mod
                if ph or pw:
                    patch = F.pad(patch, (0, pw, 0, ph), mode="reflect")
                y = net(patch.to(dev, dtype))
                y = y[0, :, :th * scale, :tw * scale].float().clamp(0, 1).cpu()
                wx = ramp(tw * scale, x0 > 0, x0 + tw < W, OVERLAP * scale)
                w = torch.from_numpy(np.outer(wy, wx))
                ys0, xs0 = y0 * scale, x0 * scale
                acc[:, ys0:ys0 + th * scale, xs0:xs0 + tw * scale].add_(y * w)
                wsum[ys0:ys0 + th * scale, xs0:xs0 + tw * scale].add_(w)
                done += 1
                if on_tile:
                    on_tile(done, total)
        return (acc / wsum)[:, py * scale:(H - py) * scale, px * scale:(W - px) * scale].numpy()


def color_fix(res, src, sigma: float = COLOR_FIX_SIGMA):
    """Puts the input's large-scale tones back: Real-ESRGAN flattens and brightens smooth light areas (+4..10 levels on
    a soft background), which would change a lithophane's thickness. The difference between the input and the output
    brought back to the input size is blurred (sigma in input pixels, so input noise is not re-added) and added back
    at full size; the detail the model adds above the input's resolution is untouched.
    res float32 3xOHxOW in [0, 1], src uint8 hxwx3 (the model input). Returns float32 3xOHxOW."""
    import numpy as np
    import torch
    from torch.nn import functional as F

    with torch.inference_mode():
        out = torch.from_numpy(res)[None]
        inp = torch.from_numpy(np.array(src, dtype=np.float32)).permute(2, 0, 1)[None].div_(255.0)
        delta = inp - F.interpolate(out, size=inp.shape[-2:], mode="area")
        r = max(1, math.ceil(3 * sigma))
        k = torch.exp(-((torch.arange(-r, r + 1, dtype=torch.float32) / sigma) ** 2) / 2)
        k = (k / k.sum()).repeat(3, 1, 1, 1)
        if min(delta.shape[-2:]) > r:
            delta = F.conv2d(F.pad(delta, (r, r, 0, 0), mode="reflect"), k.view(3, 1, 1, -1), groups=3)
            delta = F.conv2d(F.pad(delta, (0, 0, r, r), mode="reflect"), k.view(3, 1, -1, 1), groups=3)
        up = F.interpolate(delta, size=out.shape[-2:], mode="bilinear", align_corners=False)
        return (out + up).clamp_(0, 1)[0].numpy()


def auto_tile(dev, scale: int) -> int:
    """Input tile size from the free VRAM. Measured peaks (fp16, channels_last, RTX 4070 Ti SUPER): x4 tile 512 about
    0.5-0.9 GB, tile 768 1.4 GB; x2 tile 768 about 0.45 GB. Bigger tiles than this are not faster."""
    import torch

    if dev.type != "cuda":
        return 256
    free = torch.cuda.mem_get_info()[0] / 2**30
    if scale == 2:
        return 768 if free >= 2 else 512 if free >= 1.2 else 256
    return 512 if free >= 3 else 384 if free >= 2 else 256 if free >= 1.2 else 128


def is_oom(exc: BaseException) -> bool:
    import torch

    return isinstance(exc, torch.OutOfMemoryError) or "out of memory" in str(exc).lower()


# ---------------------------------------------------------------- main entry points

def plan(w: int, h: int, scale: int, max_side: int):
    """Returns (model_scale or None, model input size (w, h), final output size (w, h))."""
    ratio = min(float(scale), max_side / max(w, h))
    if ratio <= 1.0:
        k = min(1.0, max_side / max(w, h))
        return None, (w, h), (max(1, round(w * k)), max(1, round(h * k)))
    model = 2 if ratio <= 2.0 else 4
    k = min(1.0, ratio / model)
    iw, ih = max(MIN_SIDE // 2, round(w * k)), max(MIN_SIDE // 2, round(h * k))
    iw, ih = min(iw, max_side // model), min(ih, max_side // model)  # rounding must not pass --max-side
    return model, (iw, ih), (iw * model, ih * model)


def upscale_image(rgb, alpha, scale: int = 4, max_side: int = 4096, face_safe: bool = False, tile: int = 0,
                  device: str = "auto", log=None, colour_fix: bool = True):
    """Core API (used by the CLI and the tests). rgb uint8 HxWx3, alpha uint8 HxW or None.
    Returns (rgb_out uint8, alpha_out or None, info dict)."""
    import numpy as np
    from PIL import Image

    log = log or (lambda f, s: None)
    h, w = rgb.shape[:2]
    model_scale, (iw, ih), (ow, oh) = plan(w, h, scale, max_side)
    info = {"model": None, "model_in_size": [iw, ih], "device": "none", "tile": 0, "note": ""}
    notes = []
    src = rgb
    if (iw, ih) != (w, h):
        src = np.asarray(Image.fromarray(rgb).resize((iw, ih), Image.LANCZOS))
    if model_scale is None:
        notes.append("input already at or above --max-side: resized only, no upscaling")
        out = np.asarray(Image.fromarray(rgb).resize((ow, oh), Image.LANCZOS)) if (ow, oh) != (w, h) else rgb
        a = None if alpha is None else np.asarray(Image.fromarray(alpha).resize((ow, oh), Image.LANCZOS))
        info["note"] = "; ".join(notes)
        return out, a, info

    import torch

    if model_scale == 2 and not weights_path(2).is_file() and weights_path(4).is_file():
        model_scale = 4
        notes.append("x2 weights missing: x4 model then Lanczos downscale")
    if device == "cpu" or (device == "auto" and not torch.cuda.is_available()):
        dev = torch.device("cpu")
        if device == "auto":
            notes.append("CUDA not available: ran on the CPU in fp32 (slow)")
    else:
        if not torch.cuda.is_available():
            raise UpscaleError("upscale_failed", "--device cuda but CUDA is not available")
        dev = torch.device("cuda")
        torch.cuda.reset_peak_memory_stats()
    t_load = time.perf_counter()
    log(0.06, "model")
    net = load_model(model_scale, dev, dev.type == "cuda")
    info["timings"] = {"model": round(time.perf_counter() - t_load, 2)}
    tile = tile or auto_tile(dev, model_scale)
    t_inf = time.perf_counter()
    while True:
        half = dev.type == "cuda"
        try:
            res = run_tiles(net, src, model_scale, tile, dev, half,
                            on_tile=lambda d, n: log(0.10 + 0.84 * d / n, "upscaling"))
            break
        except Exception as exc:  # noqa: BLE001
            if dev.type != "cuda" or not is_oom(exc):
                raise
            torch.cuda.empty_cache()
            if tile > 128:
                tile //= 2
                notes.append(f"CUDA out of memory: tile reduced to {tile}")
                continue
            if device == "cuda":
                raise UpscaleError("out_of_memory", "not enough free VRAM even with 128 px tiles") from None
            notes.append("CUDA out of memory: fell back to the CPU in fp32 (slow)")
            del net
            torch.cuda.empty_cache()
            dev = torch.device("cpu")
            net = load_model(model_scale, dev, False)
            tile = auto_tile(dev, model_scale)
    info["timings"]["infer"] = round(time.perf_counter() - t_inf, 2)
    if dev.type == "cuda":
        info["vram_peak_mb"] = round(torch.cuda.max_memory_allocated() / 2**20)
        info["gpu"] = torch.cuda.get_device_name(0)
    del net
    if colour_fix:
        t_fix = time.perf_counter()
        res = color_fix(res, src)
        info["timings"]["colour_fix"] = round(time.perf_counter() - t_fix, 2)
    out = (res.transpose(1, 2, 0) * 255.0 + 0.5).clip(0, 255).astype(np.uint8)
    if out.shape[1] != ow or out.shape[0] != oh:  # x4 model standing in for x2
        out = np.asarray(Image.fromarray(out).resize((ow, oh), Image.LANCZOS))
    if face_safe:
        base = np.asarray(Image.fromarray(src).resize((ow, oh), Image.LANCZOS), dtype=np.float32)
        out = (out.astype(np.float32) * FACE_SAFE_MIX + base * (1 - FACE_SAFE_MIX) + 0.5).clip(0, 255).astype(np.uint8)
    a = None if alpha is None else np.asarray(Image.fromarray(alpha).resize((ow, oh), Image.LANCZOS))
    info.update(model=WEIGHTS[model_scale][0].removesuffix(".pth"), device=dev.type, tile=tile, colour_fix=colour_fix,
                note="; ".join(notes))
    return out, a, info


def probe() -> dict:
    import torch

    cuda = torch.cuda.is_available()
    return {"cuda": cuda, "device": torch.cuda.get_device_name(0) if cuda else "CPU",
            "weights": {f"x{s}": weights_path(s).is_file() for s in WEIGHTS}, "dir": str(MODELS_DIR), "licence": LICENCE}


def download() -> dict:
    import urllib.request

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    got = {}
    for s, (name, url, sha) in WEIGHTS.items():
        dst = MODELS_DIR / name
        if dst.is_file() and hashlib.sha256(dst.read_bytes()).hexdigest() == sha:
            got[name] = "present"
            continue
        tmp = dst.with_name(name + ".part")
        with urllib.request.urlopen(url, timeout=60) as r, open(tmp, "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        if hashlib.sha256(tmp.read_bytes()).hexdigest() != sha:
            tmp.unlink()
            raise UpscaleError("model_mismatch", f"{name}: downloaded file does not match the official sha256")
        os.replace(tmp, dst)
        got[name] = "downloaded"
    return got


class _Parser(argparse.ArgumentParser):
    def error(self, message):  # keep the JSON contract for bad arguments too
        raise UpscaleError("bad_args", message)


def main(argv=None) -> int:
    ap = _Parser(description="Real-ESRGAN photo upscaler (x2 / x4)")
    ap.add_argument("--in", dest="inp")
    ap.add_argument("--out")
    ap.add_argument("--scale", type=int, default=4)
    ap.add_argument("--max-side", type=int, default=4096)
    ap.add_argument("--max-pixels", type=int, default=16_000_000)
    ap.add_argument("--face-safe", action="store_true")
    ap.add_argument("--no-color-fix", action="store_true", help="keep the model's own tones (see color_fix)")
    ap.add_argument("--tile", type=int, default=0, help="input tile size in px (0 = from free VRAM)")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--download", action="store_true")
    try:
        args = ap.parse_args(argv)
        if args.probe:
            print(json.dumps(probe()), flush=True)
            return 0
        if args.download:
            print(json.dumps({"ok": True, "weights": download()}), flush=True)
            return 0
        if not args.inp or not args.out:
            raise UpscaleError("bad_args", "--in and --out are required")
        if args.scale not in (2, 4):
            raise UpscaleError("bad_args", "--scale must be 2 or 4")
        if not 256 <= args.max_side <= 8192:
            raise UpscaleError("bad_args", "--max-side must be between 256 and 8192")
        if not 1 <= args.max_pixels <= 64_000_000:
            raise UpscaleError("bad_args", "--max-pixels must be between 1 and 64000000")
        if args.tile and not 64 <= args.tile <= 2048:
            raise UpscaleError("bad_args", "--tile must be between 64 and 2048")
        out = Path(args.out)
        if out.suffix.lower() not in OUT_FORMATS:
            raise UpscaleError("bad_args", "--out must end with .png, .jpg, .jpeg or .webp")
        progress(0.02, "loading")
        t0 = time.perf_counter()
        im, rgb, alpha, grey = load_image(args.inp, args.max_pixels)
        t_read = time.perf_counter() - t0
        rgb_out, alpha_out, info = upscale_image(rgb, alpha, args.scale, args.max_side, args.face_safe, args.tile,
                                                 args.device, log=progress, colour_fix=not args.no_color_fix)
        progress(0.96, "saving")
        t1 = time.perf_counter()
        save_image(rgb_out, alpha_out, grey, out)
        timings = {"read": round(t_read, 2), **info.pop("timings", {}), "save": round(time.perf_counter() - t1, 2)}
        if info["note"]:
            print(f"note: {info['note']}", file=sys.stderr, flush=True)
        print(json.dumps({
            "ok": True,
            "out": str(out.resolve()),
            "in_size": [im.width, im.height],
            "out_size": [int(rgb_out.shape[1]), int(rgb_out.shape[0])],
            "seconds": round(time.perf_counter() - T_START, 2),
            "device": info.pop("device"),
            "scale": round(rgb_out.shape[1] / im.width, 3),
            "alpha": alpha_out is not None,
            "grey": grey,
            "face_safe": bool(args.face_safe),
            **info,
            "timings": timings,
            "licence": LICENCE,
        }), flush=True)
        return 0
    except UpscaleError as exc:
        print(json.dumps({"ok": False, "error": exc.code, "detail": exc.detail}), flush=True)
        return 1
    except Exception as exc:  # noqa: BLE001
        code = "out_of_memory" if "out of memory" in str(exc).lower() else "upscale_failed"
        print(json.dumps({"ok": False, "error": code, "detail": f"{type(exc).__name__}: {str(exc)[:500]}"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
