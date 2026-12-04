// Self-hosted AI models of the browser tools, so a visitor's browser never calls a third-party host (privacy):
// downloads the pinned files once from the official Hugging Face repository, checks their sha256 and puts them in
// public/models/ (not in git: 77 MB). `npm run pages` runs it, so the build and the deploy always have them.
// Usage: node scripts/fetch-browser-models.mjs [--check]   (--check: exit 1 if a file is missing, download nothing)
//
// A new model version goes into a new folder (the revision is part of the name): /models/** is cached as immutable
// (firebase.json) and transformers.js keeps its own copy in the browser's Cache Storage, keyed by URL.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Photo relief: Depth Anything V2 Small (Apache 2.0), ONNX export by onnx-community, revision of 14 Apr 2026. */
export const MODELS = [
  {
    repo: 'onnx-community/depth-anything-v2-small',
    revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
    folder: 'depth-anything-v2-small-4472b73',
    files: [
      ['config.json', 38, '3aee5b9bc4f711ee885c2526d871f0c8c6c8c4b26b8e04253d0167f6a83264f5'],
      ['preprocessor_config.json', 461, '03576db3c13dd0471fdf5f5e1428befcb95de063fe699879150b293dc9e0a2c6'],
      // q8 for WebAssembly, fp16 for WebGPU (relief.ts asks for exactly these two dtypes)
      ['onnx/model_quantized.onnx', 27258801, 'fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d'],
      ['onnx/model_fp16.onnx', 49642442, '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04'],
    ],
  },
];

const ROOT = 'public/models';
// Shared download cache for the worktrees on this PC (skipped when the drive is absent).
const CACHE = process.env.SPLITSTL_CACHE || (existsSync('E:/SplitSTL/cache') ? 'E:/SplitSTL/cache/browser-models' : '');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function fetchFile(repo, revision, name, size, sha, dst) {
  const cached = CACHE && join(CACHE, repo, revision, name);
  if (cached && existsSync(cached) && statSync(cached).size === size && sha256(readFileSync(cached)) === sha) {
    copyFileSync(cached, dst);
    return 'cache';
  }
  const url = `https://huggingface.co/${repo}/resolve/${revision}/${name}`;
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length !== size || sha256(buf) !== sha) throw new Error(`${name}: size or sha256 differs from the pinned file`);
  writeFileSync(dst + '.part', buf);
  renameSync(dst + '.part', dst);
  if (cached) {
    mkdirSync(dirname(cached), { recursive: true });
    copyFileSync(dst, cached);
  }
  return 'downloaded';
}

const check = process.argv.includes('--check');
let missing = 0;
for (const m of MODELS) {
  for (const [name, size, sha] of m.files) {
    const dst = join(ROOT, m.folder, name);
    // Present with the right size: trusted (checked by sha256 when it was written).
    if (existsSync(dst) && statSync(dst).size === size) continue;
    if (check) {
      console.error(`missing: ${dst}`);
      missing++;
      continue;
    }
    mkdirSync(dirname(dst), { recursive: true });
    const how = await fetchFile(m.repo, m.revision, name, size, sha, dst);
    console.log(`${how}: ${dst} (${(size / 1e6).toFixed(1)} MB)`);
  }
}
if (missing) {
  console.error('run: node scripts/fetch-browser-models.mjs');
  process.exit(1);
}
