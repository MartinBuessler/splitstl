"""Downloads the text -> image models used by "Text to 3D" (not into the shared ComfyUI folder).

sdxl   SDXL base 1.0 (Stability AI, CreativeML OpenRAIL++-M: commercial use allowed, use restrictions passed on in the
       terms of sale) with the fp16-fix VAE (madebyollin, MIT). Only the fp16 weights are fetched (about 7 GB), into
       E:\\SplitSTL\\models by default.
zimage Z-Image-Turbo (Tongyi-MAI, Apache 2.0), about 20.6 GB, into <target>\\z-image-turbo (default
       E:\\SplitSTL\\models). The official repository stores the transformer in fp32 (24.6 GB); only its
       config is taken from there, with the text encoder (Qwen3-4B, bf16), tokenizer, scheduler and VAE, and the
       transformer weights come as one bf16 file from Comfy-Org/Z-Image-Turbo (Apache 2.0, the same weights cast to
       bf16), loaded with ZImageTransformer2DModel.from_single_file. Revisions pinned, sha256 checked.
usage: python gpu/download_models.py [sdxl|zimage] [target_dir]
       (with the Python of E:\\SplitSTL\\venv-qwen or the engine's venv311: huggingface_hub)
"""
import hashlib
import os
import sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
from huggingface_hub import hf_hub_download, snapshot_download  # noqa: E402

ZIMAGE_REPO, ZIMAGE_REV = "Tongyi-MAI/Z-Image-Turbo", "f332072aa78be7aecdf3ee76d5c247082da564a6"
ZIMAGE_BF16_REPO, ZIMAGE_BF16_REV = "Comfy-Org/Z-Image-Turbo", "6fc90a3b1b653e935a0d175e260736de25b84df5"
ZIMAGE_BF16_FILE = "split_files/diffusion_models/z_image_turbo_bf16.safetensors"
ZIMAGE_SHA256 = {
    "text_encoder/model-00001-of-00003.safetensors": "328a91d3122359d5547f9d79521205bc0a46e1f79a792dfe650e99fc2d651223",
    "text_encoder/model-00002-of-00003.safetensors": "6cd087b316306a68c562436b5492edbcf6e16c6dba3a1308279caa5a58e21ca5",
    "text_encoder/model-00003-of-00003.safetensors": "7ca841ee75b9c61267c0c6148fd8d096d3d21b6d3e161256a9b878154f91fc52",
    "vae/diffusion_pytorch_model.safetensors": "f5b59a26851551b67ae1fe58d32e76486e1e812def4696a4bea97f16604d40a3",
    "tokenizer/tokenizer.json": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
    ZIMAGE_BF16_FILE: "2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6",
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 24), b""):
            h.update(block)
    return h.hexdigest()


def sdxl(target: Path) -> None:
    base = snapshot_download(
        "stabilityai/stable-diffusion-xl-base-1.0",
        local_dir=target / "sdxl-base-1.0",
        allow_patterns=[
            "model_index.json", "scheduler/*", "tokenizer/*", "tokenizer_2/*", "LICENSE.md",
            "text_encoder/config.json", "text_encoder/model.fp16.safetensors",
            "text_encoder_2/config.json", "text_encoder_2/model.fp16.safetensors",
            "unet/config.json", "unet/diffusion_pytorch_model.fp16.safetensors",
            "vae/config.json",
        ],
    )
    vae = snapshot_download("madebyollin/sdxl-vae-fp16-fix", local_dir=target / "sdxl-vae-fp16-fix",
                            allow_patterns=["config.json", "diffusion_pytorch_model.safetensors", "README.md"])
    print("ok", base, vae)


def zimage(target: Path) -> None:
    root = target / "z-image-turbo"
    snapshot_download(
        ZIMAGE_REPO, revision=ZIMAGE_REV, local_dir=root,
        allow_patterns=["model_index.json", "README.md", "scheduler/*", "text_encoder/*", "tokenizer/*", "vae/*",
                        "transformer/config.json"],
    )
    hf_hub_download(ZIMAGE_BF16_REPO, ZIMAGE_BF16_FILE, revision=ZIMAGE_BF16_REV, local_dir=root)
    bad = [f for f, want in ZIMAGE_SHA256.items() if sha256(root / f) != want]
    if bad:
        raise SystemExit(f"sha256 mismatch: {bad}")
    print("ok", root)


if __name__ == "__main__":
    args = sys.argv[1:]
    which = args.pop(0) if args and args[0] in ("sdxl", "zimage") else "sdxl"
    (sdxl if which == "sdxl" else zimage)(Path(args[0] if args else r"E:\SplitSTL\models"))
