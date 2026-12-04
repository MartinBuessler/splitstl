// Tests the MIT model library (examples-src/catalog.json) in several printer/connector setups:
//   node dist-server/scripts/test-library.mjs [id ...]
// Every exported part is re-imported to prove it is a watertight solid. Writes examples-src/test-report.md.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildManifold, checkMesh, extractMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts, PRINTERS } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { ConnectorOptions, SplitParams, SplitResult, Vec3, Warning } from '../src/shared/types';

interface CatalogItem {
  id: string;
  category: string;
  name: { fr: string; en: string };
  source: string;
  yUp?: boolean;
  rotation?: Vec3;
  target: { axis: 0 | 1 | 2; mm: number };
  printer: string;
  connector: ConnectorOptions;
  labels?: boolean;
  orient?: boolean;
  margin?: number;
  maxTriangles?: number;
}

const SRC = 'examples-src';
const PY = join('gpu', '.venv', 'Scripts', 'python.exe');
const WEB_TRIANGLES = 120_000;

const MATRIX: { label: string; printer: string; connector: ConnectorOptions; orient: boolean; labels: boolean }[] = [
  { label: 'A1 mini · pins Ø6 · labels', printer: 'bambu-a1mini', connector: { type: 'pins', diameter: 6, depth: 10, clearance: 0.15 }, orient: true, labels: true },
  { label: 'MK4 · pegs Ø8', printer: 'prusa-mk4', connector: { type: 'pegs', diameter: 8, depth: 8, clearance: 0.2 }, orient: true, labels: true },
  { label: 'K1 Max · none · upright', printer: 'k1max', connector: { type: 'none', diameter: 6, depth: 10, clearance: 0.15 }, orient: false, labels: false },
];

const wasm = await Module();
wasm.setup();
const only = new Set(process.argv.slice(2));
const catalog: CatalogItem[] = JSON.parse(readFileSync(join(SRC, 'catalog.json'), 'utf8'));
mkdirSync(join(SRC, 'converted'), { recursive: true });
mkdirSync(join(SRC, 'repaired'), { recursive: true });

const report: string[] = [];
const log = (s: string) => {
  console.log(s);
  report.push(s);
};

function toSoup(m: ReturnType<typeof buildManifold>): Float32Array {
  const mesh = extractMesh(m);
  const out = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) out.set(mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3), i * 3);
  return out;
}

/** Lightens heavy meshes for the web with Manifold's topology-preserving simplification. */
function lighten(w: ManifoldToplevel, soup: Float32Array, target: number): { soup: Float32Array; from: number } {
  const from = soup.length / 9;
  if (from <= target) return { soup, from };
  const warnings: Warning[] = [];
  const m = buildManifold(w, soup, warnings);
  const bb = m.boundingBox();
  const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
  let tol = diag * 2e-4;
  let best = m;
  for (let i = 0; i < 14 && best.numTri() > target; i++, tol *= 1.6) {
    const s = m.simplify(tol);
    if (best !== m) best.delete();
    best = s;
  }
  const out = toSoup(best);
  if (best !== m) best.delete();
  m.delete();
  return { soup: out, from };
}

function validate(res: SplitResult, modelVolume: number) {
  let solid = 0;
  for (const p of res.parts) {
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: p.printMesh!.positions, triVerts: p.printMesh!.indices });
    try {
      const m = new wasm.Manifold(mesh);
      if (m.status() === 'NoError' && m.volume() > 0) solid++;
      m.delete();
    } catch {
      /* counted as not solid */
    }
  }
  const sum = res.parts.reduce((s, p) => s + p.volume, 0);
  return {
    solid,
    allSolid: solid === res.parts.length,
    allFit: res.parts.every((p) => p.fits),
    volumeLossPct: (100 * (modelVolume - sum)) / modelVolume,
  };
}

function plan(soup: Float32Array, item: CatalogItem, printer: string, connector: ConnectorOptions, orient: boolean, labels: boolean): SplitParams {
  const rotation = item.rotation ?? [0, 0, 0];
  const { size: raw } = transformSoup(soup, rotation, 1);
  const scale = item.target.mm / raw[item.target.axis];
  const size = raw.map((v) => v * scale) as Vec3;
  const bed = PRINTERS.find((p) => p.id === printer)!.bed;
  const margin = item.margin ?? 5;
  const n = autoGrid(size, effectiveBed(bed, margin, connector), orient);
  return {
    rotation, scale, bed: [...bed] as Vec3, margin, orient, labels, connector,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
  };
}

const fmt = (v: number) => v.toFixed(0);
log(`# SplitSTL — test report (${new Date().toISOString()})\n`);
log('| Model | Config | Triangles | Repair | Size (mm) | Parts | Connectors | Solid parts | Fit | Volume loss | Time | Warnings |');
log('|---|---|---|---|---|---|---|---|---|---|---|---|');

for (const item of catalog) {
  if (only.size && !only.has(item.id)) continue;
  try {
    // 1. Source file → STL.
    let stlPath = join(SRC, item.source);
    if (!/\.stl$/i.test(stlPath)) {
      const conv = join(SRC, 'converted', item.id + '.stl');
      execFileSync(PY, [join('gpu', 'convert.py'), stlPath, conv, ...(item.yUp ? ['--y-up'] : [])], { stdio: 'pipe' });
      stlPath = conv;
    }
    let soup = parseSTL(readFileSync(stlPath));
    const sourceTriangles = soup.length / 9;

    // 2. Watertight check; GPU rebuild when the browser-side repair is not enough.
    let repair: 'none' | 'auto' | 'gpu' = 'none';
    try {
      if (checkMesh(wasm, soup).repaired) repair = 'auto';
    } catch {
      const out = join(SRC, 'repaired', item.id + '.stl');
      execFileSync(PY, [join('gpu', 'repair.py'), stlPath, out, '--resolution', '512', '--max-triangles', String(WEB_TRIANGLES)], { stdio: 'pipe' });
      soup = parseSTL(readFileSync(out));
      checkMesh(wasm, soup);
      repair = 'gpu';
    }

    // 3. Lighten for the web.
    const light = lighten(wasm, soup, item.maxTriangles ?? WEB_TRIANGLES);
    soup = light.soup;
    const triangles = soup.length / 9;


    // 4. Gallery configuration + test matrix.
    const configs = [
      { label: `catalog · ${item.printer} · ${item.connector.type}`, printer: item.printer, connector: item.connector, orient: item.orient ?? true, labels: item.labels ?? true },
      ...MATRIX,
    ];
    for (const cfg of configs) {
      const params = plan(soup, item, cfg.printer, cfg.connector, cfg.orient, cfg.labels);
      const t0 = performance.now();
      const res = runSplit(wasm, soup, params, { forExport: true });
      const ms = performance.now() - t0;
      const v = validate(res, res.volume);
      const conn = cfg.connector.type === 'pins' ? res.pins.reduce((s, p) => s + p.count, 0) : res.connectors.length;
      log(
        `| ${item.id} | ${cfg.label} | ${triangles.toLocaleString('en-US')}${light.from !== triangles ? ` (from ${light.from.toLocaleString('en-US')})` : ''} | ${repair} | ` +
          `${res.modelSize.map(fmt).join('×')} | ${res.parts.length} | ${conn} | ${v.solid}/${res.parts.length}${v.allSolid ? '' : ' ❌'} | ${v.allFit ? '✓' : '❌'} | ` +
          `${v.volumeLossPct.toFixed(2)} % | ${(ms / 1000).toFixed(1)} s | ${res.warnings.map((w) => w.code).join(', ') || '–'} |`,
      );
    }

    console.log(`  -> ${item.id}: ${sourceTriangles} source triangles`);
  } catch (e) {
    log(`| ${item.id} | FAILED | – | – | – | – | – | – | – | – | – | ${(e as Error).message?.slice(0, 120)} |`);
  }
}

writeFileSync(join(SRC, only.size ? `test-report-${[...only].join('_')}.md` : 'test-report.md'), report.join('\n') + '\n');
console.log('report written to examples-src/test-report.md');
