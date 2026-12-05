// Surface texture geometry tests: node scripts/run-ts.mjs scripts/test-texture.ts
// Every textured body must be a closed, valid solid (manifold NoError, watertight after welding the STL soup,
// volume > 0); with "leave flat" the bed face keeps its height and stays one flat face; the displacement reaches the
// depth and never more; patterns close up around cylinders and spheres; the triangle cap holds; open inputs are
// repaired or refused.
import Module, { type Manifold } from 'manifold-3d';
import { existsSync, readFileSync } from 'node:fs';
import { parseSTL } from '../src/shared/stl';
import { meshHealth } from '../src/shared/writers';
import {
  frameOf,
  makeSampler,
  PATTERNS,
  prepareSolid,
  subdivide,
  Surface,
  TextureError,
  texturize,
  type Pattern,
  type Projection,
  type TextureParams,
} from '../src/shared/texture';

const wasm = await Module();
wasm.setup();
let failed = false;
let passed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed = true;
  else passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

function soupOf(m: Manifold): Float32Array {
  const mesh = m.getMesh();
  const out = new Float32Array(mesh.triVerts.length * 3);
  for (let i = 0; i < mesh.triVerts.length; i++) for (let r = 0; r < 3; r++) out[i * 3 + r] = mesh.vertProperties[mesh.triVerts[i] * mesh.numProp + r];
  m.delete();
  return out;
}

function toSoup(pos: Float32Array, tris: Uint32Array): Float32Array {
  const s = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) for (let r = 0; r < 3; r++) s[i * 3 + r] = pos[tris[i] * 3 + r];
  return s;
}

const base: TextureParams = { pattern: 'knurl', projection: 'triplanar', axis: 2, scale: 6, depth: 0.8, rotation: 0, flatBottom: 30, flatTop: 0 };

/** Closed valid solid check of a textured result; returns the volume. */
function solid(name: string, pos: Float32Array, tris: Uint32Array): number {
  const soup = toSoup(pos, tris);
  const h = meshHealth(soup);
  let status = 'n/a', vol = 0, genus = NaN;
  try {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: pos, triVerts: tris }));
    status = m.status();
    vol = m.volume();
    genus = m.genus();
    m.delete();
  } catch (e) {
    status = String(e);
  }
  check(`${name}: closed valid solid`, h.watertight && h.nonManifoldEdges === 0 && status === 'NoError' && vol > 0, `${tris.length / 3} tris, open=${h.openEdges} nonManifold=${h.nonManifoldEdges} manifold=${status} vol=${(vol / 1000).toFixed(2)} cm3 genus=${genus}`);
  return vol;
}

/**
 * Bed face: lowest z unchanged, the triangles lying on it keep the same area, all facing down (`needFace`: the input
 * has a flat bottom; a rounded one must simply stay where it is, with no new triangle in the bed plane).
 */
function flatBottom(name: string, before: Float64Array, after: Float32Array, tris: Uint32Array, needFace = true) {
  let z0 = Infinity, z1 = Infinity;
  for (let i = 2; i < before.length; i += 3) z0 = Math.min(z0, before[i]);
  for (let i = 2; i < after.length; i += 3) z1 = Math.min(z1, after[i]);
  const bed = (p: ArrayLike<number>, z: number) => {
    let area = 0, up = 0;
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      if (Math.abs(p[a + 2] - z) > 1e-4 || Math.abs(p[b + 2] - z) > 1e-4 || Math.abs(p[c + 2] - z) > 1e-4) continue;
      const nz = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
      area += Math.abs(nz) / 2;
      if (nz > 1e-9) up++;
    }
    return { area, up };
  };
  const A = bed(before, z0), B = bed(after, z1);
  const same = A.area > 0 ? Math.abs(B.area - A.area) / A.area < 1e-4 : B.area < 1e-6;
  check(`${name}: ${needFace ? 'bed face flat' : 'nothing below the bed'}`, Math.abs(z1 - z0) < 1e-4 && (A.area > 0 || !needFace) && same && B.up === 0, `min z ${z0.toFixed(4)} → ${z1.toFixed(4)}, bed area ${A.area.toFixed(1)} → ${B.area.toFixed(1)} mm², facing up ${B.up}`);
}

/** Largest vertex move against the depth. */
function amplitude(name: string, before: Float64Array, after: Float32Array, depth: number, min = 0.9) {
  let m = 0;
  for (let i = 0; i < after.length; i += 3) m = Math.max(m, Math.hypot(after[i] - before[i], after[i + 1] - before[i + 1], after[i + 2] - before[i + 2]));
  const d = Math.abs(depth);
  check(`${name}: amplitude = depth`, m <= d * 1.0005 + 1e-5 && m >= d * min, `largest move ${m.toFixed(3)} mm for depth ${depth} mm`);
}

/** Signed move along the original outward direction must follow the sign of the depth (raised out, engraved in). */
function direction(name: string, before: Float64Array, after: Float32Array, centre: number[], depth: number) {
  let wrong = 0, moved = 0;
  for (let i = 0; i < after.length; i += 3) {
    const dx = after[i] - before[i], dy = after[i + 1] - before[i + 1], dz = after[i + 2] - before[i + 2];
    if (Math.hypot(dx, dy, dz) < 1e-4) continue; // float32 rounding of unmoved vertices
    moved++;
    const s = dx * (before[i] - centre[0]) + dy * (before[i + 1] - centre[1]) + dz * (before[i + 2] - centre[2]);
    if (s * depth < 0) wrong++;
  }
  check(`${name}: moves ${depth > 0 ? 'outwards' : 'inwards'}`, moved > 0 && wrong === 0, `${moved} vertices moved, ${wrong} the wrong way`);
}

function run(name: string, soup: Float32Array, p: TextureParams, opt: { edge?: number; detail?: 'fast' | 'normal' | 'fine'; maxTris?: number } = {}) {
  const t0 = performance.now();
  const r = texturize(soup, p, opt);
  const ms = performance.now() - t0;
  console.log(`  ${name}: ${r.prepared.tris.length / 3} → ${r.tris.length / 3} triangles, edge ${r.edge.toFixed(2)} mm, ${ms.toFixed(0)} ms${r.capped ? ', capped' : ''}`);
  return r;
}

// ---- Cube 40 mm: every pattern, raised and engraved, bed face flat.
const cube = soupOf(wasm.Manifold.cube([40, 40, 40]));
for (const pattern of PATTERNS) {
  const p = { ...base, pattern };
  const r = run(`cube ${pattern}`, cube, p, { detail: 'fast' });
  solid(`cube ${pattern}`, r.positions, r.tris);
  flatBottom(`cube ${pattern}`, r.original, r.positions, r.tris);
  amplitude(`cube ${pattern}`, r.original, r.positions, p.depth, ['wood', 'leather', 'carbon', 'stones'].includes(pattern) ? 0.7 : 0.9);
}
{
  const p: TextureParams = { ...base, pattern: 'hex', depth: -0.6, rotation: 30 };
  const r = run('cube hex engraved', cube, p, { detail: 'normal' });
  const v0 = 64000;
  const vol = solid('cube hex engraved', r.positions, r.tris);
  check('cube hex engraved: volume smaller', vol < v0 && vol > v0 * 0.9, `${(vol / 1000).toFixed(2)} cm³ < 64 cm³`);
  flatBottom('cube hex engraved', r.original, r.positions, r.tris);
  amplitude('cube hex engraved', r.original, r.positions, p.depth);
  direction('cube hex engraved', r.original, r.positions, [20, 20, 20], p.depth);
}
{
  // Top kept flat too: the top face stays at 40 mm.
  const p: TextureParams = { ...base, pattern: 'dots', depth: 1, flatTop: 20 };
  const r = run('cube dots, top flat', cube, p, { detail: 'fast' });
  solid('cube dots, top flat', r.positions, r.tris);
  let top = -Infinity, raised = 0;
  for (let i = 0; i < r.positions.length; i += 3) {
    top = Math.max(top, r.positions[i + 2]);
    raised = Math.max(raised, r.positions[i] - 40);
  }
  check('cube dots, top flat: top stays at 40 mm, sides raised', Math.abs(top - 40) < 1e-4 && raised > 0.9, `top z ${top.toFixed(4)}, sides out by ${raised.toFixed(3)} mm`);
  direction('cube dots, top flat', r.original, r.positions, [20, 20, 20], p.depth);
}
{
  // Bed face not kept flat: the bottom gets the texture too.
  const r = run('cube knurl, no flat face', cube, { ...base, flatBottom: 0 }, { detail: 'fast' });
  solid('cube knurl, no flat face', r.positions, r.tris);
  let zmin = Infinity;
  for (let i = 2; i < r.positions.length; i += 3) zmin = Math.min(zmin, r.positions[i]);
  check('cube knurl, no flat face: bottom textured', zmin < -0.7, `min z ${zmin.toFixed(3)}`);
}

// ---- Cylinder Ø40 × 50 (cylindrical projection, seam) and sphere Ø50 (spherical projection).
const cyl = soupOf(wasm.Manifold.cylinder(50, 20, 20, 96));
for (const [pattern, rotation] of [['knurl', 0], ['ribs', 30], ['brick', 90], ['wood', 0], ['stones', 135]] as [Pattern, number][]) {
  const p: TextureParams = { ...base, pattern, rotation, projection: 'cylinder', scale: 5, depth: 0.7 };
  const r = run(`cylinder ${pattern} ${rotation}°`, cyl, p, { detail: 'normal' });
  solid(`cylinder ${pattern} ${rotation}°`, r.positions, r.tris);
  flatBottom(`cylinder ${pattern} ${rotation}°`, r.original, r.positions, r.tris);
  amplitude(`cylinder ${pattern} ${rotation}°`, r.original, r.positions, p.depth, pattern === 'wood' || pattern === 'stones' ? 0.7 : 0.9);
}
const sphere = soupOf(wasm.Manifold.sphere(25, 128));
for (const pattern of ['hex', 'leather', 'carbon'] as Pattern[]) {
  const p: TextureParams = { ...base, pattern, projection: 'sphere', scale: 6, depth: 0.6, flatBottom: 0 };
  const r = run(`sphere ${pattern}`, sphere, p, { detail: 'normal' });
  solid(`sphere ${pattern}`, r.positions, r.tris);
  amplitude(`sphere ${pattern}`, r.original, r.positions, p.depth, 0.7);
  direction(`sphere ${pattern}`, r.original, r.positions, [0, 0, 0], p.depth);
}
{
  const p: TextureParams = { ...base, pattern: 'knurl', projection: 'triplanar', depth: -0.5, flatBottom: 0 };
  const r = run('sphere knurl triplanar engraved', sphere, p, { detail: 'fast' });
  solid('sphere knurl triplanar engraved', r.positions, r.tris);
  direction('sphere knurl triplanar engraved', r.original, r.positions, [0, 0, 0], p.depth);
}

// ---- Seams: the height just either side of the cut line of the cylinder and sphere is the same.
{
  const prep = prepareSolid(cyl);
  const fr = frameOf(prep);
  for (const proj of ['cylinder', 'sphere'] as Projection[])
    for (const pattern of PATTERNS)
      for (const rotation of [0, 20, 90, 135, -60]) {
        const s = makeSampler({ ...base, pattern, projection: proj, rotation, scale: 4.3 }, fr);
        let worst = 0;
        for (let k = 0; k < 40; k++) {
          const z = 3 + k * 1.1, e = 1e-9;
          const a = s(-20, e, z, -1, 0, 0), b = s(-20, -e, z, -1, 0, 0);
          worst = Math.max(worst, Math.abs(a - b));
        }
        if (worst > 1e-3) check(`seam ${proj} ${pattern} ${rotation}°`, false, `height jumps by ${worst.toFixed(3)} across the seam`);
      }
  check('seams: every pattern closes around the cylinder and the sphere (5 rotations)', !failed);
}

// ---- Leave flat with an overhang near the bed: nothing goes below the bed.
{
  const cone = soupOf(wasm.Manifold.cylinder(30, 10, 25, 64)); // widens upwards: the side faces point down 27°
  const r = run('inverted cone, side faces pointing down', cone, { ...base, pattern: 'dots', depth: 1.2, flatBottom: 20 }, { detail: 'fast' });
  solid('inverted cone', r.positions, r.tris);
  flatBottom('inverted cone', r.original, r.positions, r.tris);
  // A ball on the bed: its lowest point stays the lowest, the texture eases off towards the bed.
  const ball = run('sphere on the bed, raised dots', sphere, { ...base, pattern: 'dots', depth: 1.5, flatBottom: 10 }, { detail: 'fast' });
  solid('sphere on the bed', ball.positions, ball.tris);
  flatBottom('sphere on the bed', ball.original, ball.positions, ball.tris, false);
}

// ---- Triangle cap: a fine texture on a big box stops at the cap, with a closed result.
{
  const box = soupOf(wasm.Manifold.cube([150, 150, 150]));
  const r = run('box 150 mm at the cap', box, { ...base, scale: 1 }, { detail: 'fine', maxTris: 300_000 });
  check('triangle cap: detail reduced, under the cap', r.capped && r.tris.length / 3 <= 300_000, `${r.tris.length / 3} triangles, edge ${r.edge.toFixed(2)} mm`);
  solid('box at the cap', r.positions, r.tris);
  const prep = prepareSolid(box);
  const sub = subdivide(prep, 0.3, 50_000);
  const ok = (() => {
    try {
      const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(sub.verts), triVerts: sub.tris }));
      const s = m.status();
      m.delete();
      return s === 'NoError';
    } catch {
      return false;
    }
  })();
  check('subdivision stopped by the hard cap stays closed', sub.capped && sub.tris.length / 3 <= 50_000 && ok, `${sub.tris.length / 3} triangles`);
}

// ---- Open and broken inputs.
{
  const holed = cube.slice(0, cube.length - 9); // one triangle missing
  const prep = prepareSolid(holed);
  check('open cube (1 triangle missing): hole closed', prep.repaired.holes === 1, `holes closed ${prep.repaired.holes}`);
  const r = run('open cube repaired', holed, base, { detail: 'fast' });
  solid('open cube repaired', r.positions, r.tris);
  const flipped = cube.slice();
  for (let i = 0; i < 9 * 6; i += 9) for (let r2 = 0; r2 < 3; r2++) [flipped[i + 3 + r2], flipped[i + 6 + r2]] = [flipped[i + 6 + r2], flipped[i + 3 + r2]];
  const pf = prepareSolid(flipped);
  check('cube with 6 triangles turned inside out: fixed', pf.repaired.flipped > 0, `flipped ${pf.repaired.flipped}`);
  // Two cubes sharing one edge: four triangles on that edge.
  const a = soupOf(wasm.Manifold.cube([10, 10, 10])), b = soupOf(wasm.Manifold.cube([10, 10, 10]).translate([10, 10, 0]));
  const both = new Float32Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  let code = '';
  try {
    prepareSolid(both);
  } catch (e) {
    code = e instanceof TextureError ? e.code : String(e);
  }
  check('two cubes touching along an edge: refused as non-manifold', code === 'nonManifold', code || 'accepted');
  const sheet = new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 0, 0, 10, 0, 0, 0, 5, 0, 0, 0, 0, 0, 5, 10, 0, 0]);
  code = '';
  try {
    prepareSolid(sheet);
  } catch (e) {
    code = e instanceof TextureError ? e.code : String(e);
  }
  check('open sheets: refused', code === 'open' || code === 'empty', code || 'accepted');
}

// ---- Real models: an organic figurine and a vase (examples-src, gitignored, read from the main checkout).
const EX = ['examples-src', 'E:/Coding/3Dscaler/examples-src'].find((d) => existsSync(`${d}/converted/figurine-clay-elephant.stl`)) ?? 'examples-src';
for (const [file, p] of [
  [`${EX}/converted/figurine-clay-elephant.stl`, { ...base, pattern: 'leather', scale: 4, depth: 0.5 }],
  [`${EX}/converted/figurine-clay-elephant.stl`, { ...base, pattern: 'stones', scale: 8, depth: -0.6 }],
  [`${EX}/downloads/large-vase-spline/10_vase2.scad.stl`, { ...base, pattern: 'knurl', projection: 'cylinder', scale: 6, depth: 0.8 }],
] as [string, TextureParams][]) {
  const name = `${file.split('/').pop()} ${p.pattern} ${p.depth > 0 ? 'raised' : 'engraved'}`;
  if (!existsSync(file)) {
    console.log(`SKIP ${name}: ${file} missing`);
    continue;
  }
  const soup = parseSTL(readFileSync(file));
  // The converted figurines are in arbitrary units (about 2 high): bring every model to 90 mm high.
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 2; i < soup.length; i += 3) (z0 = Math.min(z0, soup[i])), (z1 = Math.max(z1, soup[i]));
  for (let i = 0; i < soup.length; i++) soup[i] *= 90 / (z1 - z0);
  try {
    const r = run(name, soup, p, { detail: 'normal' });
    if (r.prepared.repaired.holes || r.prepared.repaired.sheets || r.prepared.repaired.flipped) console.log(`  repaired on the way in: ${JSON.stringify(r.prepared.repaired)}`);
    solid(name, r.positions, r.tris);
    flatBottom(name, r.original, r.positions, r.tris, false);
    amplitude(name, r.original, r.positions, p.depth, 0.6);
  } catch (e) {
    check(name, false, e instanceof TextureError ? `${e.code} (${e.count})` : String(e));
  }
}

// ---- Preview path: the same Surface displaced again with other settings gives the same closed topology.
{
  const prep = prepareSolid(cyl);
  const sub = subdivide(prep, 1, 2_000_000);
  const surf = new Surface(sub.verts, sub.tris);
  const fr = frameOf(prep);
  const t0 = performance.now();
  for (const pattern of PATTERNS) surf.displace({ ...base, pattern, projection: 'cylinder' }, fr, 1);
  const ms = (performance.now() - t0) / PATTERNS.length;
  const r = surf.displace({ ...base, pattern: 'carbon', projection: 'cylinder', depth: -0.4 }, fr, 1);
  solid('cached surface re-displaced', r.positions, sub.tris);
  console.log(`  re-displacing ${sub.tris.length / 3} triangles: ${ms.toFixed(0)} ms per pattern`);
}

console.log(failed ? 'texture: FAILED' : `texture: all ${passed} checks passed`);
process.exit(failed ? 1 : 0);
