// Precomputes the landing-page animation from a model:
//   node dist-server/scripts/build-hero.mjs <model.stl | torus-knot> [maxTriangles] [printerId] [widestMm]
// Writes public/hero/scene.bin.gz (decoded by src/shared/hero.ts).
import Module from 'manifold-3d';
import * as THREE from 'three';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { buildManifold, extractMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { encodeHero } from '../src/shared/hero';
import { autoGrid, effectiveBed, evenCuts, PRINTERS } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { SplitParams, Vec3, Warning } from '../src/shared/types';

const [file, maxArg = '90000', printer = 'bambu-a1mini', widestArg] = process.argv.slice(2);
const w = await Module();
w.setup();
let soup: Float32Array;
if (file === 'torus-knot') {
  // Same knot as the landing page's live fallback demo.
  const g = new THREE.TorusKnotGeometry(110, 34, 240, 36, 2, 3).toNonIndexed();
  soup = new Float32Array(g.getAttribute('position').array as ArrayLike<number>);
} else soup = parseSTL(readFileSync(file));
console.log(`source: ${(soup.length / 9).toLocaleString('en-US')} triangles`);

// Lighten with Manifold's topology-preserving simplification.
const target = Number(maxArg);
{
  const warnings: Warning[] = [];
  const m = buildManifold(w, soup, warnings);
  const bb = m.boundingBox();
  const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
  let best = m;
  for (let tol = diag * 2e-4, i = 0; i < 16 && best.numTri() > target; i++, tol *= 1.5) {
    const s = m.simplify(tol);
    if (best !== m) best.delete();
    best = s;
  }
  const mesh = extractMesh(best);
  soup = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) soup.set(mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3), i * 3);
  console.log(`lightened: ${(soup.length / 9).toLocaleString('en-US')} triangles`);
}

const raw = transformSoup(soup, [0, 0, 0], 1).size;
const scale = widestArg ? Number(widestArg) / Math.max(...raw) : 1;
const size = raw.map((v) => v * scale) as Vec3;
const bed = PRINTERS.find((p) => p.id === printer)!.bed;
const connector = { type: 'pins' as const, diameter: 6, depth: 10, clearance: 0.15 };
const n = autoGrid(size, effectiveBed(bed, 5, connector), true);
const params: SplitParams = {
  rotation: [0, 0, 0], scale, bed, margin: 5, orient: true, labels: true, connector,
  cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
};
const res = runSplit(w, soup, params, { forExport: false });
const pins = res.pins.reduce((s, p) => s + p.count, 0);
const bin = encodeHero({ size: res.modelSize, grid: res.grid, parts: res.parts, connectors: res.connectors, pins });
const gz = gzipSync(bin, { level: 9 });
mkdirSync('public/hero', { recursive: true });
writeFileSync('public/hero/scene.bin.gz', gz);
console.log(`${res.parts.length} parts, ${pins} pins, grid ${res.grid.join('×')}, ${res.parts.reduce((s, p) => s + p.mesh.indices.length / 3, 0).toLocaleString('en-US')} triangles → ${(bin.length / 1e6).toFixed(2)} MB raw, ${(gz.length / 1e6).toFixed(2)} MB gz`);
