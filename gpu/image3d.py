"""Image (or text) -> printable 3D figure on this PC's GPU.

Reuses the Portrait_CNC_IA_project engine as is: TRELLIS.2 (Microsoft, MIT) driven through the local
ComfyUI, then that project's clean-up (largest bodies kept, upright orientation, GPU signed-distance
remesh) to get one watertight solid. Run with the engine's Python (E:\\PortraitChessCNC\\venv311).

Modes:
  figure (default)  the photo as it is
  gift              same, "high" quality (the base and the name are added in the browser)
  text              --prompt-file: Z-Image-Turbo (or Stable Diffusion XL) first draws the figure, then TRELLIS.2 sculpts it
  --colors N        also a multicolour 3MF for AMS / MMU (N filaments), colours read from TRELLIS.2's voxels

usage: image3d.py IMAGE OUT_DIR [--quality quick|standard|high] [--size MM] [--seed N] [--colors N] [--prompt-file F]
                  [--draw-only]   (text mode: save the drawing as IMAGE and stop; for tests)
stdout: "PROGRESS <0..1> <stage>" lines, then one JSON line {"ok": true, ...} or {"ok": false, "error": ...}.
"""
from __future__ import annotations

import argparse
import gc
import json
import os
import sys
import threading
import time
from pathlib import Path

_ENGINE_DEFAULTS = [Path(r"E:\Coding\Legacy\Portrait_CNC_IA_project")]
ENGINE_DIR = Path(os.environ.get("IMAGE3D_ENGINE_DIR") or next((d for d in _ENGINE_DEFAULTS if d.exists()), _ENGINE_DEFAULTS[0]))
MODELS_DIR = Path(os.environ.get("SPLITSTL_MODELS", r"E:\SplitSTL\models"))
sys.path.insert(0, str(ENGINE_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402
import requests  # noqa: E402
import trimesh  # noqa: E402

from app import chess_geometry as cg  # noqa: E402
from app import config as pcfg  # noqa: E402
from app import engine  # noqa: E402
from paint3mf import quantize, write_painted_3mf  # noqa: E402

# Licence guard: SplitSTL submits its own TRELLIS.2 workflows and refuses any other node. Geometry: no texture bake (so no
# nvdiffrast) and no MeshLib hole filling (non-commercial; our voxel remesh closes the holes). Colour: the texture latents
# are sampled on the vertices with CuMesh + FlexGEMM (MIT), the bake_on_vertices branch that never reaches nvdiffrast.
WORKFLOWS = Path(__file__).with_name("workflows")
ALLOWED_NODES = {
    "Trellis2LoadImageWithTransparency", "Trellis2PreProcessImage", "Trellis2LoadModel", "Trellis2ImageCondGenerator",
    "Trellis2SparseGenerator", "Trellis2ShapeGenerator", "Trellis2ShapeCascadeGenerator", "Trellis2DecodeLatents",
    "Trellis2FillHolesWithCuMesh", "Trellis2ReconstructMeshWithQuad", "Trellis2SimplifyMesh",
    "Trellis2MeshWithVoxelToTrimesh", "Trellis2ExportMesh", "PrimitiveInt", "PrimitiveString",
    "Trellis2TexSlatGenerator", "Trellis2UnWrapAndRasterizer",
}
pcfg.ENGINES["splitstl"] = {**pcfg.ENGINES["trellis2"], "template": WORKFLOWS / "trellis2-geometry.json"}
pcfg.ENGINES["splitstl-color"] = {**pcfg.ENGINES["trellis2"], "template": WORKFLOWS / "trellis2-color.json"}
_submit = engine._submit


# Background removal is done here, with a named model, instead of by rembg's default inside the ComfyUI node:
# - licence: newer rembg releases default to RMBG-2.0 (CC BY-NC); see the guard in scripts/licence-guard.mjs;
# - quality: U²-Net (the 2.0.76 default) drops thin parts (a dragon's wings) and keeps shadow halos.
# BiRefNet (Zheng et al. 2024, MIT; ONNX exports from rembg's releases, md5-checked by rembg) on the CPU, ~12 s for
# the lite version (Swin-T). When it can't run, the node's own removal stays on (guarded default, U²-Net).
CUTOUT_MODEL = os.environ.get("IMAGE3D_CUTOUT_MODEL", "birefnet-general-lite")
CUTOUT_ALLOWED = {"birefnet-general-lite", "birefnet-general", "isnet-general-use", "u2net"}
_cutout = {"done": False, "model": None}


def cut_out(src: Path, work: Path) -> Path:
    """The image the workflow should load: src when it already has its own transparency, else an RGBA PNG cut out
    with CUTOUT_MODEL. On any failure (or an implausible mask) src, with the node's own removal left on."""
    from PIL import Image

    try:
        im = Image.open(src)
        im.load()
        if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:
            alpha = np.asarray(im.convert("RGBA"))[:, :, 3]
            if (alpha < 250).mean() > 0.02:
                _cutout.update(done=True, model="own alpha")
                return src
        if CUTOUT_MODEL not in CUTOUT_ALLOWED:
            raise ValueError(f"cut-out model {CUTOUT_MODEL} is not on the licence allowlist")
        from rembg import new_session, remove

        cut = remove(im.convert("RGB"), session=new_session(CUTOUT_MODEL))
        cover = float((np.asarray(cut)[:, :, 3] > 128).mean())
        if not 0.01 < cover < 0.98:
            raise ValueError(f"implausible mask ({cover:.1%} of the picture)")
        dst = work / "cutout.png"
        cut.save(dst)
        _cutout.update(done=True, model=CUTOUT_MODEL)
        return dst
    except Exception as exc:  # noqa: BLE001 - the node's own background removal is the fallback
        print(f"cut-out skipped: {type(exc).__name__}: {str(exc)[:200]}", file=sys.stderr, flush=True)
        return src


def guarded_submit(prompt: dict, client_id: str) -> str:
    if _cutout["done"]:
        # The picture is already cut out: the preprocessing node only crops and pads it.
        for n in prompt.values():
            if n.get("class_type") == "Trellis2PreProcessImage":
                n["inputs"]["remove_background"] = False
    extra = sorted({n.get("class_type", "?") for n in prompt.values()} - ALLOWED_NODES)
    # The unwrap node bakes textures with nvdiffrast unless it samples colours on the vertices.
    bakes = [k for k, n in prompt.items() if n.get("class_type") == "Trellis2UnWrapAndRasterizer" and n.get("inputs", {}).get("bake_on_vertices") is not True]
    if extra or bakes:
        raise engine.EngineError(f"licence guard: not allowed in the paid workflow: {', '.join(extra + ['texture bake'] * bool(bakes))}")
    return _submit(prompt, client_id)


engine._submit = guarded_submit

QUALITY = {
    # TRELLIS steps / guidance / resolution, and the remesh density
    # quick: fewer steps at 1024 (the Trellis2 cascade node only accepts 1024 or 1536 since its December update)
    "quick": ({"steps": 8, "guidance": 5.0, "resolution": 1024}, 220, 120_000),
    "standard": ({"steps": 12, "guidance": 7.5, "resolution": 1024}, 320, 200_000),
    "high": ({"steps": 25, "guidance": 9.0, "resolution": 1024}, 400, 300_000),
}
PROMPT_STYLE = ("{p}, a single collectible figurine painted in vivid colours, full body, centered, standing on the ground, "
                "plain light grey background, soft studio light, clean silhouette, sharp details, product photo")
NEGATIVE = "multiple objects, text, watermark, frame, cropped, cut off, background scenery, blurry, low quality, nsfw, nude"

# Text -> image: Z-Image-Turbo (Tongyi-MAI, Apache 2.0, with the Qwen3-4B text encoder, Apache 2.0), 8 steps without
# guidance, when its files are in MODELS_DIR (gpu/download_models.py zimage); else, or if it fails, SDXL as before
# (CreativeML OpenRAIL++-M, whose use restrictions the terms of sale pass on). IMAGE3D_TEXT_MODEL=sdxl forces SDXL.
ZIMAGE_DIR = MODELS_DIR / "z-image-turbo"
ZIMAGE_WEIGHTS = ZIMAGE_DIR / "split_files" / "diffusion_models" / "z_image_turbo_bf16.safetensors"
TEXT_MODEL = os.environ.get("IMAGE3D_TEXT_MODEL") or (
    "zimage" if ZIMAGE_WEIGHTS.exists() and (ZIMAGE_DIR / "model_index.json").exists() else "sdxl")
# Z-Image follows long instructions and has no negative prompt at guidance 0: the exclusions are said in the prompt.
ZIMAGE_STYLE = ("{p}. A single collectible figurine painted in vivid colours, full body, centered, standing on the ground, "
                "plain light grey background, soft studio light, clean silhouette, sharp details, product photo. "
                "Only this one object: no text, no frame, no scenery, nothing cropped.")
ZIMAGE_STEPS = 9  # Tongyi's setting for Turbo: 9 scheduler steps = 8 model evaluations


_last = {"f": 0.0}


def progress(f: float, stage: str) -> None:
    # Never go backwards: the engine's own estimate and the clock below both report.
    if f < _last["f"]:
        return
    _last["f"] = f
    print(f"PROGRESS {f:.3f} {stage}", flush=True)


def clock_progress(lo: float, hi: float, seconds: float) -> threading.Event:
    """ComfyUI reports progress unevenly (it can sit at one value for minutes): advance with the clock towards 95 % of
    the expected duration, never past what the engine reports. Returns an event that stops it."""
    stop = threading.Event()
    t0 = time.time()

    def run():
        while not stop.wait(3):
            progress(lo + (hi - lo) * min(0.95, (time.time() - t0) / seconds), "generating")

    threading.Thread(target=run, daemon=True).start()
    return stop


def free_vram() -> None:
    """Unload TRELLIS from ComfyUI so the GPU is free for repairs and other jobs."""
    try:
        requests.post(f"{pcfg.COMFY_URL}/free", json={"unload_models": True, "free_memory": True}, timeout=20)
    except Exception:
        pass


def text_to_image(prompt: str, out_png: Path, seed: int | None) -> str:
    """Draws the figure on a plain background, then leaves the GPU. Returns the model that drew it."""
    # TRELLIS may still sit in ComfyUI's VRAM: unload it first.
    free_vram()
    if TEXT_MODEL == "zimage":
        try:
            return _zimage(prompt, out_png, seed)
        except Exception as exc:  # noqa: BLE001 - SDXL still draws the figure
            print(f"Z-Image failed, SDXL instead: {type(exc).__name__}: {str(exc)[:300]}", file=sys.stderr, flush=True)
            _release()
    _sdxl(prompt, out_png, seed)
    return "sdxl"


def _release() -> None:
    import torch

    gc.collect()
    torch.cuda.empty_cache()


def _zimage(prompt: str, out_png: Path, seed: int | None) -> str:
    """Z-Image-Turbo. The bf16 transformer (12.3 GB) and text encoder (8 GB) don't fit next to other programs, so with
    less than 15 GB free the weights stay in RAM and stream to the GPU layer by layer, overlapped with the compute
    (diffusers group offloading); with more, each model moves to the GPU in turn."""
    import torch

    os.environ["HF_HUB_OFFLINE"] = "1"  # everything is local; never reach the Hub from a job
    from diffusers import ZImagePipeline, ZImageTransformer2DModel
    from diffusers.hooks import apply_group_offloading

    transformer = ZImageTransformer2DModel.from_single_file(str(ZIMAGE_WEIGHTS), config=str(ZIMAGE_DIR),
                                                            subfolder="transformer", torch_dtype=torch.bfloat16)
    pipe = ZImagePipeline.from_pretrained(ZIMAGE_DIR, transformer=transformer, torch_dtype=torch.bfloat16)
    free_bytes, _ = torch.cuda.mem_get_info()
    cuda, cpu = torch.device("cuda"), torch.device("cpu")
    if free_bytes > 15 * 1024**3:
        pipe.enable_model_cpu_offload()
        how = "model offload"
    else:
        pipe.transformer.enable_group_offload(onload_device=cuda, offload_device=cpu, offload_type="leaf_level",
                                              use_stream=True)
        apply_group_offloading(pipe.text_encoder, onload_device=cuda, offload_device=cpu, offload_type="leaf_level",
                               use_stream=True)
        pipe.vae.to(cuda)
        how = "group offload"
    debug_info["zimage"] = {"offload": how, "free_mb": round(free_bytes / 2**20)}
    gen = torch.Generator("cuda").manual_seed(seed) if seed is not None else None
    image = pipe(prompt=ZIMAGE_STYLE.format(p=prompt), num_inference_steps=ZIMAGE_STEPS, guidance_scale=0.0,
                 width=1024, height=1024, generator=gen,
                 callback_on_step_end=lambda p, i, t, kw: (progress(0.02 + 0.13 * (i + 1) / ZIMAGE_STEPS, "drawing"), kw)[1]
                 ).images[0]
    image.save(out_png)
    del pipe, transformer
    _release()
    return "z-image-turbo"


debug_info: dict = {}


def _sdxl(prompt: str, out_png: Path, seed: int | None) -> None:
    """Stable Diffusion XL (CreativeML OpenRAIL++-M). Other programs can hold memory too, so with less than 10 GB free
    the pipeline keeps only the active part on the GPU (slower, same result)."""
    import torch
    from diffusers import AutoencoderKL, StableDiffusionXLPipeline

    vae = AutoencoderKL.from_pretrained(MODELS_DIR / "sdxl-vae-fp16-fix", torch_dtype=torch.float16)
    pipe = StableDiffusionXLPipeline.from_pretrained(MODELS_DIR / "sdxl-base-1.0", vae=vae, torch_dtype=torch.float16,
                                                     variant="fp16", use_safetensors=True)
    free_bytes, _ = torch.cuda.mem_get_info()
    if free_bytes > 10 * 1024**3:
        pipe.to("cuda")
    else:
        pipe.enable_model_cpu_offload()
    gen = torch.Generator("cuda").manual_seed(seed) if seed is not None else None
    steps = 30
    image = pipe(prompt=PROMPT_STYLE.format(p=prompt), negative_prompt=NEGATIVE, num_inference_steps=steps, guidance_scale=6.5,
                 width=1024, height=1024, generator=gen,
                 callback_on_step_end=lambda p, i, t, kw: (progress(0.02 + 0.13 * (i + 1) / steps, "drawing"), kw)[1]).images[0]
    image.save(out_png)
    del pipe, vae
    gc.collect()
    torch.cuda.empty_cache()


def _ray_directions(n: int) -> np.ndarray:
    """n directions spread over the sphere (Fibonacci), turned off the axes so no ray runs along a voxel row."""
    i = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * i / n)
    theta = np.pi * (1 + 5 ** 0.5) * i + 0.37
    return np.c_[np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)].astype(np.float32)


def occupancy(scene, pts: np.ndarray, n_dirs: int = 9, chunk: int = 400_000) -> np.ndarray:
    """Inside test that a hole or an open sheet can't fool: crossing parity along n_dirs directions spread over the
    sphere, majority vote. Open3D's compute_occupancy casts all its rays upwards, so one gap or one sheet (the bottom
    of a book, a cape) flips every voxel behind it and leaves straight spikes on the figure."""
    import open3d as o3d

    dirs = _ray_directions(n_dirs)
    votes = np.zeros(len(pts), np.uint8)
    for s in range(0, len(pts), chunk):
        p = pts[s:s + chunk]
        rays = np.concatenate([np.tile(p, (n_dirs, 1)), np.repeat(dirs, len(p), axis=0)], 1)
        odd = scene.count_intersections(o3d.core.Tensor(rays)).numpy().reshape(n_dirs, len(p)) & 1
        votes[s:s + chunk] = odd.sum(0)
    return votes * 2 > n_dirs


def solidify(mesh: trimesh.Trimesh, pitch_div: int, target_faces: int) -> trimesh.Trimesh:
    """Watertight solid from TRELLIS's surface, which has holes (hundreds of them, up to ~1 cm, once MeshLib's hole
    filling is gone). Inside/outside comes from ray-cast voting (Open3D, MIT), which ignores holes, instead of a flood
    fill that leaks through them. Isolated voting errors are dropped, then a smoothed signed-distance field gives the
    surface (marching cubes, kept unwelded so it stays manifold), and a topology-preserving decimation keeps it closed."""
    import open3d as o3d
    import pymeshlab
    from scipy import ndimage
    from skimage import measure

    pitch = float(max(mesh.extents)) / pitch_div
    pad = 3
    lo = mesh.bounds[0] - pad * pitch
    dims = np.ceil(mesh.extents / pitch).astype(int) + 2 * pad + 1
    axes = [lo[i] + pitch * np.arange(dims[i]) for i in range(3)]
    pts = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3).astype(np.float32)
    scene = o3d.t.geometry.RaycastingScene()
    legacy = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(np.asarray(mesh.vertices)), o3d.utility.Vector3iVector(np.asarray(mesh.faces)))
    scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(legacy))
    occ = occupancy(scene, pts).reshape(dims)
    del pts
    occ = ndimage.binary_fill_holes(occ)
    labels, n = ndimage.label(occ)
    if n == 0:
        raise RuntimeError("empty occupancy")
    sizes = ndimage.sum(occ, labels, range(1, n + 1))
    occ = np.isin(labels, 1 + np.flatnonzero(sizes >= 0.01 * sizes.max()))
    occ = np.pad(occ, 2)
    lo = lo - 2 * pitch
    sdf = ndimage.distance_transform_edt(~occ).astype(np.float32) - ndimage.distance_transform_edt(occ).astype(np.float32)
    sdf = ndimage.gaussian_filter(sdf, 1.0)
    verts, faces, _, _ = measure.marching_cubes(sdf, 0.0, spacing=(pitch,) * 3)
    solid = trimesh.Trimesh(verts + lo, faces, process=False)
    trimesh.smoothing.filter_taubin(solid, iterations=12)
    if len(solid.faces) > target_faces:
        ms = pymeshlab.MeshSet()
        ms.add_mesh(pymeshlab.Mesh(solid.vertices, solid.faces))
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=int(target_faces), preservetopology=True, preservenormal=True, qualitythr=0.3)
        cur = ms.current_mesh()
        solid = trimesh.Trimesh(cur.vertex_matrix(), cur.face_matrix(), process=False)
    # Smoothing leaves a few crumbs (specks, tiny inner voids): keep the shells that matter, like the voxel step.
    shells = solid.split(only_watertight=False)
    if len(shells) > 1:
        vols = [abs(float(s.volume)) for s in shells]
        solid = trimesh.util.concatenate([s for s, v in zip(shells, vols) if v >= 0.01 * max(vols)])
    if not solid.is_watertight:
        trimesh.repair.fill_holes(solid)
    if not solid.is_watertight:
        raise RuntimeError("solid not watertight")
    solid.fix_normals()
    return solid


def colour_outputs(raw: trimesh.Trimesh, to_final: np.ndarray, solid: trimesh.Trimesh, preview: trimesh.Trimesh, k: int,
                   out: Path, title: str) -> list[str]:
    """Per-face colours of the solid from the generated vertex colours, k filaments, painted 3MF + coloured preview."""
    from scipy.spatial import cKDTree

    colours = np.asarray(raw.visual.vertex_colors)[:, :3]
    pts = trimesh.transform_points(raw.vertices, to_final)
    tree = cKDTree(pts)
    _, idx = tree.query(solid.triangles_center, k=4)
    face_rgb = colours[idx].mean(1).astype(np.uint8)
    labels, palette = quantize(face_rgb, solid.area_faces, k, solid.face_adjacency)
    (out / "figure.3mf").write_bytes(write_painted_3mf(solid.vertices, solid.faces, labels, palette, title))
    # Coloured preview for the browser: flat colours per face, as vertex colours in a GLB.
    _, near = cKDTree(solid.triangles_center).query(preview.triangles_center)
    shown = preview.copy()
    shown.unmerge_vertices()
    shown.visual = trimesh.visual.ColorVisuals(shown, face_colors=np.c_[palette[labels[near]], np.full(len(near), 255)])
    shown.visual.vertex_colors = np.repeat(shown.visual.face_colors, 3, axis=0)
    shown.export(out / "preview.glb")
    return ["#%02X%02X%02X" % tuple(int(v) for v in c) for c in palette]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("out_dir")
    ap.add_argument("--quality", default="standard", choices=list(QUALITY))
    ap.add_argument("--size", type=float, default=120.0, help="largest dimension of the figure, mm")
    ap.add_argument("--seed", default="random")
    ap.add_argument("--colors", type=int, default=0, help="filaments for the multicolour 3MF (0 = none)")
    ap.add_argument("--prompt-file", default="", help="text mode: the description of the figure")
    ap.add_argument("--from-glb", default="", help="skip the generation and post-process this GLB (debugging, no GPU generation)")
    ap.add_argument("--draw-only", action="store_true", help="text mode: save the drawing as IMAGE and stop (tests)")
    args = ap.parse_args()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    gen, pitch, faces = QUALITY[args.quality]
    seed = None if args.seed == "random" else int(args.seed)
    colors = max(0, min(8, args.colors))
    t0 = time.time()
    timings: dict[str, float] = {}
    drawn_by = None
    try:
        if not args.from_glb and not engine.is_up():
            raise engine.EngineError("engine_offline")
        progress(0.02, "queued")
        lo = 0.03
        if args.prompt_file and not args.from_glb:
            prompt = Path(args.prompt_file).read_text(encoding="utf-8").strip()[:300]
            drawn_by = text_to_image(prompt, Path(args.image), seed)
            timings["draw"] = round(time.time() - t0, 1)
            lo = 0.16
            if args.draw_only:
                print(json.dumps({"ok": True, "image": str(args.image), "drawn_by": drawn_by, "timings": timings,
                                  **debug_info}), flush=True)
                return 0
        source = Path(args.image)
        if not args.from_glb:
            progress(lo, "preparing")
            t_cut = time.time()
            source = cut_out(source, out)
            timings["cutout"] = round(time.time() - t_cut, 1)
        expected = {"quick": 130, "standard": 220, "high": 330}[args.quality] + (190 if colors else 0)
        ticker = clock_progress(lo, 0.78, expected)
        glb = args.from_glb or engine.generate_glb(
            str(source),
            seed=seed,
            progress_cb=lambda f, s: progress(lo + (0.78 - lo) * f, "generating"),
            engine="splitstl-color" if colors else "splitstl",
            gen_params={**gen, "seed": args.seed},
        )
        ticker.set()
        if source != Path(args.image):
            source.unlink(missing_ok=True)  # the cut-out photo is not kept with the job
        timings["generate"] = round(time.time() - t0, 1)
        free_vram()
        progress(0.8, "cleaning")
        t1 = time.time()
        raw = trimesh.load(glb, force="mesh", process=False) if colors else None
        mesh = cg.load_and_clean(glb)
        before = np.asarray(mesh.vertices).copy()
        mesh = cg.orient_upright(mesh, pcfg.ENGINES["trellis2"]["orient_euler"])
        # Face the viewer (-Y), like the default camera of the site's viewers.
        mesh.apply_transform(trimesh.transformations.rotation_matrix(3.141592653589793, [0, 0, 1]))
        mesh.apply_scale(args.size / max(mesh.extents))
        cg._drop_to_floor(mesh)
        # The same placement as an affine map, to carry the generated colours over to the final solid.
        to_final = None
        if colors and len(before) == len(mesh.vertices):
            A = np.c_[before, np.ones(len(before))]
            sol, *_ = np.linalg.lstsq(A, np.asarray(mesh.vertices), rcond=None)
            to_final = np.eye(4)
            to_final[:3, :] = sol.T
        progress(0.86, "solidifying")
        try:
            solid = solidify(mesh, pitch, faces)
            note = f"occupancy solid ({len(solid.faces)} faces)"
        except Exception as exc:  # noqa: BLE001 - fall back to the Portrait project's voxel remesh
            params = cg.MeshParams(method="voxel_sdf", pitch_div=pitch, sdf_sigma=1.0, taubin_iters=12, target_faces=faces, keep_stages=False)
            solid, note = cg.to_watertight_volume(mesh, params)
            note = f"{note} (occupancy failed: {type(exc).__name__}: {str(exc)[:80]})"
            if not solid.is_watertight:
                solid = cg.ensure_watertight(solid)
        z_before = float(solid.bounds[0][2])
        cg._drop_to_floor(solid)
        if to_final is not None:
            # The remeshed solid was put back on the floor: move the colours with it.
            to_final[2, 3] += float(solid.bounds[0][2]) - z_before
        timings["solidify"] = round(time.time() - t1, 1)
        progress(0.96, "exporting")
        stl = out / "figure.stl"
        solid.export(stl)
        # Light version for the browser preview.
        preview = cg._decimate(solid, 60_000) if len(solid.faces) > 60_000 else solid
        preview.export(out / "preview.stl")
        palette: list[str] = []
        if colors and raw is not None and to_final is not None and hasattr(raw.visual, "vertex_colors"):
            try:
                palette = colour_outputs(raw, to_final, solid, preview, colors, out, Path(args.image).stem)
            except Exception as exc:  # noqa: BLE001 - the plain STL is still delivered
                note = f"{note}; colours failed: {type(exc).__name__}: {str(exc)[:200]}"
        try:
            (out / "source.glb").write_bytes(Path(glb).read_bytes())
        except Exception:
            pass
        ext = [round(float(v), 1) for v in solid.extents]
        print(json.dumps({
            "ok": True,
            "stl": str(stl),
            "preview": str(out / "preview.stl"),
            "watertight": bool(solid.is_watertight),
            "faces": int(len(solid.faces)),
            "size_mm": ext,
            "volume_cm3": round(float(abs(solid.volume)) / 1000, 1) if solid.is_watertight else None,
            "palette": palette,
            "note": note,
            "cutout": _cutout["model"] or "node default",
            **({"drawn_by": drawn_by} if drawn_by else {}),
            "timings": {**timings, "total": round(time.time() - t0, 1)},
        }), flush=True)
        return 0
    except Exception as exc:  # noqa: BLE001
        free_vram()
        code = "engine_offline" if "offline" in str(exc) or "not running" in str(exc) else "generation_failed"
        print(json.dumps({"ok": False, "error": code, "detail": f"{type(exc).__name__}: {str(exc)[:500]}"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
