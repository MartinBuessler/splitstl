"""Downloads the text -> image model used by "Text to 3D" into E:\SplitSTL\models (not the shared ComfyUI folder).

SDXL base 1.0 (Stability AI, CreativeML OpenRAIL++-M: commercial use allowed, use restrictions passed on in the
terms of sale) with the fp16-fix VAE (madebyollin, MIT). Only the fp16 weights are fetched (about 7 GB).
usage: python gpu/download_models.py [target_dir]
"""
import sys
from pathlib import Path

from huggingface_hub import snapshot_download

target = Path(sys.argv[1] if len(sys.argv) > 1 else r"E:\SplitSTL\models")
sdxl = snapshot_download(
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
print("ok", sdxl, vae)
