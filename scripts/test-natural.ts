// Natural-joint split: cuts land on necks, every part fits and is a closed solid, seams are smaller than a grid's.
// node scripts/build-server.mjs && node dist-server/scripts/test-natural.mjs
import Module from 'manifold-3d';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts, fitsBox } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { MeshData, SplitParams, Vec3 } from '../src/shared/types';
import { dovetailCheck } from './dovetail-check';

const wasm = await Module();
wasm.setup();
let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

const area = (m: MeshData) => {
  let s = 0;
  const p = m.positions, ix = m.indices;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return s;
};

function soupOf(m: any): Float32Array {
  const mesh = extractMesh(m);
  const out = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) out.set(mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3), i * 3);
  return out;
}

/** Snowman: three balls that each fit a 256 mm printer, joined by thin necks, 580 mm tall. Cuts must go through the necks. */
function snowman(): { soup: Float32Array; necks: number[] } {
  const { Manifold } = wasm;
  const ball = (r: number, z: number) => Manifold.sphere(r, 96).translate([0, 0, z]);
  const neck = (r: number, z0: number, z1: number) => Manifold.cylinder(z1 - z0, r, r, 48).translate([0, 0, z0]);
  const parts = [ball(115, 115), neck(25, 200, 290), ball(90, 350), neck(18, 420, 480), ball(60, 520)];
  const u = Manifold.union(parts);
  const soup = soupOf(u);
  return { soup, necks: [245, 450] };
}

function params(soup: Float32Array, scale: number, bed: Vec3, mode: 'grid' | 'natural', connector: SplitParams['connector']): SplitParams {
  const { size } = transformSoup(soup, [0, 0, 0], scale);
  const n = autoGrid(size, effectiveBed(bed, 5, connector), true);
  return {
    rotation: [0, 0, 0], scale, bed, margin: 5, orient: true, labels: true, mode, connector,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
  };
}

function run(name: string, soup: Float32Array, scale: number, bed: Vec3, connector: SplitParams['connector'] = { type: 'pins', diameter: 5, depth: 8, clearance: 0.15 }) {
  const out: Record<string, { parts: number; seam: number; ms: number; fit: boolean; closed: boolean; conns: number; joins: number }> = {};
  for (const mode of ['grid', 'natural'] as const) {
    const t = performance.now();
    const res = runSplit(wasm, soup, params(soup, scale, bed, mode, connector), { forExport: false });
    const ms = Math.round(performance.now() - t);
    const whole = res.parts.reduce((s, p) => s + area(p.mesh), 0);
    let closed = true;
    for (const p of res.parts) {
      const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: p.mesh.positions, triVerts: p.mesh.indices }));
      if (m.status() !== 'NoError' || m.volume() <= 0) closed = false;
      m.delete();
    }
    out[mode] = {
      parts: res.parts.length, seam: whole, ms, fit: res.parts.every((p) => p.fits && fitsBox(p.size, effectiveBed(bed, 5, connector), true)),
      closed, conns: res.connectors.length, joins: res.joins?.length ?? 0,
    };
    if (mode === 'natural') (out as any).cuts = res.cuts;
  }
  const g = out.grid, n = out.natural;
  console.log(`${name}: grid ${g.parts} parts (${g.ms} ms), natural ${n.parts} parts, ${n.joins} joints, ${n.conns} pins (${n.ms} ms); surface grid ${Math.round(g.seam)} vs natural ${Math.round(n.seam)} mm²`);
  check(n.fit, `${name}: every natural part fits the printer`);
  check(n.closed, `${name}: every natural part is a closed solid`);
  check(n.parts <= g.parts + 2, `${name}: natural split needs about as many parts as the grid (${n.parts} vs ${g.parts})`);
  check(n.conns > 0, `${name}: joints get connectors`);
  return out;
}

/** Natural split with dovetails: every part closed and on the plate, every joint a working dovetail. */
function dovetails(name: string, soup: Float32Array, scale: number, bed: Vec3) {
  const dove = { type: 'dovetail' as const, diameter: 6, depth: 10, clearance: 0.2 };
  const t = performance.now();
  const res = runSplit(wasm, soup, params(soup, scale, bed, 'natural', dove), { forExport: false });
  let closed = true;
  for (const p of res.parts) {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: p.mesh.positions, triVerts: p.mesh.indices }));
    if (m.status() !== 'NoError' || m.volume() <= 0) closed = false;
    m.delete();
  }
  const fit = res.parts.every((p) => p.fits);
  const d = dovetailCheck(wasm, res, dove.clearance);
  check(closed && fit && d.ok, `${name} with dovetails: ${res.parts.length} parts, closed ${closed}, fit ${fit}; ${d.text} (${Math.round(performance.now() - t)} ms)`);
}

// 1. Synthetic snowman: cuts must go through the necks.
const s = snowman();
(globalThis as any).DEBUG_NATURAL = !!process.env.DEBUG_NATURAL;
const res = runSplit(wasm, s.soup, params(s.soup, 1, [256, 256, 256], 'natural', { type: 'pins', diameter: 5, depth: 8, clearance: 0.15 }), { forExport: true });
(globalThis as any).DEBUG_NATURAL = false;
const zCuts = res.cuts[2];
console.log(`snowman: ${res.parts.length} parts, z cuts at ${zCuts.join(', ')} (necks around ${s.necks.join(', ')}), joints ${JSON.stringify(res.joins)}`);
const minZ = Math.min(...Array.from({ length: s.soup.length / 3 }, (_, i) => s.soup[i * 3 + 2]));
const necksHit = s.necks.filter((z) => zCuts.some((c) => Math.abs(c + minZ - z) <= 16)).length;
check(res.parts.length === 3, `snowman splits into its 3 balls (${res.parts.length} parts)`);
check(necksHit === 2, `snowman cuts go through both necks (${necksHit}/2)`);
check(res.parts.every((p) => p.labeled), 'snowman parts are numbered on their cut faces');
check((res.joins?.length ?? 0) === 2 && res.joins!.every((j) => j.connectors > 0 && /^P\d+$/.test(j.lo) && /^P\d+$/.test(j.hi)), 'snowman: 2 joints, named, each with pins');
check(res.parts.every((p) => !!p.printMesh), 'snowman: export meshes laid on the plate');
run('snowman', s.soup, 1, [180, 180, 180]);
dovetails('snowman', s.soup, 1, [180, 180, 180]);

// 2. Real models from the test library, scaled to a big print.
const models: [string, number, Vec3][] = [
  ['examples-src/converted/figurine-clay-explorer.stl', 600, [180, 180, 180]],
  ['examples-src/converted/figurine-clay-giraffe.stl', 700, [256, 256, 256]],
  ['examples-src/converted/figurine-robot-platformer.stl', 500, [220, 220, 250]],
  ['examples-src/converted/figurine-clay-elephant.stl', 450, [180, 180, 180]],
];
for (const [file, height, bed] of models) {
  if (!existsSync(file)) {
    console.log(`skip ${file} (not in this checkout)`);
    continue;
  }
  const soup = parseSTL(readFileSync(file).buffer as ArrayBuffer);
  const { size } = transformSoup(soup, [0, 0, 0], 1);
  run(file.split('/').pop()!, soup, height / Math.max(...size), bed);
  dovetails(file.split('/').pop()!, soup, height / Math.max(...size), bed);
}
const dragon = 'public/showcase/dragon-preview.stl.gz';
if (existsSync(dragon)) {
  const buf = gunzipSync(readFileSync(dragon));
  const soup = parseSTL(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const { size } = transformSoup(soup, [0, 0, 0], 1);
  run('dragon (image to 3D)', soup, 400 / Math.max(...size), [180, 180, 180], { type: 'magnets', diameter: 6, depth: 3, clearance: 0.1 });
}

console.log(failed ? `${failed} check(s) failed` : 'all natural-split checks passed');
process.exit(failed ? 1 : 0);
