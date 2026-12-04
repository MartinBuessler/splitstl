// Keeps non-commercial libraries out of the paid image → 3D path.
// The ComfyUI-Trellis2 node and o_voxel import nvdiffrast (NVIDIA, non-commercial) and MeshLib (non-commercial)
// at module level, although SplitSTL's geometry-only workflow never calls them. This rewrites those imports
// into lazy ones, so the libraries are only loaded if a texture or MeshLib node actually runs (never in SplitSTL).
// Originals are saved to data/licence-backup/. A node update overwrites the patch: run this again.
//   node scripts/licence-guard.mjs          patch (idempotent)
//   node scripts/licence-guard.mjs --check  exit 1 if an unguarded import is left, or if rembg's default model is not
//                                          on the allowlist (the Trellis2 preprocessing node calls rembg.remove()
//                                          without a session; newer rembg releases default to bria-rmbg = RMBG-2.0,
//                                          CC BY-NC, so never upgrade rembg in venv311 without checking this)
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const ROOT = process.env.IMAGE3D_INSTALL_ROOT || 'E:\\PortraitChessCNC';
const NODE = join(ROOT, 'ComfyUI', 'custom_nodes', 'ComfyUI-Trellis2');
export const GUARDED_FILES = [
  join(NODE, 'nodes.py'),
  join(NODE, 'projection', 'texture_projection_multiview.py'),
  join(NODE, 'trellis2', 'pipelines', 'trellis2_image_to_3d.py'),
  join(NODE, 'trellis2', 'pipelines', 'trellis2_texturing.py'),
  join(NODE, 'trellis2', 'representations', 'mesh', 'base.py'),
  join(ROOT, 'venv311', 'Lib', 'site-packages', 'o_voxel', 'postprocess.py'),
];
const IMPORT = /^import (nvdiffrast\.torch|meshlib\.mrmeshpy|meshlib\.mrmeshnumpy) as (\w+)\s*$/;
/** rembg's session factory, whose default model the Trellis2 node uses, and the defaults allowed (commercial use OK). */
export const REMBG_FACTORY = join(ROOT, 'venv311', 'Lib', 'site-packages', 'rembg', 'session_factory.py');
const REMBG_OK = new Set(['u2net', 'u2netp', 'silueta', 'isnet-general-use', 'birefnet-general', 'birefnet-general-lite', 'birefnet-dynamic']);

/** rembg's default model name, or null when it can't be read. */
export function rembgDefault(text) {
  const m = /def new_session\(\s*model_name: str = "([^"]+)"/.exec(text);
  return m ? m[1] : null;
}
const MARK = '# SPLITSTL-LAZY';
const HELPER = [
  `${MARK}: non-commercial library, loaded only when a node really calls it (see 3Dscaler/scripts/licence-guard.mjs)`,
  'class _SplitSTLLazy:',
  '    def __init__(self, name):',
  '        self._name, self._mod = name, None',
  '',
  '    def __getattr__(self, attr):',
  '        if self._mod is None:',
  '            import importlib',
  '            self._mod = importlib.import_module(self._name)',
  '        return getattr(self._mod, attr)',
  '',
  '',
];

/** Module-level imports of the guarded libraries still present in a file. */
export function unguarded(text) {
  return text.split(/\r?\n/).filter((l) => IMPORT.test(l));
}

function patch(file, backupDir) {
  const text = readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (!lines.some((l) => IMPORT.test(l))) return 0;
  mkdirSync(backupDir, { recursive: true });
  const backup = join(backupDir, basename(file) + '.orig');
  if (!existsSync(backup)) copyFileSync(file, backup);
  let helper = text.includes('class _SplitSTLLazy');
  let n = 0;
  const out = [];
  for (const l of lines) {
    const m = IMPORT.exec(l);
    if (!m) {
      out.push(l);
      continue;
    }
    if (!helper) {
      out.push(...HELPER);
      helper = true;
    }
    out.push(`${m[2]} = _SplitSTLLazy("${m[1]}")  ${MARK}`);
    n++;
  }
  writeFileSync(file, out.join(eol));
  return n;
}

if (process.argv[1] && basename(process.argv[1]) === 'licence-guard.mjs') {
  const check = process.argv.includes('--check');
  let bad = 0;
  for (const f of GUARDED_FILES) {
    if (!existsSync(f)) {
      console.log(`missing (skipped): ${f}`);
      continue;
    }
    if (check) {
      const left = unguarded(readFileSync(f, 'utf8'));
      if (left.length) {
        bad += left.length;
        console.log(`UNGUARDED ${f}: ${left.join(' | ')}`);
      }
    } else {
      const n = patch(f, join('data', 'licence-backup'));
      console.log(`${n ? `patched ${n} import(s)` : 'ok'}: ${f}`);
    }
  }
  if (check) {
    if (existsSync(REMBG_FACTORY)) {
      const model = rembgDefault(readFileSync(REMBG_FACTORY, 'utf8'));
      if (!model || !REMBG_OK.has(model)) {
        bad++;
        console.log(`REMBG default model "${model ?? 'unreadable'}" is not allowed (background removal of image → 3D): pin rembg 2.0.76 or pass a session`);
      } else console.log(`rembg default model: ${model} (allowed)`);
    } else console.log(`missing (skipped): ${REMBG_FACTORY}`);
    console.log(bad ? `${bad} licence problem(s)` : 'licence guard in place');
  }
  process.exit(bad ? 1 : 0);
}
