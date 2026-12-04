#!/usr/bin/env python3
"""Checks for gpu/upscale.py (Real-ESRGAN photo upscaler).

usage: gpu\\.venv\\Scripts\\python gpu\\test_upscale.py [--cpu-only] [--no-lock] [--keep]

CPU part: argument / input validation, size planning, tile cover and blend weights, CPU fallback, greyscale.
GPU part: 512 px and 1024 px x4 through the CLI (timings, peak VRAM), seams (tiled vs single tile, with a naive tiling as
a control), alpha, --max-side cap, colour fix (tones kept), --face-safe, fp16 GPU vs fp32 CPU.
GPU courtesy: before the GPU part it waits for empty production queues (localhost:8787/api/health) and holds
E:\\SplitSTL\\gpu-test.lock (retry every 30 s, give up after 30 min); the lock is removed right after.
Prints PASS / FAIL / INFO lines; exit code 1 if anything failed.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
UPSCALE = HERE / "upscale.py"
sys.path.insert(0, str(HERE))
import upscale as U  # noqa: E402

LOCK = Path(r"E:\SplitSTL\gpu-test.lock")
HEALTH = "http://localhost:8787/api/health"
IMG_RELIEF = REPO / "public" / "home" / "relief.webp"                              # 900x675 RGB
IMG_DRAGON = REPO / "data" / "image3d-test" / "text-dragon-colour" / "input.png"   # 1024x1024 RGB
IMG_DWARF = REPO / "examples-src" / "image3d" / "typical_humanoid_dwarf.png"        # 704x704 RGBA
IMG_CASTLE = REPO / "examples-src" / "image3d" / "typical_building_castle.png"      # 704x704 RGBA

failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    print(f"{'PASS' if ok else 'FAIL'} {name}{(' - ' + detail) if detail else ''}", flush=True)
    if not ok:
        failures.append(name)
    return ok


def info(msg: str) -> None:
    print(f"INFO {msg}", flush=True)


def psnr(a, b) -> float:
    mse = float(np.mean((np.asarray(a, np.float64) - np.asarray(b, np.float64)) ** 2))
    return 99.0 if mse == 0 else 10 * math.log10(255.0 ** 2 / mse)


def cli(*args: str, timeout: int = 900):
    """Runs upscale.py like the server would. Returns (exit code, final JSON, progress values, stderr)."""
    p = subprocess.run([sys.executable, str(UPSCALE), *args], capture_output=True, text=True, timeout=timeout)
    lines = [ln for ln in p.stdout.strip().splitlines() if ln.strip()]
    prog = [float(ln.split()[1]) for ln in lines if ln.startswith("PROGRESS ")]
    try:
        res = json.loads(lines[-1]) if lines else {}
    except json.JSONDecodeError:
        res = {"ok": None, "raw": lines[-1][:300]}
    return p.returncode, res, prog, p.stderr


def rgb_of(path: Path, size=None) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if size:
        im = im.resize(size, Image.LANCZOS)
    return np.asarray(im)


# ---------------------------------------------------------------- GPU courtesy

def queues_busy() -> int:
    try:
        with urllib.request.urlopen(HEALTH, timeout=5) as r:
            d = json.loads(r.read())
        return int(d.get("queue", 0)) + int(d.get("repairQueue", 0)) + int((d.get("image3d") or {}).get("queue", 0))
    except Exception:  # noqa: BLE001 - API down: no production job can be running
        return 0


def take_lock(give_up_s: int = 1800) -> bool:
    deadline = time.time() + give_up_s
    while True:
        busy = queues_busy()
        if busy == 0:
            try:
                fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, f"test_upscale pid {os.getpid()} {time.ctime()}\n".encode())
                os.close(fd)
                return True
            except FileExistsError:
                pass
        if time.time() > deadline:
            return False
        info(f"GPU busy (production queue {busy}, lock {'held' if LOCK.exists() else 'free'}): retry in 30 s")
        time.sleep(30)


def release_lock() -> None:
    try:
        LOCK.unlink()
    except FileNotFoundError:
        pass


# ---------------------------------------------------------------- CPU part

def cpu_tests(tmp: Path) -> np.ndarray:
    # 1. validation through the CLI: exit 1 and one JSON line with the expected code
    Image.new("L", (8, 8)).save(tmp / "small.png")
    (tmp / "fake.png").write_text("not an image")
    Image.new("L", (5000, 4000)).save(tmp / "big.png")
    tiny = rgb_of(IMG_RELIEF)[300:348, 400:464]  # 64x48 crop
    Image.fromarray(tiny).save(tmp / "tiny.png")
    cases = [
        ("missing file", ["--in", str(tmp / "nope.png"), "--out", str(tmp / "o.png")], "bad_input"),
        ("not an image", ["--in", str(tmp / "fake.png"), "--out", str(tmp / "o.png")], "bad_format"),
        ("too small", ["--in", str(tmp / "small.png"), "--out", str(tmp / "o.png")], "too_small"),
        ("over 16 MP", ["--in", str(tmp / "big.png"), "--out", str(tmp / "o.png")], "too_large"),
        ("scale 3", ["--in", str(tmp / "tiny.png"), "--out", str(tmp / "o.png"), "--scale", "3"], "bad_args"),
        ("bad output type", ["--in", str(tmp / "tiny.png"), "--out", str(tmp / "o.gif")], "bad_args"),
        ("unknown flag", ["--in", str(tmp / "tiny.png"), "--frobnicate"], "bad_args"),
    ]
    for name, args, code in cases:
        rc, res, _, _ = cli(*args)
        check(f"validation: {name} -> {code}", rc == 1 and res.get("ok") is False and res.get("error") == code,
              f"exit {rc}, {res}")

    # 2. size planning: never above --max-side, uses the available ratio, x2 model when the ratio left is <= 2
    fixed = {
        (1024, 1024, 4, 4096): (4, (1024, 1024), (4096, 4096)),
        (1024, 768, 4, 2048): (2, (1024, 768), (2048, 1536)),
        (2000, 1500, 4, 4096): (4, (1024, 768), (4096, 3072)),
        (512, 384, 2, 4096): (2, (512, 384), (1024, 768)),
        (5000, 3000, 4, 4096): (None, (5000, 3000), (4096, 2458)),
    }
    bad = [f"{k} -> {U.plan(*k)}" for k, v in fixed.items() if U.plan(*k) != v]
    rnd = random.Random(1)
    for _ in range(3000):
        w, h, s, m = rnd.randint(16, 6000), rnd.randint(16, 6000), rnd.choice((2, 4)), rnd.randint(256, 8192)
        model, (iw, ih), (ow, oh) = U.plan(w, h, s, m)
        want = min(s * max(w, h), m)
        if max(ow, oh) > max(m, max(w, h) if model is None else 0) or (model and max(ow, oh) < want - 2 * model - 1):
            bad.append(f"{(w, h, s, m)} -> {(model, (iw, ih), (ow, oh))}")
    check("plan: output capped at --max-side, ratio used, x2 model when ratio <= 2", not bad, "; ".join(bad[:3]))

    # 3. tiles cover the image with >= 32 px overlap and never exceed the tile size; every pixel gets a real weight
    ok, why = True, ""
    for _ in range(500):
        n, tile = rnd.randint(17, 3000), rnd.choice((96, 128, 160, 256, 384, 512, 768))
        starts, t = U.tile_starts(n, tile, U.OVERLAP)
        cover, wmax = np.zeros(n, int), np.zeros(n)
        for s0 in starts:
            cover[s0:s0 + t] += 1
            wmax[s0:s0 + t] = np.maximum(wmax[s0:s0 + t], U.ramp(t, s0 > 0, s0 + t < n, U.OVERLAP))
        overl = [a + t - b for a, b in zip(starts, starts[1:])]
        if cover.min() < 1 or t > tile or wmax.min() < 0.49 or (overl and min(overl) < U.OVERLAP):
            ok, why = False, f"n={n} tile={tile} starts={starts} t={t} overlaps={overl} wmin={wmax.min():.3f}"
            break
    # two neighbours overlapping by exactly OVERLAP: the outer quarter of each is ignored and the weights sum to 1
    ov, t = U.OVERLAP * 4, 400
    a, b = U.ramp(t, False, True, ov), U.ramp(t, True, False, ov)
    s = a[t - ov:] + b[:ov]
    ok2 = np.allclose(s, 1, atol=1e-3) and a[-ov // 4:].max() < 1e-3 and b[:ov // 4].max() < 1e-3
    check("tiles: full cover, overlap >= 32 px, size <= tile", ok, why)
    check("blend: weights sum to 1 over the overlap, tile edges ignored", ok2, f"sum range {s.min():.4f}..{s.max():.4f}")

    # 4. CPU fallback (fp32), greyscale in -> greyscale out, through the CLI
    rc, res, prog, _ = cli("--in", str(tmp / "tiny.png"), "--out", str(tmp / "tiny_cpu.png"), "--scale", "2", "--device", "cpu")
    check("CPU run x2 64x48 -> 128x96", rc == 0 and res.get("device") == "cpu" and res.get("out_size") == [128, 96],
          f"{res.get('out_size')} in {res.get('seconds')} s")
    Image.fromarray(tiny).convert("L").save(tmp / "grey.png")
    rc, res, _, _ = cli("--in", str(tmp / "grey.png"), "--out", str(tmp / "grey_out.png"), "--device", "cpu")
    mode = Image.open(tmp / "grey_out.png").mode if rc == 0 else None
    check("greyscale stays greyscale (CPU x4)", rc == 0 and res.get("grey") is True and mode == "L"
          and res.get("out_size") == [256, 192], f"mode {mode}, {res.get('out_size')}")

    # 5. phone photos: EXIF orientation applied (64x48 stored, rotated 90 degrees -> 48x64), --face-safe flag, JPEG out
    exif = Image.Exif()
    exif[0x0112] = 6
    Image.fromarray(tiny).save(tmp / "rot.jpg", quality=95, exif=exif.tobytes())
    rc, res, _, _ = cli("--in", str(tmp / "rot.jpg"), "--out", str(tmp / "rot_out.jpg"), "--scale", "2", "--device", "cpu",
                        "--face-safe")
    size = list(Image.open(tmp / "rot_out.jpg").size) if rc == 0 else None
    check("EXIF rotation applied, --face-safe, JPEG output", rc == 0 and res.get("in_size") == [48, 64]
          and res.get("face_safe") is True and size == [96, 128], f"in {res.get('in_size')}, out file {size}")

    # 6. RGBA to JPEG: no alpha in JPEG, transparent areas flattened on white
    rgba = Image.open(IMG_DWARF).resize((64, 64), Image.LANCZOS)
    rgba.save(tmp / "rgba.png")
    rc, res, _, _ = cli("--in", str(tmp / "rgba.png"), "--out", str(tmp / "rgba_out.jpg"), "--scale", "2", "--device", "cpu")
    ok = rc == 0
    if ok:
        j = Image.open(tmp / "rgba_out.jpg")
        ok = j.mode == "RGB" and j.size == (128, 128) and min(j.getpixel((0, 0))) >= 245
    check("RGBA -> JPEG flattened on white", ok, f"{res.get('out_size')}")
    return np.asarray(Image.open(tmp / "tiny_cpu.png").convert("RGB")) if (tmp / "tiny_cpu.png").exists() else None


# ---------------------------------------------------------------- GPU part

def seam_lines(starts, t, scale):
    """Output coordinates (same on both axes for a square image) of the overlap bands: (start, end) per seam."""
    return [((b - U.PRE_PAD) * scale, (a + t - U.PRE_PAD) * scale) for a, b in zip(starts, starts[1:])]


def grad_ratio(img, ref, bands):
    """Largest ratio, inside the seam bands, between the per-column (and per-row) mean gradient of the tiled image and
    the single-tile reference. 1.0 = the seams add no edge; a visible seam shows up as a spike."""
    lt, lr = img.mean(axis=2), ref.mean(axis=2)
    worst = 0.0
    for axis in (0, 1):
        gt = np.abs(np.diff(lt, axis=1 - axis)).mean(axis=axis)
        gr = np.abs(np.diff(lr, axis=1 - axis)).mean(axis=axis)
        for lo, hi in bands:
            lo, hi = max(0, lo - 2), min(len(gt), hi + 2)
            worst = max(worst, float((gt[lo:hi] / np.maximum(gr[lo:hi], 0.5)).max()))
    return worst


def band_psnr(img, ref, bands):
    mask = np.zeros(img.shape[:2], bool)
    for lo, hi in bands:
        mask[lo:hi, :] = True
        mask[:, lo:hi] = True
    return psnr(img[mask], ref[mask])


def gpu_tests(tmp: Path, tiny_cpu) -> None:
    import torch

    if not torch.cuda.is_available():
        check("CUDA available", False, "no CUDA device: GPU tests skipped")
        return
    info(f"GPU {torch.cuda.get_device_name(0)}, free {torch.cuda.mem_get_info()[0] / 2**30:.1f} GB")

    # 5. timings and peak VRAM through the CLI (cold process, as the server runs it)
    Image.fromarray(rgb_of(IMG_RELIEF, (512, 384))).save(tmp / "in512.png")
    runs = (("512x384", tmp / "in512.png", [2048, 1536]), ("1024x1024", IMG_DRAGON, [4096, 4096]),
            ("512x384 again (warm)", tmp / "in512.png", [2048, 1536]))
    for i, (label, src, want) in enumerate(runs):
        out = tmp / f"out{i}_{label.split()[0]}.png"
        rc, res, prog, err = cli("--in", str(src), "--out", str(out), "--scale", "4")
        ok = rc == 0 and res.get("ok") is True and res.get("out_size") == want and res.get("device") == "cuda"
        mono = bool(prog) and all(0 <= a <= b <= 1 for a, b in zip(prog, prog[1:]))
        check(f"x4 {label} -> {want[0]}x{want[1]} on cuda", ok, f"{res if not ok else ''}{err[-300:] if not ok else ''}")
        check(f"x4 {label}: PROGRESS lines increase within 0..1, file written", mono and out.is_file()
              and list(Image.open(out).size) == want)
        info(f"x4 {label}: total {res.get('seconds')} s (timings {res.get('timings')}), peak VRAM "
             f"{res.get('vram_peak_mb')} MB, tile {res.get('tile')}, model {res.get('model')}, file "
             f"{out.stat().st_size / 2**20:.1f} MB" if out.is_file() else f"x4 {label}: no output")
        if ok:
            # statistics: the output brought back to the input size must look like the input (no colour shift)
            inp = rgb_of(Path(src))
            back = rgb_of(out, (inp.shape[1], inp.shape[0]))
            dmean = np.abs(back.reshape(-1, 3).mean(0) - inp.reshape(-1, 3).mean(0)).max()
            p = psnr(back, inp)
            check(f"x4 {label}: tones kept (mean shift {dmean:.2f}/255, PSNR downscaled vs input {p:.1f} dB)",
                  dmean < 1.5 and p > 32)

    dev = torch.device("cuda")
    net4 = U.load_model(4, dev, True)

    # 6. seams: 160 px tiles (4x4) vs one single tile; a naive hard-cut tiling is the control the metric must catch
    img = rgb_of(IMG_CASTLE, (512, 512))
    torch.cuda.reset_peak_memory_stats()
    t0 = time.perf_counter()
    tiled = U.run_tiles(net4, img, 4, 160, dev, True)
    t_tiled = time.perf_counter() - t0
    ref = U.run_tiles(net4, img, 4, 4096, dev, True)
    info(f"seam test: 512x512 x4 in 160 px tiles {t_tiled:.2f} s; single 532 px tile peak VRAM "
         f"{torch.cuda.max_memory_allocated() / 2**20:.0f} MB")
    tiled8 = tiled.transpose(1, 2, 0) * 255
    ref8 = ref.transpose(1, 2, 0) * 255
    starts, t = U.tile_starts(512 + 2 * U.PRE_PAD, 160, U.OVERLAP)
    bands = seam_lines(starts, t, 4)
    p_all, p_band, g_tiled = psnr(tiled8, ref8), band_psnr(tiled8, ref8, bands), grad_ratio(tiled8, ref8, bands)
    with torch.inference_mode():  # control: 128 px tiles, no overlap, no blending
        x = torch.from_numpy(img.astype(np.float32) / 255).permute(2, 0, 1)[None]
        naive = torch.zeros(3, 2048, 2048)
        for y0 in range(0, 512, 128):
            for x0 in range(0, 512, 128):
                y = net4(x[:, :, y0:y0 + 128, x0:x0 + 128].to(dev, torch.float16))
                naive[:, y0 * 4:(y0 + 128) * 4, x0 * 4:(x0 + 128) * 4] = y[0].float().clamp(0, 1).cpu()
    naive8 = naive.numpy().transpose(1, 2, 0) * 255
    cuts = [(c * 4 - 4, c * 4 + 4) for c in range(128, 512, 128)]
    p_naive, g_naive = band_psnr(naive8, ref8, cuts), grad_ratio(naive8, ref8, cuts)
    info(f"seams: blended {len(starts)}x{len(starts)} tiles vs single tile: PSNR {p_all:.1f} dB overall, "
         f"{p_band:.1f} dB in the overlap bands, gradient ratio {g_tiled:.2f}; naive tiles (control): "
         f"{p_naive:.1f} dB at the cuts, ratio {g_naive:.2f}")
    check("no tiling seams (overlap bands >= 40 dB vs single tile, gradient ratio <= 1.3)",
          p_band >= 40 and g_tiled <= 1.3, f"{p_band:.1f} dB, ratio {g_tiled:.2f}")
    check("seam metric catches real seams (naive tiling: ratio > 1.3 or bands < 40 dB)",
          g_naive > 1.3 or p_naive < 40, f"naive ratio {g_naive:.2f}, {p_naive:.1f} dB")

    # 7. fp16 on the GPU matches fp32 on the CPU
    if tiny_cpu is not None:
        rgb = rgb_of(Path(tmp / "tiny.png"))
        g, _, inf = U.upscale_image(rgb, None, scale=2, device="cuda")
        p = psnr(g, tiny_cpu)
        check(f"fp16 GPU vs fp32 CPU (x2 64x48): PSNR {p:.1f} dB >= 35", p >= 35 and inf["device"] == "cuda")

    # 8. alpha kept (RGBA x2 through the CLI)
    rc, res, _, _ = cli("--in", str(IMG_DWARF), "--out", str(tmp / "dwarf.png"), "--scale", "2")
    if check("RGBA x2 704 -> 1408 keeps alpha", rc == 0 and res.get("alpha") is True and res.get("out_size") == [1408, 1408],
             f"{res}" if rc else f"{res.get('seconds')} s"):
        out = Image.open(tmp / "dwarf.png")
        a_out = np.asarray(out.getchannel("A"), np.float32) if out.mode == "RGBA" else None
        a_ref = np.asarray(Image.open(IMG_DWARF).getchannel("A").resize((1408, 1408), Image.LANCZOS), np.float32)
        if a_out is None:
            check("alpha channel present in the file", False, f"mode {out.mode}")
        else:
            corr = float(np.corrcoef(a_out.ravel(), a_ref.ravel())[0, 1])
            corners = [a_out[0, 0], a_out[0, -1], a_out[-1, 0], a_out[-1, -1]]
            src_corners = np.asarray(Image.open(IMG_DWARF).getchannel("A"))[[0, 0, -1, -1], [0, -1, 0, -1]]
            check(f"alpha matches the source (corr {corr:.4f}, corners {corners} vs {list(src_corners)})",
                  corr > 0.99 and all(abs(c - s) <= 2 for c, s in zip(corners, src_corners)))

    # 9. --max-side: 1024 x4 capped at 2048 uses the x2 model on the full input
    big = rgb_of(IMG_DRAGON)
    o, _, inf = U.upscale_image(big, None, scale=4, max_side=2048)
    check("--max-side 2048 caps x4 of 1024 px at 2048 px with the x2 model",
          o.shape[:2] == (2048, 2048) and inf["model"] == "RealESRGAN_x2plus", f"{o.shape}, {inf['model']}")

    # 10. colour fix: the raw model output drifts in tone (brighter smooth areas), the corrected one does not
    crop = rgb_of(IMG_RELIEF)[200:456, 300:556]
    plain, _, _ = U.upscale_image(crop, None, scale=4)
    raw, _, _ = U.upscale_image(crop, None, scale=4, colour_fix=False)

    def shift(a):
        back = np.asarray(Image.fromarray(a).resize((256, 256), Image.LANCZOS), np.float64)
        return float(np.abs(back - crop).mean())

    check(f"colour fix keeps tones (mean abs error vs input {shift(plain):.2f} vs raw model {shift(raw):.2f})",
          shift(plain) < shift(raw))

    # 11. --face-safe stays closer to a plain resize than the GAN output, same size
    safe, _, _ = U.upscale_image(crop, None, scale=4, face_safe=True)
    lanczos = np.asarray(Image.fromarray(crop).resize((1024, 1024), Image.LANCZOS))
    d_plain, d_safe = psnr(plain, lanczos), psnr(safe, lanczos)
    check(f"--face-safe output closer to Lanczos ({d_safe:.1f} dB vs {d_plain:.1f} dB), same size",
          safe.shape == plain.shape == (1024, 1024, 3) and d_safe > d_plain + 3)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cpu-only", action="store_true")
    ap.add_argument("--no-lock", action="store_true", help="skip the queue check and lock (only if you hold it)")
    ap.add_argument("--keep", action="store_true", help="keep the temporary outputs")
    args = ap.parse_args()
    base = Path(r"E:\SplitSTL\tmp") if Path(r"E:\SplitSTL\tmp").is_dir() else None
    tmp = Path(tempfile.mkdtemp(prefix="upscale-test-", dir=base))
    t0 = time.time()
    try:
        tiny_cpu = cpu_tests(tmp)
        if not args.cpu_only:
            if not args.no_lock and not take_lock():
                check("GPU lock", False, "production queue busy or lock held for 30 min")
            else:
                try:
                    gpu_tests(tmp, tiny_cpu)
                finally:
                    if not args.no_lock:
                        release_lock()
    finally:
        if args.keep:
            info(f"outputs kept in {tmp}")
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    print(f"{'ALL PASS' if not failures else f'{len(failures)} FAILED: ' + ', '.join(failures)} ({time.time() - t0:.0f} s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
