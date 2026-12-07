# Licences of the paid AI chain

_Audit of 8 October 2026 (files on disk, not only the model cards). Re-check after any ComfyUI or custom node update._

SplitSTL sells GPU generations, so every model and library on the paid path must allow commercial use. Anything
non-commercial must not run, and preferably not even load, in the process that serves paying customers.

## What runs, and under which licence

| Component | Where | Licence | Status |
|---|---|---|---|
| TRELLIS.2-4B weights (Microsoft) | `E:\PortraitChessCNC\ComfyUI\models\microsoft\TRELLIS.2-4B` | MIT | OK |
| TRELLIS-image-large sparse-structure decoder | same `models\microsoft\…` | MIT | OK |
| ComfyUI-Trellis2 custom node (visualbruno, commit 438fe4e) | `ComfyUI\custom_nodes\ComfyUI-Trellis2` | MIT | OK, but see imports below |
| cumesh, flex_gemm, o_voxel (TRELLIS.2 repo) | venv311 site-packages | MIT | OK |
| DINOv3 ViT-L/16 image encoder (Meta) | `models\facebook\dinov3-vitl16-pretrain-lvd1689m` | DINOv3 License, Meta's own (not open source): commercial use granted with conditions (indemnify Meta, export controls, no ITAR, military or sanctions use) | OK with conditions; shown apart from the open licences on the About page |
| Background removal (since 5 Dec 2026): **BiRefNet general lite** through rembg 2.0.76, named session in `gpu/image3d.py` (`IMAGE3D_CUTOUT_MODEL`, allowlist birefnet-general-lite / birefnet-general / isnet-general-use / u2net), `~\.u2net\birefnet-general-lite.onnx` (224 MB; `birefnet-general.onnx` 973 MB also there), the ONNX exports of rembg's GitHub release v0.0.0, md5-checked by rembg | CPU, before the workflow (~12 s idle CPU, up to ~30 s under load) | BiRefNet (Zheng et al., github.com/ZhengPeng7/BiRefNet) **MIT**, rembg MIT | OK (see the training-data note under "Models to avoid"). Keeps thin parts that U²-Net dropped (a dragon's wings) and has no shadow halo. The workflow's own removal is then switched off (`remove_background` false) |
| Photo scan object masks (since 5 Dec 2026): the same **BiRefNet general lite** file, named session in `gpu/scan.py` (`SCAN_MASK_MODEL`, allowlist birefnet-general-lite / birefnet-general / u2net), on up to 12 placed photos (`SCAN_MASK_VIEWS`) | CPU, in a thread while AliceVision computes the depth maps (~7 s a photo at its fixed 1024 × 1024 input) | BiRefNet **MIT**, rembg MIT | OK (same note). ISNet (`isnet-general-use`, 0.9 s a photo) was measured and left out: github.com/xuebinqin/DIS licenses its code Apache 2.0 and names no licence for the weights |
| Background removal, fallback: rembg 2.0.76 default U²-Net (`~\.u2net\u2net.onnx`) inside the node, when the cut-out above fails | CPU, inside the node | rembg MIT, U²-Net Apache 2.0 | OK, **only while rembg's default stays U²-Net** (see below) |
| **Z-Image-Turbo** (text → 3D, draws the figure since 5 Dec 2026) | `E:\SplitSTL\models\z-image-turbo` (our own folder, `gpu/download_models.py zimage`): config, scheduler, VAE, tokenizer and the Qwen3-4B text encoder from Tongyi-MAI/Z-Image-Turbo (revision f332072), the transformer as one bf16 file from Comfy-Org/Z-Image-Turbo (revision 6fc90a3, the same weights cast to bf16); revisions pinned, sha256 checked; loaded offline (`HF_HUB_OFFLINE=1`) | **Apache 2.0** (model card, checked 5 Dec 2026); text encoder Qwen3-4B Apache 2.0 | OK, no use restrictions to pass on |
| Stable Diffusion XL base 1.0 (text → 3D; since 5 Dec 2026 only the fallback, when Z-Image-Turbo is missing or fails, or with `IMAGE3D_TEXT_MODEL=sdxl`) | `E:\SplitSTL\models\sdxl-base-1.0` (our own folder) | CreativeML OpenRAIL++-M: commercial use allowed, **use restrictions must be passed on to users** (done in the terms of sale) | OK |
| SDXL VAE fp16 fix (madebyollin) | `E:\SplitSTL\models\sdxl-vae-fp16-fix` | MIT | OK |
| Depth Anything V2 **Small** (photo relief) | runs in the visitor's browser (onnx-community/depth-anything-v2-small, transformers.js). **Self-hosted since 3 Dec 2026**: `public/models/depth-anything-v2-small-4472b73/` (q8 + fp16 ONNX and configs, revision 4472b73, sha256-pinned by `scripts/fetch-browser-models.mjs`); the ONNX runtime wasm is the copy Vite emits into `/assets/`. The browser contacts neither huggingface.co nor jsDelivr | Apache 2.0 (https://huggingface.co/depth-anything/Depth-Anything-V2-Small, https://huggingface.co/onnx-community/depth-anything-v2-small; redistribution allowed, licence notice kept in the About page) | OK. Base, Large and Giant are CC-BY-NC: never use them |
| Depth Anything 3 **Mono Large** (DA3MONO-LARGE, photo relief "HD depth", paid, since 5 Dec 2026) | `E:\SplitSTL\models\da3mono-large\model.safetensors` (revision f465978, sha256 7a799a7f…, 1.34 GB, checked by `gpu/depth3.py`), GPU server only | **Apache 2.0**, checked 5 Dec 2026 on the model card (https://huggingface.co/depth-anything/DA3MONO-LARGE: licence tag apache-2.0 and "License: Apache 2.0" in its table) | OK. Default model of `gpu/depth3.py` (`--model auto`); DA3-BASE below stays as the fallback |
| Depth Anything 3 **Base** (DA3-BASE, photo relief "HD depth" until 5 Dec 2026, now the fallback) | `E:\SplitSTL\models\da3-base\model.safetensors` (revision f4a6c9b, sha256 e01067dc…, checked by `gpu/depth3.py`), GPU server only | **Apache 2.0**, checked 3 Dec 2026 on the model card (https://huggingface.co/depth-anything/DA3-BASE, licence tag apache-2.0) and in the official repository's model table (https://github.com/ByteDance-Seed/Depth-Anything-3) | OK. DA3-SMALL, DA3METRIC-LARGE and DA3MONO-LARGE are Apache 2.0 too. **DA3-LARGE(-1.1), DA3-GIANT(-1.1) and DA3NESTED-GIANT-LARGE(-1.1) are CC BY-NC 4.0 in the official table: never use them** (the DA3-LARGE-1.1 card metadata says apache-2.0, which contradicts the repository: treat as non-commercial until ByteDance clarifies) |
| `depth_anything_3` package (network code only: DinoV2 backbone, DualDPT head, configs) | `gpu/.venv` (installed `--no-deps` from the official repository, commit 3d835ec; with omegaconf, addict, einops, safetensors, PyYAML) | Apache 2.0 (code); omegaconf BSD-3, addict MIT, einops MIT, safetensors Apache 2.0, PyYAML MIT | OK. Its export / Gaussian-splat extras (gsplat, open3d, pycolmap, evo, xformers) are not installed |
| manifold-3d, three.js, opentype.js, transformers.js | browser + Node | Apache 2.0 / MIT | OK |
| pymeshlab, ComfyUI | server only | GPL-3 | OK (no distribution) |
| Real-ESRGAN x4plus / x2plus weights (photo upscaler) | `E:\SplitSTL\models\realesrgan` (sha256 checked by `gpu/upscale.py`) | BSD-3-Clause (xinntao/Real-ESRGAN). Trained on DIV2K (published for research), weights released under BSD-3 | OK. Never use community upscalers (4x-UltraSharp etc., CC BY-NC) |
| RRDBNet network code, ported into `gpu/upscale.py` | server | Apache 2.0 (XPixelGroup/BasicSR) | OK |
| VTracer (`@visioncortex/vtracer`, logo → 3D) | browser (worker + wasm) | MIT OR Apache 2.0 | OK |
| **Unlimited SVG** (Baidu ERNIE multimodal team, released 1 Dec 2026; logo → 3D "AI tracing", paid, since 7 Dec 2026): 3 B MoE (0.5 B active) built on DeepSeek-OCR, image → SVG text | `E:\SplitSTL\models\unlimited-svg` (revision b639846, weight file sha256 50b172bc…, 6.67 GB, checked by `gpu/svgtrace.py`); its modelling code (trust_remote_code) loaded from that folder offline, read on 7 Dec 2026: no network or file access besides its temp folder (`requests` imported, never called). Python `E:\SplitSTL\venv-svg` (torch 2.6.0 cu124, transformers 4.46.3) | **MIT** for code and weights (LICENSE in github.com/baidu/Unlimited-SVG and in the model repository, "Copyright (c) 2026 Baidu"; model card licence tag mit); base model DeepSeek-OCR **MIT** (github.com/deepseek-ai/DeepSeek-OCR) | OK. **Training data not published** (model card, README and project page name no dataset; technical report "coming soon"): re-check when the report is out, like the DIS5K note below |
| meshoptimizer 1.1 (`MeshoptSimplifier`, STL size reduction of the converter, `src/shared/reduce.ts`) | browser (wasm inlined in the JS) + Node tests | MIT (Arseny Kapoulkine) | OK. Notice kept in the npm package; nothing modified |
| OpenSCAD WebAssembly build 2026.12.05 (git da3cfdd2, official nightly from files.openscad.org, sha256-pinned in `scripts/fetch-openscad-wasm.mjs`) | browser, OpenSCAD customizer, `public/openscad/2026.12.05/` | GPL-2.0-or-later with a CGAL linking exception; bundles CGAL 6.0.1 (GPL-3.0-or-later), Manifold 3.5.5 (Apache-2.0), Clipper2 and Boost (BSL-1.0), Eigen (MPL-2.0), GLib (LGPL-2.1+), fontconfig (MIT-style), FreeType (FTL), HarfBuzz (MIT), lib3mf (BSD-2), libzip (BSD-3), lodepng (zlib) | OK with our AGPL-3.0-or-later (combined work GPL-3.0+). The page names the version and links the exact source commit; keep a source tarball of da3cfdd2 in `E:\SplitSTL\cache\openscad` |
| Liberation fonts 2.1.5 (Sans, Serif, Mono) | browser, OpenSCAD `text()` | OFL-1.1 | OK (LICENSE and AUTHORS served next to them) |
| SplitSTL .scad samples (`public/scad-samples/`) | browser | AGPL-3.0-or-later (ours) | OK |
| Project Nayuki QR Code generator, ported in `src/shared/qrcode.ts` (notice kept); Heatshrink and MeatPack decoders in `src/shared/gcode.ts` written from the format descriptions | browser, QR codes and G-code viewer | MIT (Nayuki); our own code | OK |
| gridfinity-rebuilt-openscad: published dimensions only, including `half_grid` | browser, Gridfinity | MIT | OK (no code copied) |
| Kiri:Moto / grid-apps 4.7.3 engine (print cost), with three.js r182, earcut, Clipper 6.4.2, JSPoly, JSBN | browser, `public/kiri/` (notices in `public/kiri/LICENSE.txt`) | MIT; earcut ISC; Clipper and JSPoly Boost 1.0; JSBN BSD-style (keep the notice) | OK. Since the site is AGPL-3.0-or-later (4 Dec 2026), AGPL code from PrusaSlicer / OrcaSlicer / Cura may be used in the site and its own tools (decided 5 Dec 2026 with the review); never in the private image → 3D engine package |
| build123d 0.13 + cadquery-ocp-novtk 8.0.1 (OpenCascade 8.0.1) | `E:\SplitSTL\venv-cad`, server: parametric parts (`py/cad/generate.py`) and the converter's STEP ↔ mesh (`py/cad/step.py`, OCP calls only: sewing, UnifySameDomain, STEP reader/writer, BRepMesh) | Apache 2.0 (build123d, OCP bindings); OCCT LGPL-2.1 with the Open CASCADE exception (unmodified, run on our server, nothing distributed) | OK |
| numpy, scipy, scikit-image, trimesh, manifold3d (hollowing) | `E:\SplitSTL\venv-mesh`, server | BSD-3 / MIT / Apache 2.0 | OK. OpenVDB has no Windows wheel; the same method is built with scipy |
| AliceVision 3.3.0 executables from the Meshroom 2025.1.0 Windows release (photo scan: camera init, features, matching, SfM, depth maps, meshing) | `E:\SplitSTL\meshroom\Meshroom-2025.1.0`, run headless by `gpu/scan.py`, server only | MPL-2.0 (binaries unmodified; bundled third-party libraries keep their own permissive licences) | OK. Only the default photogrammetry nodes are used; no texturing, no Meshroom UI |
| trimesh, open3d, scipy, scikit-image, pymeshlab (photo scan clean-up) | venv311, server | MIT / MIT / BSD-3 / BSD-3 / GPL-3 (server only, no distribution) | OK |
| Gridfinity dimensions | `src/shared/gridfinity.ts` (own code) | Gridfinity (Zack Freedman) MIT; dimensions after gridfinity-rebuilt-openscad (MIT), no code copied | OK, credited on the page |

## The two non-commercial libraries, and how they are kept out

- **MeshLib** (`meshlib`, "non-commercial & education licence") **was actually executed**: node 250
  `Trellis2FillHolesNicelyWithMeshlib` in the Portrait project's workflow. SplitSTL now submits its own workflows,
  `gpu/workflows/trellis2-geometry.json` and `trellis2-color.json`, without that node. Our voxel signed-distance
  remesh closes the holes anyway.
- **nvdiffrast** (NVIDIA Source Code License, §3.3: "may be used … non-commercially", research or evaluation only) is
  only called by texture baking and rendering nodes. Our geometry workflow never bakes textures. The colour workflow
  reads colours with `Trellis2UnWrapAndRasterizer` in **`bake_on_vertices=True`** mode, which samples the texture voxels
  with CuMesh + FlexGEMM and returns before any nvdiffrast call (nodes.py ~1138-1218).
- **Run-time guard** in `gpu/image3d.py`: every prompt sent to ComfyUI is checked against an allowlist of node types,
  and `Trellis2UnWrapAndRasterizer` is refused unless `bake_on_vertices` is true. A workflow edit that would bring a
  non-commercial node back fails loudly instead of running.

## Lazy imports in the shared ComfyUI install (done, checked 8 Oct)

The guard below is in place (`npm run licence:check` says so) and the ComfyUI process has neither `_nvdiffrast_c*.pyd`
nor `mrmeshpy.pyd` loaded. nvdiffrast stays installed in `venv311`; SplitSTL never imports it. Uninstalling it is the
owner's choice (his Portrait project may still use texture baking).

### How it was done

Both libraries are still **imported** when ComfyUI starts (`nodes.py`, `trellis2_image_to_3d.py`, `trellis2_texturing.py`,
`representations/mesh/base.py`, `texture_projection_multiview.py`, `o_voxel/postprocess.py`), so their DLLs sit in
ComfyUI's memory even though SplitSTL never calls them. To be strict, make those imports lazy:

```bash
node scripts/licence-guard.mjs          # rewrites the 9 module-level imports as lazy ones, originals in data/licence-backup/
node scripts/licence-guard.mjs --check  # exit 1 if an unguarded import is left (run after any node update), or if rembg's default model is not allowed
```

Then restart ComfyUI (the launcher restarts it within 30 s). Check with PowerShell that `_nvdiffrast_c*.pyd` and
`mrmeshpy.pyd` are no longer in the ComfyUI process modules. The Portrait project keeps working: the libraries load
on first real use. A `git pull` of the custom node undoes the patch, so run the script again after updates.

## Models to avoid (checked)

- Hunyuan3D 2.0 / 2.1 / Omni: the licence excludes the European Union (we are in Austria).
- TripoSG: MIT, but embeds Tencent Hunyuan components under the Tencent licence.
- NVIDIA PartPacker: non-commercial. PartField: licence not found, so treat it as non-commercial.
- Depth Anything V2 Base / Large / Giant: CC-BY-NC.
- Depth Anything 3 Large / Giant / Nested (and their -1.1 versions): CC BY-NC 4.0 (official repository table).
- briaai RMBG-2.0 (named in TRELLIS.2's pipeline.json, never loaded because `rembg_model = None`): CC BY-NC. Never download it.
  **Trap (5 Dec 2026 review):** the Trellis2 preprocessing node calls `rembg.remove(image)` with no session, so it runs
  rembg's default model. 2.0.76 defaults to `u2net`; newer rembg releases default to `bria-rmbg` = RMBG-2.0. Never
  upgrade rembg in venv311 without checking. Guarded twice: `npm run licence:check` fails, and `engineAvailable()` in
  server/image3d.ts turns image → 3D off (logged) when the default is not u2net / u2netp / silueta / isnet-general-use /
  birefnet-* (test: `node scripts/run-ts.mjs scripts/test-rembg-guard.ts`). Since 5 Dec 2026 gpu/image3d.py cuts the
  photo out itself with a named BiRefNet session (MIT) and sets `remove_background` false, so the default only runs
  when that cut-out fails.
- **Training data of the cut-out models (checked 5 Dec 2026).** BiRefNet lite was trained on
  DIS5K-TR (its Hugging Face card); ISNet too. The DIS5K terms of use (DIS5K-Dataset-Terms-of-Use.pdf in
  github.com/xuebinqin/DIS) make the **dataset** non-commercial, for research or education only, "even after copying,
  editing, processing", and say nothing about models trained on it. The BiRefNet authors publish the weights under
  MIT, which is what we rely on, but whether a dataset's terms reach a model trained on
  it is not settled. To avoid DIS5K-trained weights entirely: `IMAGE3D_CUTOUT_MODEL=u2net` and
  `SCAN_MASK_MODEL=u2net` (U²-Net, Apache 2.0, trained on DUTS-TR; its dataset terms not checked yet), at the cost of
  thin parts in image → 3D and in the scan masks.
- Candidates for later, commercial-friendly: Hi3DGen (MIT, no NVIDIA libraries), Step1X-3D (Apache 2.0), UniRig (MIT),
  SAM 3 (Meta licence allows commercial use, with export restrictions), Qwen-Image (Apache 2.0), FLUX.1-schnell (Apache 2.0).
- **Z-Image-Turbo** (Apache 2.0, 6 B parameters, 8 steps) replaced SDXL for the drawing on 5 Dec 2026: 70 s with
  loading, its weights streamed from RAM when less than 15 GB of VRAM is free. SDXL stays as the fallback, so the terms
  of sale keep the OpenRAIL++ restrictions. Once SDXL is deleted (`E:\SplitSTL\models\sdxl-*`, 6.7 GB) and `_sdxl`
  removed from `gpu/image3d.py`, that clause can leave the terms (FR/EN/DE) and the about page.

## Open data shown on the site (11 Oct 2026)

- **SMK Open** (Statens Museum for Kunst, Copenhagen): the photo and scan used for the home figures (the open collection `/library/` built from
  `scripts/content/museum-library.json` was removed on 12 Oct; the file stays as input of `scripts/museum/thumbs-inputs.mjs`) are marked
  **Public Domain Mark 1.0** by the museum (`public_domain: true` in its API). Only records with that flag are listed;
  KAS499 and KMS5823 are not public domain and are excluded. Files are linked from SMK's servers, not re-hosted.
  Crediting SMK is good practice and is done on the page and in every figure caption.
- **AliceVision Buddha dataset** (github.com/alicevision/dataset_buddha, 67 photos of a plaster Buddha head):
  **CC BY 4.0**. 40 of its photos are the photo scan's reference run (`E:\SplitSTL\scan-test\`); the page shows one photo
  (`public/showcase/scan-buddha.webp`), the resulting scan (`public/showcase/scan-buddha-preview.stl.gz`, also the
  stub output of `scripts/scan-stub.py`) and the tool picture `public/thumbs/scan.webp`. Attribution required wherever
  they show: "Photos: Buddha dataset by AliceVision, CC BY 4.0" (page caption, showcase credit with links).
