#!/usr/bin/env python3
"""SplitSTL AI tracing: an image redrawn as clean, editable SVG by Baidu's Unlimited SVG on the GPU.

The logo → 3D page traces images in the visitor's browser with VTracer (free). This paid option runs Unlimited SVG
(github.com/baidu/Unlimited-SVG, released 1 Dec 2026): a 3 B-parameter mixture-of-experts model (0.5 B active) built
on DeepSeek-OCR that reads the image and *writes* the SVG, so text stays text, straight lines stay straight and
JPEG noise, paper grain and shadows of a scanned drawing are not traced. The page renders the returned SVG and
builds the relief, cookie cutter or stamp from it with its usual code; the SVG itself is offered as a download.

Licences: code and weights **MIT** (Baidu, LICENSE in the model repository and the model card), base model DeepSeek-OCR
MIT. Training data not published (see docs/LICENSES.md).

Weights: the official repository at a pinned revision in E:\\SplitSTL\\models\\unlimited-svg (SPLITSTL_MODELS overrides
the parent folder), weight file checked by sha256 (--download fetches it). The repository's own modelling code
(trust_remote_code, read on 7 Dec 2026: no network or file access besides its output folder) is loaded from that folder,
offline. Python: E:\\SplitSTL\\venv-svg (Python 3.12, torch 2.6.0 cu124, transformers 4.46.3, the versions Baidu pins).

usage:
  python svgtrace.py --in image.png --out trace.svg [--kind drawing|photo] [--max-tokens 30000] [--max-pixels 40000000]
  python svgtrace.py --probe          # {"cuda": .., "weights": true|false, "code": true|false}
  python svgtrace.py --download       # fetches the weight file at the pinned revision and checks its sha256

stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line
  {"ok": true, "out": .., "in_size": [w, h], "tokens": n, "elements": n, "seconds": s, "vram_mb": n, ...}
  or {"ok": false, "error": "<code>", "detail": ".."} with exit code 1.
error codes: bad_args, bad_input, too_large, too_small, model_missing, model_mismatch, no_cuda, out_of_memory,
             incomplete_svg, trace_failed
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import warnings
from pathlib import Path
from xml.etree import ElementTree as ET

T_START = time.perf_counter()

MODELS_ROOT = Path(os.environ.get("SPLITSTL_MODELS", r"E:\SplitSTL\models"))
MODEL_DIR = MODELS_ROOT / "unlimited-svg"
REPO, REVISION = "baidu/Unlimited-SVG", "b639846504cd82058351bd2db65da17c4a848b6c"
WEIGHTS = "model-00001-of-000001.safetensors"
WEIGHTS_SHA = "50b172bc0f6537cb5c941f3fd0e449e0a96758f2dafde79d42799c648f818cdc"
WEIGHTS_SIZE = 6_672_547_088
CODE_FILES = ["config.json", "configuration_deepseek_v2.py", "conversation.py", "deepencoder.py",
              "modeling_deepseekv2.py", "modeling_unlimitedsvg.py", "tokenizer.json", "tokenizer_config.json",
              "special_tokens_map.json", "processor_config.json"]
CANVAS = 2048  # the model sees every image padded to 2048 × 2048 (no tiling), as in Baidu's infer_hf.py
# Typical output length, used for the progress bar only (a detailed drawing often needs over 10 000 tokens).
TYPICAL_TOKENS = 9000

SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
# Default namespace on output (never ns0:svg, which browsers would not take for an <svg> root).
ET.register_namespace("", SVG_NS)
ET.register_namespace("xlink", XLINK_NS)


class ToolError(Exception):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code, self.detail = code, detail


def progress(f: float, stage: str) -> None:
    print(f"PROGRESS {max(0.0, min(1.0, f)):.3f} {stage}", flush=True)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 24), b""):
            h.update(block)
    return h.hexdigest()


def weights_ok(check_hash: bool = False) -> bool:
    p = MODEL_DIR / WEIGHTS
    if not p.is_file() or p.stat().st_size != WEIGHTS_SIZE:
        return False
    return sha256(p) == WEIGHTS_SHA if check_hash else True


def code_ok() -> bool:
    return all((MODEL_DIR / f).is_file() for f in CODE_FILES)


def download() -> str:
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    from huggingface_hub import hf_hub_download, snapshot_download

    snapshot_download(REPO, revision=REVISION, local_dir=MODEL_DIR,
                      allow_patterns=["*.py", "*.json", "README.md", "LICENSE"])
    hf_hub_download(REPO, WEIGHTS, revision=REVISION, local_dir=MODEL_DIR)
    if not weights_ok(check_hash=True):
        raise ToolError("model_mismatch", "sha256 of the weight file does not match the pinned revision")
    return str(MODEL_DIR / WEIGHTS)


def probe() -> dict:
    out = {"weights": weights_ok(), "code": code_ok(), "model_dir": str(MODEL_DIR)}
    try:
        import torch

        out["cuda"] = torch.cuda.is_available()
        out["torch"] = torch.__version__
        if out["cuda"]:
            out["gpu"] = torch.cuda.get_device_name(0)
    except Exception as exc:  # noqa: BLE001
        out["cuda"] = False
        out["detail"] = f"{type(exc).__name__}: {exc}"
    return out


# ---------------------------------------------------------------------------------------------------------- image

def prepare(src: Path, dst: Path, max_pixels: int) -> tuple[int, int]:
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = max_pixels
    try:
        with Image.open(src) as im:
            w, h = im.size
            if w * h > max_pixels:
                raise ToolError("too_large", f"{w}x{h}")
            if min(w, h) < 16:
                raise ToolError("too_small", f"{w}x{h}")
            im = ImageOps.exif_transpose(im)
            # Transparent pixels on white, so a transparent logo does not turn black.
            if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:
                rgba = im.convert("RGBA")
                flat = Image.new("RGB", rgba.size, (255, 255, 255))
                flat.paste(rgba, mask=rgba.getchannel("A"))
                im = flat
            else:
                im = im.convert("RGB")
            size = im.size
            ImageOps.pad(im, (CANVAS, CANVAS), method=Image.Resampling.BICUBIC, color=(127, 127, 127)).save(dst)
            return size
    except ToolError:
        raise
    except Image.DecompressionBombError as exc:
        raise ToolError("too_large", str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise ToolError("bad_input", f"{type(exc).__name__}: {exc}") from exc


# ---------------------------------------------------------------------------------------------------------- SVG

_URL_ATTRS = {"href", f"{{{XLINK_NS}}}href", "src"}
_DROP_TAGS = {"script", "foreignObject", "iframe", "object", "embed", "audio", "video", "animate", "set",
              "animateTransform", "animateMotion", "handler", "listener"}


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def sanitize(svg: str) -> tuple[str, int]:
    """Parses the model's SVG and keeps drawing only: no scripts, event handlers, foreign content, external links or
    CSS imports. The file is downloaded and opened by customers, so it must be inert. Returns (svg, element count)."""
    ET.register_namespace("", SVG_NS)
    ET.register_namespace("xlink", XLINK_NS)
    try:
        root = ET.fromstring(svg)
    except ET.ParseError as exc:
        raise ToolError("incomplete_svg", f"not well-formed: {exc}") from exc
    if _local(root.tag) != "svg":
        raise ToolError("incomplete_svg", "root is not <svg>")
    count = 0
    stack = [root]
    while stack:
        el = stack.pop()
        for child in list(el):
            if _local(child.tag) in _DROP_TAGS:
                el.remove(child)
                continue
            stack.append(child)
        count += 1
        for name in list(el.attrib):
            value = el.attrib[name]
            low = _local(name).lower()
            if low.startswith("on"):
                del el.attrib[name]
            elif name in _URL_ATTRS and not (value.startswith("#") or value.startswith("data:image/")):
                del el.attrib[name]
            elif "url(" in value and re.search(r"url\(\s*['\"]?(?!#)", value):
                del el.attrib[name]
        if _local(el.tag) == "style" and el.text:
            el.text = re.sub(r"@import[^;]*;?", "", el.text)
            el.text = re.sub(r"url\(\s*['\"]?(?!#)[^)]*\)", "none", el.text)
    if "xmlns" not in svg[:200] and not root.tag.startswith("{"):
        root.set("xmlns", SVG_NS)
    return ET.tostring(root, encoding="unicode"), count


def crop_to_image(svg: str, in_size: tuple[int, int]) -> str:
    """The model draws on the padded CANVAS × CANVAS square (viewBox 0 0 1024 1024 in practice). Narrows the viewBox to
    the part where the image itself sits, so the SVG has the image's proportions and no empty bands."""
    root = ET.fromstring(svg)
    try:
        x0, y0, vw, vh = (float(v) for v in re.split(r"[\s,]+", root.get("viewBox", "").strip()))
    except ValueError:
        return svg
    w, h = in_size
    if vw <= 0 or vh <= 0 or abs(vw - vh) > 0.02 * vw or w == h:
        return svg
    s = CANVAS / max(w, h)
    cw, ch = w * s, h * s
    k = vw / CANVAS
    nx, ny = x0 + (CANVAS - cw) / 2 * k, y0 + (CANVAS - ch) / 2 * k
    nw, nh = cw * k, ch * k
    root.set("viewBox", f"{nx:.2f} {ny:.2f} {nw:.2f} {nh:.2f}")
    root.set("width", f"{nw:.0f}")
    root.set("height", f"{nh:.0f}")
    return ET.tostring(root, encoding="unicode")


# ---------------------------------------------------------------------------------------------------------- model

def trace(inp: Path, out: Path, kind: str, max_tokens: int, max_pixels: int) -> dict:
    progress(0.02, "loading")
    if not code_ok():
        raise ToolError("model_missing", f"model code not found in {MODEL_DIR}")
    if not weights_ok():
        raise ToolError("model_missing", f"{WEIGHTS} missing or of the wrong size in {MODEL_DIR}")

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    warnings.filterwarnings("ignore")
    import torch
    from safetensors import safe_open
    from safetensors.torch import load_file
    from transformers import AutoModel, AutoTokenizer, StoppingCriteria, StoppingCriteriaList

    if not torch.cuda.is_available():
        raise ToolError("no_cuda", "the model's inference code runs on CUDA only")

    with tempfile.TemporaryDirectory(prefix="svgtrace-") as tmp:
        prepared = Path(tmp) / "input.png"
        in_size = prepare(inp, prepared, max_pixels)
        progress(0.05, "loading")

        # The model's code prints shapes and stats: keep stdout for the PROGRESS / JSON contract.
        with contextlib.redirect_stdout(sys.stderr):
            tokenizer = AutoTokenizer.from_pretrained(str(MODEL_DIR), trust_remote_code=True, local_files_only=True)
            options: dict = {"low_cpu_mem_usage": True}
            with safe_open(str(MODEL_DIR / WEIGHTS), framework="pt", device="cpu") as shard:
                metadata = shard.metadata()
            if metadata is None:  # as in Baidu's infer_hf.py: a file without metadata is loaded as a state dict
                options = {"low_cpu_mem_usage": False, "state_dict": load_file(str(MODEL_DIR / WEIGHTS))}
            model = AutoModel.from_pretrained(
                str(MODEL_DIR), trust_remote_code=True, local_files_only=True, use_safetensors=True,
                torch_dtype=torch.bfloat16, attn_implementation="eager", **options,
            ).eval().cuda()
        options = {}
        load_s = time.perf_counter() - T_START
        progress(0.15, "tracing")

        class Progress(StoppingCriteria):
            def __init__(self, start: int):
                self.start, self.last = start, 0.0

            def __call__(self, input_ids, scores, **kwargs):  # noqa: ANN001
                n = input_ids.shape[1] - self.start
                now = time.perf_counter()
                if now - self.last > 2:
                    self.last = now
                    # Asymptotic: never reaches 1 on long drawings, never stops moving.
                    progress(0.15 + 0.8 * (1 - 1 / (1 + n / TYPICAL_TOKENS)), "tracing")
                return False

        stats = {"tokens": 0}
        original_generate = model.generate

        def generate(*args, **kwargs):
            kwargs.pop("temperature", None)
            input_ids = args[0] if args else kwargs.get("input_ids")
            kwargs.update(max_new_tokens=max_tokens, no_repeat_ngram_size=0, repetition_penalty=1,
                          stopping_criteria=StoppingCriteriaList([Progress(input_ids.shape[1])]))
            if kind == "photo":  # Baidu: 0.5–0.8 for natural images, else the output can loop
                kwargs.update(do_sample=True, temperature=0.6, top_p=0.95)
            else:  # drawings, plans, logos, text: greedy (0–0.3 recommended)
                kwargs.update(do_sample=False)
            ids = original_generate(*args, **kwargs)
            stats["tokens"] = int(ids.shape[1] - input_ids.shape[1])
            return ids

        model.generate = generate
        t0 = time.perf_counter()
        try:
            with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
                raw = model.infer(tokenizer, prompt="<image> SVG:", image_file=str(prepared), output_path=tmp,
                                  base_size=CANVAS, image_size=CANVAS, crop_mode=False, eval_mode=True)
        except torch.cuda.OutOfMemoryError as exc:
            raise ToolError("out_of_memory", str(exc)[:300]) from exc
        gen_s = time.perf_counter() - t0

    progress(0.97, "saving")
    match = re.search(r"<svg\b.*?</svg>", raw or "", re.DOTALL)
    if match is None:
        detail = f"{stats['tokens']} tokens, " + ("hit the token limit" if stats["tokens"] >= max_tokens else "no <svg>")
        raise ToolError("incomplete_svg", detail)
    svg, elements = sanitize(match.group())
    svg = crop_to_image(svg, in_size)
    out.write_text(svg, encoding="utf-8")
    vram = int(torch.cuda.max_memory_allocated() / 2**20)
    return {
        "ok": True, "out": str(out), "in_size": list(in_size), "kind": kind, "tokens": stats["tokens"],
        "elements": elements, "bytes": len(svg.encode("utf-8")), "load_seconds": round(load_s, 1),
        "trace_seconds": round(gen_s, 1), "tokens_per_second": round(stats["tokens"] / max(gen_s, 1e-3), 1),
        "seconds": round(time.perf_counter() - T_START, 1), "device": "cuda", "vram_mb": vram,
        "model": f"{REPO}@{REVISION[:7]}",
    }


class _Parser(argparse.ArgumentParser):
    def error(self, message):  # noqa: ANN001
        raise ToolError("bad_args", message)


def main(argv=None) -> int:
    ap = _Parser(description="Image → SVG with Unlimited SVG (GPU)")
    ap.add_argument("--in", dest="inp")
    ap.add_argument("--out")
    ap.add_argument("--kind", default="drawing", choices=["drawing", "photo"])
    ap.add_argument("--max-tokens", type=int, default=30000)
    ap.add_argument("--max-pixels", type=int, default=40_000_000)
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--download", action="store_true")
    try:
        a = ap.parse_args(argv)
        if a.probe:
            print(json.dumps(probe()), flush=True)
            return 0
        if a.download:
            print(json.dumps({"ok": True, "weights": download()}), flush=True)
            return 0
        if not a.inp or not a.out:
            raise ToolError("bad_args", "--in and --out are required")
        inp, out = Path(a.inp), Path(a.out)
        if not inp.is_file():
            raise ToolError("bad_input", "input file not found")
        result = trace(inp, out, a.kind, max(500, min(32000, a.max_tokens)), a.max_pixels)
        progress(1, "done")
        print(json.dumps(result), flush=True)
        return 0
    except ToolError as exc:
        print(json.dumps({"ok": False, "error": exc.code, "detail": exc.detail}), flush=True)
        return 1
    except Exception as exc:  # noqa: BLE001
        code = "out_of_memory" if "out of memory" in str(exc).lower() else "trace_failed"
        print(json.dumps({"ok": False, "error": code, "detail": f"{type(exc).__name__}: {str(exc)[:500]}"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
