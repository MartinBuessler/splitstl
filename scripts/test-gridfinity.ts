// Gridfinity generator: bins and baseplates are closed solids with the standard footprint and height, the expected
// compartments and through holes, a bin seats in a baseplate pocket and on a lipped bin without overlapping, and
// builds are fast enough for a live preview. Then the drawer fit (cells, half cells, border), the tiles that fit a
// printer bed (closed, within the bed, together the whole plate, connector keys), half-grid bins and plates, tool
// inserts (pockets in a solid bin) and the photo pipeline on a synthetic photo (sheet corners, outline sizes in mm).
// node scripts/run-ts.mjs scripts/test-gridfinity.ts   (STL samples in node_modules/.cache/gridfinity/)
import Module from 'manifold-3d';
import type { Manifold } from 'manifold-3d';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  type BaseplateParams,
  type BinParams,
  binHoleSpots,
  buildBaseplate,
  buildBin,
  buildKeys,
  buildTile,
  DEFAULT_BASEPLATE,
  DEFAULT_BIN,
  type DrawerFitOptions,
  drawerLayout,
  GF,
  gridForDrawer,
  gridLayout,
  layoutSize,
  makeBaseplate,
  makeBin,
  makePlate,
  normalizeBaseplate,
  normalizeBin,
  planTiles,
  type PlateLayout,
} from '../src/shared/gridfinity';
import { buildInsert, unitsFor } from '../src/shared/gridfinity-insert';
import { detectSheet, findOutlines, rectify, rectifyScale, sheetSize } from '../src/shared/cutout';
import { PRINTERS } from '../src/shared/plan';
import { meshToSTL } from '../src/shared/stl';
import type { MeshData } from '../src/shared/types';
import { encodePng, FIXTURE_CORNERS, FIXTURE_SHAPES, syntheticPhoto } from './gridfinity-fixture.mjs';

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
// ---------------------------------------------------------------------------------------------------------------------
console.log('— drawer fit');
{
  const sumOf = (a: number[]) => a.reduce((n, v) => n + v, 0);
  const cases: { mm: [number, number]; o: DrawerFitOptions; cols: [number, number]; rows: [number, number]; pad: number[]; gx: number; gy: number }[] = [
    // [full cells, half cells] per axis, then the expected border (left, right, front, back).
    { mm: [460, 380], o: {}, cols: [10, 0], rows: [9, 0], pad: [19.75, 19.75, 0.75, 0.75], gx: 10, gy: 9 },
    { mm: [460, 380], o: { fill: 'half' }, cols: [10, 1], rows: [9, 0], pad: [9.25, 9.25, 0.75, 0.75], gx: 10.5, gy: 9 },
    { mm: [300, 200], o: { center: false }, cols: [7, 0], rows: [4, 0], pad: [0, 5.5, 0, 31.5], gx: 7, gy: 4 },
    { mm: [300, 200], o: { center: false, fill: 'half' }, cols: [7, 0], rows: [4, 1], pad: [0, 5.5, 0, 10.5], gx: 7, gy: 4.5 },
    { mm: [300, 200], o: { half: true }, cols: [0, 14], rows: [0, 9], pad: [2.75, 2.75, 5.25, 5.25], gx: 7, gy: 4.5 },
    { mm: [42.5, 2000], o: { fill: 'half' }, cols: [1, 0], rows: [47, 1], pad: [0, 0, 2.25, 2.25], gx: 1, gy: 47.5 },
  ];
  for (const c of cases) {
    const d = drawerLayout(c.mm, c.o);
    const count = (a: number[]) => [a.filter((v) => v === 42).length, a.filter((v) => v === 21).length];
    const ok =
      count(d.cols).join() === c.cols.join() && count(d.rows).join() === c.rows.join() && d.pad.every((p, i) => near(p, c.pad[i], 1e-6)) &&
      near(d.gx, c.gx, 1e-9) && near(d.gy, c.gy, 1e-9);
    const size = layoutSize(d);
    check(ok && near(size[0], c.mm[0] - 0.5, 1e-6) && near(size[1], c.mm[1] - 0.5, 1e-6),
      `drawer ${c.mm.join('×')} ${JSON.stringify(c.o)} → ${d.gx} × ${d.gy} (cells ${count(d.cols).join('+½')} / ${count(d.rows).join('+½')}), border ${d.pad.map((p) => p.toFixed(2)).join(' ')}, plate ${fmt(size)}`);
  }
  // Any drawer: plate = drawer - 0.5, the leftover border is smaller than a cell (than a half cell with half fill).
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const mm: [number, number] = [42.5 + ((i * 7919) % 1950), 42.5 + ((i * 104729) % 1950)];
    for (const [o, limit] of [[{}, 42], [{ fill: 'half' }, 21], [{ half: true }, 21], [{ center: false }, 42]] as [DrawerFitOptions, number][]) {
      const d = drawerLayout(mm, o);
      const s = layoutSize(d);
      const rest = [d.pad[0] + d.pad[1], d.pad[2] + d.pad[3]];
      if (!near(s[0], mm[0] - 0.5, 1e-6) || !near(s[1], mm[1] - 0.5, 1e-6) || rest.some((r) => r >= limit) || sumOf(d.cols) + rest[0] > mm[0]) bad++;
    }
  }
  check(bad === 0, `1600 random drawers: plate = drawer − 0.5, border always smaller than the next cell (${bad} bad)`);
}

console.log('— tiles');
const bedOf = (id: string) => PRINTERS.find((p) => p.id === id)!.bed.slice(0, 2) as [number, number];
{
  const plans: { label: string; layout: PlateLayout; bed: [number, number]; tiles: number; turn?: boolean }[] = [
    { label: '460×380 drawer on an A1 mini', layout: drawerLayout([460, 380]), bed: bedOf('bambu-a1mini'), tiles: 9 },
    { label: '460×380 drawer on a P1S', layout: drawerLayout([460, 380]), bed: bedOf('bambu-p1s'), tiles: 4 },
    { label: '460×380 drawer on an MK4 (250×210)', layout: drawerLayout([460, 380]), bed: bedOf('prusa-mk4'), tiles: 6 },
    { label: '460×380 half cells on a Prusa XL', layout: drawerLayout([460, 380], { fill: 'half' }), bed: bedOf('prusa-xl'), tiles: 4 },
    { label: '100×100 drawer on a Mars 5 (153×77)', layout: drawerLayout([100, 100]), bed: bedOf('mars5'), tiles: 2 },
    { label: '60×130 drawer on a Mars 5, turned', layout: drawerLayout([60, 130]), bed: bedOf('mars5'), tiles: 1, turn: true },
    { label: '1200×600 half grid on a K1 Max', layout: drawerLayout([1200, 600], { half: true }), bed: bedOf('k1max'), tiles: 15 },
    { label: '4×4 grid on an Ender-3', layout: gridLayout(4, 4), bed: bedOf('ender3'), tiles: 1 },
  ];
  for (const p of plans) {
    const plan = planTiles(p.layout, p.bed);
    const [W, D] = layoutSize(p.layout);
    const use = [p.bed[0] - GF.bedMargin, p.bed[1] - GF.bedMargin];
    const fitsBed = plan.tiles.every((t) => (t.size[0] <= use[0] + 1e-6 && t.size[1] <= use[1] + 1e-6) || (t.size[0] <= use[1] + 1e-6 && t.size[1] <= use[0] + 1e-6));
    // Tiles cover the plate exactly, edge to edge, on cell boundaries.
    const row0 = plan.tiles.filter((t) => t.r0 === 0), col0 = plan.tiles.filter((t) => t.c0 === 0);
    const cover = near(row0.reduce((n, t) => n + t.size[0], 0), W, 1e-6) && near(col0.reduce((n, t) => n + t.size[1], 0), D, 1e-6);
    const lower = Math.ceil((W * D) / (use[0] * use[1]) - 1e-9);
    check(plan.fits && fitsBed && cover && plan.tiles.length === p.tiles && plan.tiles.length >= lower && (!p.turn || plan.tiles.some((t) => t.turn)),
      `${p.label}: ${plan.nx} × ${plan.ny} = ${plan.tiles.length} tiles (≥ ${lower}), largest ${fmt([Math.max(...plan.tiles.map((t) => t.size[0])), Math.max(...plan.tiles.map((t) => t.size[1]))])} mm ≤ bed ${fmt(use)}${plan.tiles.some((t) => t.turn) ? ', turned' : ''}`);
  }
  const huge = planTiles({ cols: [42], rows: [42], pad: [60, 60, 0, 0] }, bedOf('mars5'));
  check(!huge.fits, 'a cell with a border wider than the bed is reported as not fitting');
}

{
  // Tiles of a real plate: closed, each within the bed, together exactly the plate's volume.
  const layout = drawerLayout([460, 380]);
  const plan = planTiles(layout, bedOf('bambu-a1mini'));
  const t0 = performance.now();
  const full = makePlate(wasm, layout, {});
  const fullVol = full.solid.volume();
  full.solid.delete();
  let vol = 0, closed = 0, inBed = 0;
  for (const tile of plan.tiles) {
    const r = buildTile(wasm, layout, {}, tile);
    const info = inspect(r.mesh);
    if (info.status === 'NoError' && info.bodies === 1 && info.volume > 0) closed++;
    const use = GF.bedMargin;
    if ((r.size[0] <= 180 - use + 1e-6 && r.size[1] <= 180 - use + 1e-6) && near(r.size[0], tile.size[0], 0.01) && near(r.size[1], tile.size[1], 0.01)) inBed++;
    vol += r.volume;
    if (tile.name === 'B2') writeFileSync(`${out}/tile-460x380-B2.stl`, meshToSTL(r.mesh, 'Gridfinity tile B2'));
  }
  check(closed === plan.tiles.length, `460×380 on an A1 mini: ${closed}/${plan.tiles.length} tiles are closed single bodies`);
  check(inBed === plan.tiles.length, `every tile mesh is within 175 × 175 mm and the size the plan says`);
  check(near(vol, fullVol, fullVol * 1e-5), `tiles together = the whole plate (${vol.toFixed(0)} vs ${fullVol.toFixed(0)} mm³) — ${ms(t0)} ms`);
}
{
  // Connectors: key slots across every seam, keys that fit them, a floor added to an open plate.
  const layout = drawerLayout([200, 130], { fill: 'half' });
  const plan = planTiles(layout, bedOf('bambu-a1mini'));
  const opts = { connectors: true };
  const full = makePlate(wasm, layout, opts);
  const fullVol = full.solid.volume();
  const floor = full.floor;
  full.solid.delete();
  let vol = 0, closed = 0;
  for (const tile of plan.tiles) {
    const r = buildTile(wasm, layout, opts, tile);
    const info = inspect(r.mesh);
    if (info.status === 'NoError' && info.bodies === 1) closed++;
    vol += r.volume;
    if (tile.name === 'A1') writeFileSync(`${out}/tile-connectors-A1.stl`, meshToSTL(r.mesh, 'Gridfinity tile with key slots'));
  }
  const keyArea = 2 * ((GF.connector.width + GF.connector.waist) / 2) * (GF.connector.length / 2);
  const slots = plan.keys * keyArea * GF.connector.depth;
  check(plan.tiles.length >= 2 && closed === plan.tiles.length && floor === GF.connector.floor, `connectors: ${plan.tiles.length} tiles closed, ${plan.keys} keys, ${floor} mm floor added to the open plate`);
  check(near(vol + slots, fullVol, 1), `tiles + ${plan.keys} key slots (${slots.toFixed(0)} mm³) = the whole plate (${(vol + slots).toFixed(0)} vs ${fullVol.toFixed(0)} mm³)`);
  const keys = buildKeys(wasm, plan.keys)!;
  const ki = inspect(keys.mesh);
  const each = keys.volume / plan.keys;
  check(ki.status === 'NoError' && ki.bodies === plan.keys && near(keys.size[2], GF.connector.thickness, 1e-6), `${ki.bodies} keys, closed, ${keys.size[2]} mm thick`);
  const { length: kl, width: kw, waist: kn } = GF.connector;
  const perimeter = 2 * kw + 4 * Math.hypot(kl / 2, (kw - kn) / 2);
  const expect = (keyArea - perimeter * GF.connector.clearance) * GF.connector.thickness;
  check(near(each, expect, 1), `a key is ${GF.connector.clearance} mm smaller per side than its slot (${each.toFixed(1)} mm³, ${expect.toFixed(1)} expected)`);
  writeFileSync(`${out}/keys.stl`, meshToSTL(keys.mesh, 'Gridfinity connector keys'));
  // Magnets + connectors: the slot stays clear of the holes, the tile is still one closed body.
  const lm = drawerLayout([300, 130]);
  const pm = planTiles(lm, bedOf('bambu-a1mini'));
  const tm = buildTile(wasm, lm, { connectors: true, magnets: true, screws: true }, pm.tiles[0]);
  const im = inspect(tm.mesh);
  check(im.status === 'NoError' && im.bodies === 1, `magnets + screws + connectors tile ${pm.tiles[0].name}: closed (${im.status}, genus ${im.genus})`);
}

console.log('— half grid');
{
  const hb = buildBin(wasm, { gx: 1.5, gy: 1, units: 3, half: true, dividersX: 1 });
  const hi = inspect(hb.mesh, 2);
  check(hi.status === 'NoError' && hi.bodies === 1 && near(hb.size[0], 62.5) && near(hb.size[1], 41.5), `half-grid 1.5 × 1 bin: closed, ${fmt(hb.size)} mm`);
  check(hi.contours === 6, `half-grid 1.5 × 1 bin stands on 3 × 2 feet (slice at z 2: ${hi.contours} feet)`);
  // Foot size at the top of the profile: 20.5 (21 − 0.5), same profile as a standard foot.
  const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: hb.mesh.positions, triVerts: hb.mesh.indices }));
  const sl = m.slice(GF.footHeight - 0.01);
  const feet = sl.decompose();
  const fb = feet.map((f) => f.bounds());
  check(fb.length === 6 && fb.every((b) => near(b.max[0] - b.min[0], 20.5, 0.03) && near(b.max[1] - b.min[1], 20.5, 0.03)), `half-grid feet are 20.5 mm at the top of the profile (${fb.map((b) => (b.max[0] - b.min[0]).toFixed(2)).join(', ')})`);
  for (const f of feet) f.delete();
  sl.delete();
  m.delete();
  const small = buildBin(wasm, { gx: 0.5, gy: 0.5, units: 2, half: true, lip: true });
  check(inspect(small.mesh).status === 'NoError' && near(small.size[0], 20.5), `half-grid 0.5 × 0.5 bin: closed, ${fmt(small.size)} mm`);
  const n = normalizeBin({ gx: 1.3, gy: 0.1, half: true });
  check(n.gx === 1.5 && n.gy === 0.5, `half-grid sizes snap to 0.5 (1.3 → ${n.gx}, 0.1 → ${n.gy})`);
  // Corner holes only: a half-grid 2 × 1 bin has 4 holes, a standard one 8.
  const hole = (p: Partial<BinParams>) => buildBin(wasm, { ...p, magnets: false }).volume - buildBin(wasm, { ...p, magnets: true }).volume;
  const hStd = hole({ gx: 2, gy: 1, units: 3 }), hHalf = hole({ gx: 2, gy: 1, units: 3, half: true });
  check(near(hHalf / hStd, 0.5, 0.01), `half-grid magnets only at the 4 outer corners (${hHalf.toFixed(0)} vs ${hStd.toFixed(0)} mm³ of holes)`);
  const spots = binHoleSpots({ gx: 2, gy: 1, half: true, magnets: true });
  check(spots.every(([x, y]) => near(Math.abs(x), 34, 1e-9) && near(Math.abs(y), 13, 1e-9)), 'corner holes 8 mm in from the grid outline, where a standard plate has its holes');
  // Half-grid plate: 21 mm cells, no holes even if asked.
  const hp = buildBaseplate(wasm, { gx: 2, gy: 1.5, half: true, magnets: true });
  const pi = inspect(hp.mesh);
  check(pi.status === 'NoError' && pi.genus === 12 && near(hp.size[0], 84) && near(hp.size[1], 63) && hp.floor === 0, `half-grid 2 × 1.5 plate: 4 × 3 open 21 mm pockets (genus ${pi.genus}), ${fmt(hp.size)} mm, no holes`);
  // A half-grid bin seats in a half-grid plate, and a 1 × 1 half-grid bin seats in a standard plate.
  for (const [label, bp, bb] of [
    ['half-grid 1 × 0.5 bin in a half-grid plate', { gx: 1, gy: 0.5, half: true }, { gx: 1, gy: 0.5, units: 3, half: true }],
    ['half-grid 1 × 1 bin in a standard plate', { gx: 1, gy: 1 }, { gx: 1, gy: 1, units: 3, half: true }],
  ] as [string, Partial<BaseplateParams>, Partial<BinParams>][]) {
    const plate = makeBaseplate(wasm, bp);
    const bin = makeBin(wasm, bb);
    const seated = (dx: number, dz: number) => moved(bin.solid, [dx, 0, plate.seatZ + dz], (b) => overlap(plate.solid, b));
    const v0 = seated(0, 0), vDown = seated(0, -0.3), vSide = seated(0.3, 0);
    check(v0 < 0.05 && vDown > 1 && vSide > 1, `${label}: seated without overlap (${v0.toFixed(4)} mm³), snug (0.3 lower ${vDown.toFixed(1)}, 0.3 sideways ${vSide.toFixed(1)} mm³)`);
    plate.solid.delete();
    bin.solid.delete();
  }
  writeFileSync(`${out}/bin-half-1.5x1.stl`, meshToSTL(hb.mesh, 'Gridfinity half-grid bin'));
}

console.log('— tool insert');
const rect = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const circle = (cx: number, cy: number, r: number): [number, number][] => Array.from({ length: 48 }, (_, i) => [cx + r * Math.cos((i / 48) * 2 * Math.PI), cy + r * Math.sin((i / 48) * 2 * Math.PI)]);
{
  const outlines = [{ ring: rect(0, 0, 120, 25), notch: true }, { ring: circle(160, 12, 18), notch: false }, { ring: rect(0, 40, 60, 15), notch: true }];
  const t0 = performance.now();
  const r = buildInsert(wasm, { outlines, depth: 15, clearance: 1 });
  const took = ms(t0);
  const info = inspect(r.mesh, r.top - 5);
  // Footprint 120 + 18 + 18 + gaps… : 180 × 58 plus 1 mm clearance each side, plus the 4.6 mm lip inset each side.
  check(info.status === 'NoError' && info.bodies === 1 && info.volume > 0, `insert: closed solid (${info.status}, ${info.bodies} body, genus ${info.genus}) — ${took} ms`);
  check(r.gx === 5 && r.gy === 2 && near(r.size[0], 5 * 42 - 0.5) && near(r.size[1], 2 * 42 - 0.5), `insert sized to the outlines: ${r.gx} × ${r.gy} × ${r.units} (${fmt(r.size)} mm)`);
  check(r.units === unitsFor(15, true) && r.top - r.depth >= GF.footBlock + 1.2 - 1e-9 && r.depth === 15, `height ${r.units} units holds a 15 mm pocket (floor ${(r.top - r.depth).toFixed(2)} mm)`);
  check(info.contours === 4, `slice through the pockets: outer wall + 3 pockets (${info.contours} contours)`);
  check(r.fits && r.pockets === 3, `${r.pockets} pockets, all inside the bin`);
  const plain = buildInsert(wasm, { outlines: outlines.map((o) => ({ ...o, notch: false })), depth: 15, clearance: 1 });
  check(plain.volume - r.volume > 500, `finger notches remove material (${(plain.volume - r.volume).toFixed(0)} mm³)`);
  writeFileSync(`${out}/insert.stl`, meshToSTL(r.mesh, 'Gridfinity tool insert'));
  // Tall narrow layout: turned to fit fewer cells; deep pockets raise the bin; a fixed bin too small clips (still closed).
  const tall = buildInsert(wasm, { outlines: [{ ring: rect(0, 0, 20, 150) }], depth: 40, lip: false, magnets: true });
  check(!tall.turned && tall.gx === 1 && tall.gy === 4 && tall.units === unitsFor(40, false) && inspect(tall.mesh).status === 'NoError', `20 × 150 outline, 40 mm deep: a ${tall.gx} × ${tall.gy} × ${tall.units} bin, magnets, no lip`);
  const wide = buildInsert(wasm, { outlines: [{ ring: rect(0, 0, 20, 150) }], size: [4, 1] });
  check(wide.turned && wide.fits && wide.gx === 4 && wide.gy === 1 && inspect(wide.mesh).status === 'NoError', `the same outline in a chosen 4 × 1 bin is turned a quarter turn to fit`);
  const tight = buildInsert(wasm, { outlines: [{ ring: rect(0, 0, 100, 30), notch: true }], size: [2, 1], half: false });
  check(!tight.fits && tight.gx === 2 && inspect(tight.mesh).status === 'NoError', `fixed 2 × 1 bin too small for a 100 mm outline: reported, pockets clipped, still closed`);
  const halfIns = buildInsert(wasm, { outlines: [{ ring: circle(0, 0, 6) }], half: true, lip: false });
  check(halfIns.gx === 0.5 && halfIns.gy === 0.5 && inspect(halfIns.mesh).status === 'NoError', `half grid: a 12 mm disc gets a ${halfIns.gx} × ${halfIns.gy} insert`);
  let threw = false;
  try {
    buildInsert(wasm, { outlines: [] });
  } catch (e) {
    threw = e instanceof RangeError;
  }
  check(threw, 'no outline → RangeError');
}

console.log('— photo to outlines');
{
  const t0 = performance.now();
  const photo = syntheticPhoto();
  writeFileSync(`${out}/synthetic-photo.png`, encodePng(photo.width, photo.height, photo.data));
  const t1 = performance.now();
  const quad = detectSheet(photo);
  const err = quad ? Math.max(...quad.map((q, i) => Math.hypot(q[0] - FIXTURE_CORNERS[i][0], q[1] - FIXTURE_CORNERS[i][1]))) : Infinity;
  check(!!quad && err < 4, `sheet corners found within ${err.toFixed(2)} px (photo ${photo.width} × ${photo.height}) — ${ms(t1)} ms`);
  if (quad) {
    const size = sheetSize(quad, 'a4');
    check(size[0] === 297 && size[1] === 210, `landscape A4 recognised (${size.join(' × ')} mm)`);
    const s = rectifyScale(size);
    const t2 = performance.now();
    const sheet = rectify(photo, quad, size, s);
    const outl = findOutlines(sheet, { pxPerMm: s });
    check(outl.length === FIXTURE_SHAPES.length, `${outl.length} outlines found (${FIXTURE_SHAPES.length} drawn) at ${s.toFixed(2)} px/mm — ${ms(t2)} ms`);
    for (const shape of FIXTURE_SHAPES) {
      const c = shape.kind === 'rect' ? [(shape.x as number) + (shape.w as number) / 2, (shape.y as number) + (shape.h as number) / 2] : shape.kind === 'poly' ? [92.5, 137.5] : [shape.cx as number, shape.cy as number];
      const o = outl.reduce((a, b) => (Math.hypot(b.centroid[0] - c[0], b.centroid[1] - c[1]) < Math.hypot(a.centroid[0] - c[0], a.centroid[1] - c[1]) ? b : a), outl[0]);
      if (!o) continue;
      const got = shape.kind === 'turned' ? [o.length, o.width] : [o.bbox[2] - o.bbox[0], o.bbox[3] - o.bbox[1]];
      const rel = Math.max(...got.map((g, i) => Math.abs(g / shape.size[i] - 1)));
      check(rel < 0.03, `${shape.name}: ${got.map((g) => g.toFixed(1)).join(' × ')} mm measured, ${shape.size.join(' × ')} drawn (${(rel * 100).toFixed(1)} %)`);
    }
    // The whole chain: outlines → pockets in a bin.
    const ins = buildInsert(wasm, { outlines: outl.map((o) => ({ ring: o.ring.map(([x, y]) => [x, -y] as [number, number]), notch: true })), depth: 12 });
    const ii = inspect(ins.mesh);
    check(ii.status === 'NoError' && ii.bodies === 1 && ins.fits, `photo → ${ins.gx} × ${ins.gy} × ${ins.units} insert with ${ins.pockets} pockets: closed (${ii.status}) — ${ms(t0)} ms in all`);
    writeFileSync(`${out}/insert-from-photo.stl`, meshToSTL(ins.mesh, 'Gridfinity insert from photo'));
  }
  // A manual quad a bit off still measures well (the visitor's drag), and a plain silhouette needs only its scale.
  if (quad) {
    const off = quad.map(([x, y], i) => [x + (i === 1 || i === 2 ? 1.5 : -1.5), y + (i < 2 ? -1.5 : 1.5)]) as typeof quad;
    const o2 = findOutlines(rectify(photo, off, [297, 210], 3), { pxPerMm: 3 });
    check(o2.length === FIXTURE_SHAPES.length, `quad moved 1.5 px outwards by hand: still ${o2.length} outlines (sheet edge ignored)`);
  }
  const sw = 600, sh = 300, sc = 4; // 150 × 75 mm at 4 px/mm
  const sil = new Uint8ClampedArray(sw * sh * 4).fill(255);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const inA = x >= 40 && x < 360 && y >= 60 && y < 140; // 80 × 20 mm
      const inB = (x - 470) ** 2 + (y - 150) ** 2 < 100 ** 2; // Ø 50 mm
      if (inA || inB) sil.fill(0, (y * sw + x) * 4, (y * sw + x) * 4 + 3);
    }
  const so = findOutlines({ width: sw, height: sh, data: sil }, { pxPerMm: sc, border: 0 });
  const dims = so.map((o) => `${(o.bbox[2] - o.bbox[0]).toFixed(1)} × ${(o.bbox[3] - o.bbox[1]).toFixed(1)}`);
  check(so.length === 2 && near(so[0].bbox[2] - so[0].bbox[0], 80, 0.6) && near(so[1].bbox[2] - so[1].bbox[0], 50, 0.6), `silhouette at 4 px/mm: ${dims.join(', ')} mm (80 × 20 and Ø 50 drawn)`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
