// Builds the technical model shown in the home page split section (the figurine there is the AI dragon): a robot arm
// whose links meet at bearing collars, so the natural-joint split separates it at its flanges, like the real thing.
// node scripts/run-ts.mjs scripts/home-models.ts  ->  node_modules/.cache/home-models/robot-arm.stl + split counts for an A1 mini.
import Module from 'manifold-3d';
import { mkdirSync, writeFileSync } from 'node:fs';
import { extractMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts } from '../src/shared/plan';
import { meshToSTL } from '../src/shared/stl';
import type { SplitParams, Vec3 } from '../src/shared/types';

const wasm = await Module();
wasm.setup();
const { Manifold } = wasm;
type M = InstanceType<typeof Manifold>;
const out = 'node_modules/.cache/home-models';
mkdirSync(out, { recursive: true });
const SEG = 128;

/** Cylinder along +Z from z = 0, edges chamfered. */
function chamCyl(h: number, r: number, ch: number, seg = SEG): M {
  return Manifold.union([
    Manifold.cylinder(ch, r - ch, r, seg),
    Manifold.cylinder(h - 2 * ch, r, r, seg).translate([0, 0, ch]),
    Manifold.cylinder(ch, r, r - ch, seg).translate([0, 0, h - ch]),
  ]);
}
/** Turn a +Z part so it runs along +X or +Y. */
const alongX = (m: M) => m.rotate([0, 90, 0]);
const alongY = (m: M) => m.rotate([-90, 0, 0]);

/** Bearing collar along +Z from z = 0: two rings around a deep groove, the narrowest place between two links. */
function collar(h: number, r: number): M {
  return Manifold.union([
    chamCyl(h * 0.3, r, 1),
    Manifold.cylinder(h * 0.4 + 0.02, r - 5, r - 5, SEG).translate([0, 0, h * 0.3 - 0.01]),
    chamCyl(h * 0.3, r, 1).translate([0, 0, h * 0.7]),
  ]);
}

/** Actuator housing along Y, centred on c: chamfered drum, end caps with a ring groove and six bolt heads. */
function joint(r: number, len: number, c: Vec3): M {
  const capR = r * 0.8, capH = 5;
  let cap = chamCyl(capH, capR, 1.5).subtract(
    Manifold.cylinder(1.2, capR * 0.62, capR * 0.62, SEG).subtract(Manifold.cylinder(1.2, capR * 0.56, capR * 0.56, SEG)).translate([0, 0, capH - 1.2]),
  );
  const bolts = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    return Manifold.cylinder(1.6, 3, 3, 24).translate([capR * 0.78 * Math.cos(a), capR * 0.78 * Math.sin(a), capH - 0.4]);
  });
  cap = Manifold.union([cap, ...bolts]);
  const drum = chamCyl(len, r, 4).translate([0, 0, -len / 2]);
  const caps = Manifold.union([cap.translate([0, 0, len / 2 - 0.5]), cap.mirror([0, 0, 1]).translate([0, 0, -len / 2 + 0.5])]);
  return alongY(Manifold.union([drum, caps])).translate(c);
}

/** Six-axis arm in an L pose, facing the default camera: base, shoulder, upper arm, elbow, forearm, wrist, gripper. */
function robotArm(): M {
  const parts: M[] = [];
  // Base: bolted flange, housing, cable connector at the back.
  const holes = Array.from({ length: 6 }, (_, i) => Manifold.cylinder(20, 4.5, 4.5, 32).translate([68 * Math.cos((i * Math.PI) / 3), 68 * Math.sin((i * Math.PI) / 3), -2]));
  parts.push(chamCyl(14, 82, 2).subtract(Manifold.union(holes)));
  parts.push(chamCyl(78, 62, 4).translate([0, 0, 12]));
  parts.push(Manifold.cube([30, 24, 26], true).translate([0, 66, 40]), alongY(Manifold.cylinder(10, 9, 9, 48)).translate([0, 76, 40]));
  parts.push(collar(16, 44).translate([0, 0, 87])); // J1
  // Shoulder: turntable and the J2 actuator, joined by a cast saddle.
  parts.push(chamCyl(20, 60, 3).translate([0, 0, 100]));
  parts.push(Manifold.hull([Manifold.cylinder(4, 52, 52, SEG).translate([0, 0, 116]), alongY(Manifold.cylinder(96, 50, 50, SEG, true)).translate([0, 0, 178])]));
  parts.push(joint(58, 112, [0, 0, 178]));
  parts.push(collar(18, 36).translate([0, 0, 230])); // J2 flange
  // Upper arm: tapered tube.
  parts.push(Manifold.cylinder(146, 42, 36, SEG).translate([0, 0, 245]));
  parts.push(collar(18, 32).translate([0, 0, 389])); // J3 flange, clear of the elbow drum
  parts.push(Manifold.cylinder(20, 29, 29, SEG).translate([0, 0, 403]));
  // Elbow, forearm along +X.
  const EZ = 458;
  parts.push(joint(52, 104, [0, 0, EZ]));
  parts.push(alongX(collar(18, 31)).translate([47, 0, EZ]));
  parts.push(alongX(Manifold.cylinder(152, 36, 31, SEG)).translate([63, 0, EZ]));
  parts.push(alongX(collar(18, 27)).translate([212, 0, EZ])); // wrist flange
  parts.push(alongX(Manifold.cylinder(18, 24, 24, SEG)).translate([222, 0, EZ]));
  // Wrist, tool flange and a parallel gripper pointing down.
  const WX = 268;
  parts.push(joint(42, 84, [WX, 0, EZ]));
  // Its collar sits at the height of the J3 collar, so one plane opens both joints.
  parts.push(collar(18, 25).translate([WX, 0, 389]), Manifold.cylinder(18, 22, 22, SEG).translate([WX, 0, 405]));
  parts.push(chamCyl(10, 34, 2).translate([WX, 0, 379]));
  parts.push(Manifold.cube([96, 56, 38], true).translate([WX, 0, 360]));
  for (const s of [-1, 1]) {
    const finger = Manifold.hull([Manifold.cube([16, 40, 50], true).translate([0, 0, 25]), Manifold.cube([10, 34, 2], true).translate([-3 * s, 0, -21])]);
    const pads = Array.from({ length: 4 }, (_, i) => Manifold.cube([2, 34, 3], true).translate([-9 * s, 0, -12 + i * 8]));
    parts.push(Manifold.union([finger, ...pads]).translate([WX + 30 * s, 0, 291]));
  }
  return Manifold.union(parts);
}

function soupOf(m: M): Float32Array {
  const mesh = extractMesh(m);
  const s = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) s.set(mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3), i * 3);
  return s;
}

const bed: Vec3 = [180, 180, 180]; // Bambu Lab A1 mini
const m = robotArm();
const mesh = extractMesh(m);
const bb = m.boundingBox();
console.log(`robot arm: ${mesh.indices.length / 3} triangles, ${bb.max.map((v: number, i: number) => Math.round(v - bb.min[i])).join('×')} mm, genus ${m.genus()}`);
writeFileSync(`${out}/robot-arm.stl`, meshToSTL(mesh, 'SplitSTL robot arm'));
const soup = soupOf(m);
for (const mode of ['grid', 'natural'] as const) {
  const connector: SplitParams['connector'] = { type: 'pins', diameter: 5, depth: 8, clearance: 0.15 };
  const { size } = transformSoup(soup, [0, 0, 0], 1);
  const n = autoGrid(size, effectiveBed(bed, 5, connector), true);
  (globalThis as any).DEBUG_NATURAL = mode === 'natural' && !!process.env.DEBUG_NATURAL;
  const res = runSplit(wasm, soup, {
    rotation: [0, 0, 0], scale: 1, bed, margin: 5, orient: true, labels: true, mode, connector,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
  }, { forExport: false });
  console.log(`  ${mode}: ${res.parts.length} parts, cuts x ${res.cuts[0].map(Math.round)} y ${res.cuts[1].map(Math.round)} z ${res.cuts[2].map(Math.round)}, sizes ${res.parts.map((p) => p.size.map(Math.round).join('×')).join(' ')}`);
}
