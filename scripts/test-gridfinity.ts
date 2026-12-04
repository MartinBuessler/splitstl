// Gridfinity generator: bins and baseplates are closed solids with the standard footprint and height, the expected
// compartments and through holes, a bin seats in a baseplate pocket and on a lipped bin without overlapping, and
// builds are fast enough for a live preview.
// node scripts/run-ts.mjs scripts/test-gridfinity.ts   (STL samples in node_modules/.cache/gridfinity/)
import Module from 'manifold-3d';
import type { Manifold } from 'manifold-3d';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  type BaseplateParams,
  type BinParams,
  buildBaseplate,
  buildBin,
  DEFAULT_BASEPLATE,
  DEFAULT_BIN,
  GF,
  gridForDrawer,
  makeBaseplate,
  makeBin,
  normalizeBaseplate,
  normalizeBin,
} from '../src/shared/gridfinity';
import { meshToSTL } from '../src/shared/stl';
import type { MeshData } from '../src/shared/types';

const wasm = await Module();
wasm.setup();
const out = 'node_modules/.cache/gridfinity';
mkdirSync(out, { recursive: true });

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;
const fmt = (v: number[]) => v.map((x) => x.toFixed(2)).join(' x ');
const ms = (t: number) => Math.round(performance.now() - t);

/** Rebuilds a Manifold from the exported mesh (what a slicer or the split engine would receive) and measures it. */
function inspect(mesh: MeshData, sliceZ?: number) {
  const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
  const parts = m.decompose();
  let contours = 0;
  if (sliceZ !== undefined) {
    const cs = m.slice(sliceZ);
    contours = cs.numContour();
    cs.delete();
  }
  const r = { status: m.status(), volume: m.volume(), genus: m.genus(), bodies: parts.length, tris: mesh.indices.length / 3, contours };
  for (const p of parts) p.delete();
  m.delete();
  return r;
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— bins');
const bins: { name: string; p: Partial<BinParams>; maxMs?: number }[] = [
  { name: 'default', p: DEFAULT_BIN },
  { name: '1x1x2-nolip', p: { gx: 1, gy: 1, units: 2, lip: false, dividersX: 0, dividersY: 0, scoop: false, labelTab: false } },
  { name: '3x2x6-dividers-scoop-label', p: { gx: 3, gy: 2, units: 6, dividersX: 2, dividersY: 1, scoop: true, labelTab: true, lip: true } },
  { name: '4x4x6-3x3-magnets-lip', p: { gx: 4, gy: 4, units: 6, dividersX: 2, dividersY: 2, magnets: true, lip: true, scoop: true, labelTab: true }, maxMs: 1500 },
  { name: '2x2x3-solid-magnets-screws', p: { gx: 2, gy: 2, units: 3, solid: true, magnets: true, screws: true, lip: true } },
  { name: '1x1x12-wall0.8-nolip-scoop', p: { gx: 1, gy: 1, units: 12, wall: 0.8, dividersY: 2, lip: false, scoop: true, labelTab: true } },
  { name: '2x1x2-wall2.4-floor-max', p: { gx: 2, gy: 1, units: 2, wall: 2.4, dividersX: 3, floor: 99, lip: true, magnets: true, screws: true } },
  { name: '8x8x12-max', p: { gx: 8, gy: 8, units: 12, dividersX: 99, dividersY: 99, magnets: true, screws: true, wall: 2.4 }, maxMs: 4000 },
];
for (const { name, p, maxMs } of bins) {
  const t = performance.now();
  const r = buildBin(wasm, p);
  const took = ms(t);
  const q = r.params;
  const n = (q.dividersX + 1) * (q.dividersY + 1);
  const info = inspect(r.mesh, r.floorZ + 0.5);
  const want = [q.gx * 42 - 0.5, q.gy * 42 - 0.5, q.units * 7 + (q.lip ? GF.lipHeight : 0)];
  console.log(
    `${name}: ${fmt(r.size)} mm, ${(r.volume / 1000).toFixed(1)} cm³, ${info.tris} tris, ${q.solid ? 'solid' : `${r.compartments.length} compartments`}, ` +
      `${r.tabs.length} tabs, scoop r ${r.scoopRadius.toFixed(1)}, floor ${r.floorZ.toFixed(2)} — ${took} ms`,
  );
  check(info.status === 'NoError' && info.volume > 0 && near(info.volume, r.volume, r.volume * 1e-4), `${name}: closed manifold (${info.status}, volume ${info.volume.toFixed(0)} mm³)`);
  check(info.bodies === 1 && info.genus === 0, `${name}: one body, no tunnels (bodies ${info.bodies}, genus ${info.genus})`);
  check(r.size.every((v, i) => near(v, want[i])), `${name}: size ${fmt(r.size)} = ${fmt(want)}`);
  if (!q.solid) {
    check(r.compartments.length === n && info.contours === n + 1, `${name}: ${n} compartments (slice above the floor has ${info.contours - 1} openings)`);
    const inside = r.tabs.every((t, i) => {
      const c = r.compartments[i];
      return t.d >= 2 && t.y - t.d / 2 >= c.y - c.d / 2 - 1e-6 && t.y + t.d / 2 <= c.y + c.d / 2 + 1e-6 && t.z > r.floorZ && t.z <= want[2];
    });
    check((q.labelTab ? r.tabs.length === n || r.tabs.length === 0 : r.tabs.length === 0) && inside, `${name}: ${r.tabs.length} label surfaces inside their compartments`);
  } else check(info.contours === 1, `${name}: solid block (slice above the floor is one region)`);
  if (maxMs) check(took < maxMs, `${name}: built in ${took} ms (< ${maxMs})`);
  writeFileSync(`${out}/bin-${name}.stl`, meshToSTL(r.mesh, `Gridfinity bin ${name}`));
}

// The dividers and scoop really are inside: a 3x2 bin with dividers holds less than one without.
{
  const a = buildBin(wasm, { gx: 3, gy: 2, units: 6, dividersX: 2, dividersY: 1, scoop: false, labelTab: false });
  const b = buildBin(wasm, { gx: 3, gy: 2, units: 6, dividersX: 0, dividersY: 0, scoop: false, labelTab: false });
  const c = buildBin(wasm, { gx: 3, gy: 2, units: 6, dividersX: 2, dividersY: 1, scoop: true, labelTab: true });
  check(a.volume > b.volume + 1000 && c.volume > a.volume + 1000, `dividers, scoop and tabs add material (${b.volume.toFixed(0)} < ${a.volume.toFixed(0)} < ${c.volume.toFixed(0)} mm³)`);
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— baseplates');
const plates: { name: string; p: Partial<BaseplateParams>; genus: number; size: [number, number]; maxMs?: number }[] = [
  { name: 'default', p: DEFAULT_BASEPLATE, genus: 16, size: [168, 168] },
  { name: '1x1', p: { gx: 1, gy: 1 }, genus: 1, size: [42, 42] },
  { name: '6x6-magnets', p: { gx: 6, gy: 6, magnets: true }, genus: 0, size: [252, 252], maxMs: 1500 },
  { name: '6x6-magnets-screws', p: { gx: 6, gy: 6, magnets: true, screws: true }, genus: 144, size: [252, 252], maxMs: 1500 },
  { name: '3x2-screws', p: { gx: 3, gy: 2, screws: true }, genus: 24, size: [126, 84] },
  { name: 'drawer-460x380', p: { fitMm: [460, 380] }, genus: 90, size: [459.5, 379.5], maxMs: 3000 },
];
for (const { name, p, genus, size, maxMs } of plates) {
  const t = performance.now();
  const r = buildBaseplate(wasm, p);
  const took = ms(t);
  const info = inspect(r.mesh);
  const height = r.floor + 5 - GF.plateTrim;
  console.log(`${name}: ${r.gx}x${r.gy} cells, ${fmt(r.size)} mm, padding ${fmt(r.padding)}, floor ${r.floor}, ${(r.volume / 1000).toFixed(1)} cm³, ${info.tris} tris — ${took} ms`);
  check(info.status === 'NoError' && info.volume > 0 && near(info.volume, r.volume, r.volume * 1e-4), `${name}: closed manifold (${info.status}, volume ${info.volume.toFixed(0)} mm³)`);
  check(info.bodies === 1 && info.genus === genus, `${name}: one body with ${genus} through holes (bodies ${info.bodies}, genus ${info.genus})`);
  check(near(r.size[0], size[0]) && near(r.size[1], size[1]) && near(r.size[2], height), `${name}: size ${fmt(r.size)} = ${fmt([...size, height])}`);
  if (maxMs) check(took < maxMs, `${name}: built in ${took} ms (< ${maxMs})`);
  writeFileSync(`${out}/plate-${name}.stl`, meshToSTL(r.mesh, `Gridfinity baseplate ${name}`));
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— fit');
const overlap = (a: Manifold, b: Manifold) => {
  const i = a.intersect(b);
  const v = i.volume();
  i.delete();
  return v;
};
const moved = (m: Manifold, v: [number, number, number], f: (x: Manifold) => number) => {
  const t = m.translate(v);
  try {
    return f(t);
  } finally {
    t.delete();
  }
};

for (const [label, bp, bb] of [
  ['1x1 bin in a 1x1 plate', { gx: 1, gy: 1 }, { gx: 1, gy: 1, units: 3, lip: true }],
  ['1x1 magnet bin in a 1x1 magnet plate', { gx: 1, gy: 1, magnets: true }, { gx: 1, gy: 1, units: 3, magnets: true }],
  ['2x2 bin in a 2x2 magnet+screw plate', { gx: 2, gy: 2, magnets: true, screws: true }, { gx: 2, gy: 2, units: 4, magnets: true, screws: true, dividersX: 1 }],
] as [string, Partial<BaseplateParams>, Partial<BinParams>][]) {
  const plate = makeBaseplate(wasm, bp);
  const bin = makeBin(wasm, bb);
  const top = plate.solid.boundingBox().max[2];
  const seated = (dx: number, dz: number) => moved(bin.solid, [dx, 0, plate.seatZ + dz], (b) => overlap(plate.solid, b));
  const v0 = seated(0, 0), vDown = seated(0, -0.3), vSide = seated(0.3, 0);
  check(plate.seatZ < top && plate.seatZ + GF.footHeight < top, `${label}: base nested (underside z ${plate.seatZ.toFixed(2)}, foot top ${(plate.seatZ + GF.footHeight).toFixed(2)} < plate top ${top.toFixed(2)})`);
  check(v0 < 0.05, `${label}: seated without overlap (${v0.toFixed(4)} mm³)`);
  check(vDown > 1 && vSide > 1, `${label}: snug — 0.3 mm lower overlaps ${vDown.toFixed(1)} mm³, 0.3 mm sideways ${vSide.toFixed(1)} mm³`);
  plate.solid.delete();
  bin.solid.delete();
}

{
  const lower = makeBin(wasm, { gx: 1, gy: 1, units: 3, lip: true, dividersX: 1 });
  const upper = makeBin(wasm, { gx: 1, gy: 1, units: 2, lip: true, magnets: true });
  const z = 3 * GF.unit - GF.stackSink;
  const at = (dx: number, dz: number) => moved(upper.solid, [dx, 0, z + dz], (b) => overlap(lower.solid, b));
  const v0 = at(0, 0), vDown = at(0, -0.3), vSide = at(0.3, 0);
  check(v0 < 0.05, `stacking: a bin seats on a lipped bin at z ${z.toFixed(2)} without overlap (${v0.toFixed(4)} mm³)`);
  check(vDown > 1 && vSide > 1, `stacking: snug — 0.3 mm lower overlaps ${vDown.toFixed(1)} mm³, 0.3 mm sideways ${vSide.toFixed(1)} mm³`);
  const top = upper.solid.translate([0, 0, z]);
  const pair = wasm.Manifold.compose([lower.solid, top]);
  writeFileSync(`${out}/stack-1x1.stl`, meshToSTL(meshOf(pair), 'Gridfinity stack'));
  pair.delete();
  top.delete();
  lower.solid.delete();
  upper.solid.delete();
}
{
  // Assembly preview: a 2x1 bin and two 1x1 bins seated in a 3x2 plate.
  const plate = makeBaseplate(wasm, { gx: 3, gy: 2, magnets: true });
  const a = makeBin(wasm, { gx: 2, gy: 1, units: 6, dividersX: 1, magnets: true });
  const b = makeBin(wasm, { gx: 1, gy: 1, units: 3, magnets: true });
  const parts = [plate.solid, a.solid.translate([-21, -21, plate.seatZ]), b.solid.translate([42, -21, plate.seatZ]), b.solid.translate([42, 21, plate.seatZ])];
  const all = wasm.Manifold.compose(parts);
  writeFileSync(`${out}/assembly-3x2.stl`, meshToSTL(meshOf(all), 'Gridfinity assembly'));
  all.delete();
  for (const p of parts) p.delete();
  a.solid.delete();
  b.solid.delete();
}

function meshOf(m: Manifold): MeshData {
  const g = m.getMesh();
  return { positions: g.vertProperties, indices: new Uint32Array(g.triVerts) };
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— parameters');
{
  const q = normalizeBin({ gx: 20, gy: 0, units: 1, wall: 9, dividersX: 99, dividersY: -3, floor: -1 });
  check(q.gx === 8 && q.gy === 1 && q.units === 2 && q.wall === 2.4 && q.dividersY === 0 && q.floor === 0.8, `bin params clamped (gx ${q.gx}, gy ${q.gy}, units ${q.units}, wall ${q.wall}, floor ${q.floor})`);
  const inner = q.gx * 42 - 0.5 - 2 * q.wall;
  const cw = (n: number) => (inner - n * GF.divider) / (n + 1);
  check(cw(q.dividersX) >= 10 && cw(q.dividersX + 1) < 10, `dividers bounded by the 10 mm minimum compartment (${q.dividersX} on an 8-wide bin, ${cw(q.dividersX).toFixed(2)} mm each)`);
  const d = normalizeBin({});
  check(d.floor === 2 && near(GF.footBlock + d.floor, GF.baseHeight, 1e-9), 'default floor top at the standard 7 mm');
  const r = normalizeBaseplate({ gx: 40, gy: 0.2 });
  check(r.gx === 10 && r.gy === 1, `plate params clamped (gx ${r.gx}, gy ${r.gy})`);
  const throws = (f: () => unknown) => {
    try {
      f();
      return false;
    } catch (e) {
      return e instanceof RangeError;
    }
  };
  check(
    throws(() => buildBin(wasm, { gx: NaN })) && throws(() => buildBin(wasm, { units: Infinity })) && throws(() => buildBin(wasm, { wall: 1e9 })) &&
      throws(() => buildBin(wasm, { gx: '3' as unknown as number })) && throws(() => buildBaseplate(wasm, { fitMm: [30, 300] })) &&
      throws(() => buildBaseplate(wasm, { fitMm: [5000, 300] })),
    'absurd values rejected with RangeError',
  );
  const g = gridForDrawer([460, 380]);
  check(g.gx === 10 && g.gy === 9 && near(g.padding[0], 19.75, 1e-9) && near(g.padding[1], 0.75, 1e-9) && !g.capped, `drawer 460x380 -> ${g.gx}x${g.gy}, padding ${fmt(g.padding)}`);
  const big = gridForDrawer([700, 42.5]);
  check(big.gx === 10 && big.gy === 1 && big.capped && near(big.padding[1], 0), `drawer 700x42.5 -> ${big.gx}x${big.gy} capped, padding ${fmt(big.padding)}`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
