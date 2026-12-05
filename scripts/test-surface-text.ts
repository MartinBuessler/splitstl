// Text or logo on a model (src/shared/surface-text.ts): emboss and engrave, flat and wrapped, on a cube, a cylinder
// and a sphere. Every output must be a closed valid solid, the volume must change by about the label's area × height,
// and a wrapped label must keep a constant height above the curved surface.
// usage: node scripts/run-ts.mjs scripts/test-surface-text.ts
import Module, { type CrossSection, type Manifold } from 'manifold-3d';
import opentype from 'opentype.js';
import { readFileSync } from 'node:fs';
import { textGlyphs } from '../src/client/tools/label-glyphs';
import { applyLabels, glyphRegion, labelSolid, ModelSurface, ringsRegion, soupOf, SurfaceTextError, type Placement, type Vec3 } from '../src/shared/surface-text';
import { logoOutline, type VectorLayer } from '../src/shared/logo3d';
import { meshHealth } from '../src/shared/writers';

const wasm = await Module();
wasm.setup();
let failed = 0, passed = 0;
const check = (ok: boolean, name: string, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`);
};
const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)} %`;

const buf = readFileSync('public/fonts/ArchivoBlack-Regular.ttf');
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const glyphs = textGlyphs(font, 'SplitSTL');
const region = (h: number) => glyphRegion(wasm, glyphs, h);

/** Closed and valid: manifold status, welded edges, positive volume. */
function closed(name: string, m: Manifold) {
  const soup = soupOf(m);
  const h = meshHealth(soup);
  const ok = m.status() === 'NoError' && h.watertight && m.volume() > 0;
  check(ok, `${name} is a closed solid`, `${m.numTri()} triangles, status ${m.status()}, open ${h.openEdges}, non-manifold ${h.nonManifoldEdges}, ${(m.volume() / 1000).toFixed(2)} cm³`);
  return soup;
}

function run(name: string, model: Manifold, labels: { region: CrossSection; placement: Placement }[]) {
  const surface = ModelSurface.of(model);
  const out = applyLabels(wasm, model, surface, labels);
  closed(name, out.result);
  return { out, surface, dv: out.result.volume() - model.volume() };
}

/**
 * Heights of the cap vertices of a label solid above (sign 1: triangles facing away from the surface) or below
 * (sign -1: facing into the model) a surface given by its outward unit normal and distance from it at a point.
 */
function capHeights(m: Manifold, sign: 1 | -1, normalAt: (p: Vec3) => Vec3, heightOf: (p: Vec3) => number) {
  const mesh = m.getMesh();
  const vp = mesh.vertProperties, np = mesh.numProp, tv = mesh.triVerts;
  const out: number[] = [];
  const P = (i: number): Vec3 => [vp[i * np], vp[i * np + 1], vp[i * np + 2]];
  for (let t = 0; t < tv.length; t += 3) {
    const a = P(tv[t]), b = P(tv[t + 1]), c = P(tv[t + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n);
    if (l < 1e-9) continue;
    const ctr: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const r = normalAt(ctr);
    if ((sign * (n[0] * r[0] + n[1] * r[1] + n[2] * r[2])) / l < 0.95) continue; // walls run along N, not across the surface
    for (const p of [a, b, c]) out.push(sign * heightOf(p));
  }
  return out;
}
const span = (xs: number[]) => `${xs.length} points, ${Math.min(...xs).toFixed(3)} to ${Math.max(...xs).toFixed(3)} mm`;
const inBand = (xs: number[], v: number, lo: number, hi: number) => xs.length > 50 && Math.min(...xs) > lo * v && Math.max(...xs) < hi * v;

const vertsOf = (m: Manifold) => {
  const mesh = m.getMesh();
  const pts: Vec3[] = [];
  for (let i = 0; i < mesh.vertProperties.length; i += mesh.numProp) pts.push([mesh.vertProperties[i], mesh.vertProperties[i + 1], mesh.vertProperties[i + 2]]);
  return pts;
};

// ---------------------------------------------------------------------------------------------------------------
// Cube 40 mm, centred: flat labels on its faces.
{
  const cube = wasm.Manifold.cube([40, 40, 40], true);
  const r8 = region(8);
  const A = r8.area();
  const b = r8.bounds();
  check(Math.abs(b.max[1] - b.min[1] - 8) < 0.01, 'text region is exactly the requested height', `${(b.max[1] - b.min[1]).toFixed(3)} × ${(b.max[0] - b.min[0]).toFixed(1)} mm, area ${A.toFixed(1)} mm²`);

  const e = run('cube top, flat emboss 1 mm', cube, [{ region: r8, placement: { point: [0, 0, 20], normal: [0, 0, 1], mode: 'emboss', wrap: false, depth: 1 } }]);
  check(Math.abs(e.dv - A) / A < 0.02, 'flat emboss adds area × height', `${e.dv.toFixed(1)} mm³ for ${A.toFixed(1)} (${pct(e.dv, A)})`);
  const top = e.out.result.boundingBox();
  check(Math.abs(top.max[2] - 21) < 1e-3, 'raised text tops at 21 mm', `${top.max[2].toFixed(3)}`);
  // Two colours: the model and the raised letters, touching without overlap.
  closed('two-colour base body', e.out.base!);
  closed('two-colour text body', e.out.text!);
  const sum = e.out.base!.volume() + e.out.text!.volume();
  check(Math.abs(sum - e.out.result.volume()) < 0.5, 'base + text volumes = the single solid', `${sum.toFixed(1)} vs ${e.out.result.volume().toFixed(1)} mm³`);
  check(Math.abs(e.out.text!.volume() - A) / A < 0.02, 'text body is only the raised part', `${e.out.text!.volume().toFixed(1)} mm³`);
  const tb = e.out.text!.boundingBox();
  check(tb.min[2] > 19.99 && tb.max[2] < 21.001, 'text body sits on the face (z 20 to 21)', `${tb.min[2].toFixed(3)} to ${tb.max[2].toFixed(3)}`);

  const g = run('cube side, flat engrave 1 mm', cube, [{ region: r8, placement: { point: [20, 0, 0], normal: [1, 0, 0], mode: 'engrave', wrap: false, depth: 1 } }]);
  check(Math.abs(-g.dv - A) / A < 0.02, 'flat engrave removes area × depth', `${g.dv.toFixed(1)} mm³ (${pct(-g.dv, A)})`);
  check(!g.out.text && !g.out.base, 'engrave only: no two-colour split');

  // Rotation: a quarter turn stands the text up along Y on the top face.
  const surf = ModelSurface.of(cube);
  const flat0 = labelSolid(wasm, surf, r8, { point: [0, 0, 20], normal: [0, 0, 1], mode: 'emboss', wrap: false, depth: 1 });
  const flat90 = labelSolid(wasm, surf, r8, { point: [0, 0, 20], normal: [0, 0, 1], mode: 'emboss', wrap: false, depth: 1, rotation: 90 });
  const b0 = flat0.solid.boundingBox(), b90 = flat90.solid.boundingBox();
  check(Math.abs(b0.max[0] - b0.min[0] - (b90.max[1] - b90.min[1])) < 0.01, 'rotation 90° turns the label on the face', `${(b0.max[0] - b0.min[0]).toFixed(1)} along X → ${(b90.max[1] - b90.min[1]).toFixed(1)} along Y`);
  // Reads the right way from outside: the first letter (S) is on the left (-X) seen from above with Y up.
  check(flat0.frame.R[0] > 0.99 && flat0.frame.U[1] > 0.99, 'top face: text right = +X, up = +Y');
  flat0.solid.delete();
  flat90.solid.delete();

  // Several labels at once: one raised, one engraved.
  const both = run('cube, two labels (emboss top + engrave side)', cube, [
    { region: r8, placement: { point: [0, 0, 20], normal: [0, 0, 1], mode: 'emboss', wrap: false, depth: 1 } },
    { region: r8, placement: { point: [0, -20, 0], normal: [0, -1, 0], mode: 'engrave', wrap: false, depth: 1.5 } },
  ]);
  check(Math.abs(both.dv - (A - 1.5 * A)) / A < 0.04, 'two labels: + area × 1 − area × 1.5', `${both.dv.toFixed(1)} mm³`);

  // A label that misses the model.
  let code = '';
  try {
    labelSolid(wasm, surf, r8, { point: [200, 0, 0], normal: [1, 0, 0], mode: 'emboss', wrap: false, depth: 1 }).solid.delete();
  } catch (err) {
    code = err instanceof SurfaceTextError ? err.message : String(err);
  }
  check(code === 'off_model', 'label away from the model is refused', code || 'no error');

  // Logo silhouette (VTracer-style layers: a ring and a square with a hole), engraved on the top face.
  const circle = (cx: number, cy: number, r: number, n = 48) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)] as [number, number]);
  const layers: VectorLayer[] = [
    { color: '#e6283c', polygons: [circle(100, 100, 80), circle(100, 100, 50).reverse()] },
    { color: '#143ca0', polygons: [[[220, 40], [380, 40], [380, 160], [220, 160]], [[260, 80], [260, 120], [340, 120], [340, 80]]] },
  ];
  const lo = logoOutline(wasm, layers, 60);
  const logo = ringsRegion(wasm, lo.rings, 16);
  const la = logo.area();
  const lg = run('logo engraved 1 mm on the cube top', cube, [{ region: logo, placement: { point: [0, 0, 20], normal: [0, 0, 1], mode: 'engrave', wrap: false, depth: 1 } }]);
  check(Math.abs(-lg.dv - la) / la < 0.02, 'logo engrave removes area × depth', `${lg.dv.toFixed(1)} mm³ for ${la.toFixed(1)} mm²`);
  logo.delete();
  r8.delete();
  cube.delete();
}

// ---------------------------------------------------------------------------------------------------------------
// Cylinder r 20, axis Z: wrapped labels on its side.
{
  const r = 20, H = 1, D = 0.8;
  const cyl = wasm.Manifold.cylinder(60, r, r, 256);
  const r8 = region(8);
  const A = r8.area();
  const w = r8.bounds().max[0] - r8.bounds().min[0];
  const pl: Placement = { point: [r, 0, 30], normal: [1, 0, 0], mode: 'emboss', wrap: true, depth: H };
  const e = run('cylinder, wrapped emboss 1 mm', cyl, [{ region: r8, placement: pl }]);
  const expect = A * H * (1 + H / (2 * r));
  check(Math.abs(e.dv - expect) / expect < 0.08, 'wrapped emboss adds about area × height', `${e.dv.toFixed(1)} mm³ for ${expect.toFixed(1)} (${pct(e.dv, expect)})`);
  closed('cylinder two-colour text body', e.out.text!);

  const ls = labelSolid(wasm, e.surface, r8, pl);
  const pts = vertsOf(ls.solid);
  const axisN = (p: Vec3): Vec3 => [p[0] / Math.hypot(p[0], p[1]), p[1] / Math.hypot(p[0], p[1]), 0];
  const axisH = (p: Vec3) => Math.hypot(p[0], p[1]) - r;
  const tops = capHeights(ls.solid, 1, axisN, axisH);
  check(inBand(tops, H, 0.95, 1.08), 'wrapped text keeps its height above the curved side', span(tops));
  const ang = pts.map((p) => Math.atan2(p[1], p[0]));
  const arc = (Math.max(...ang) - Math.min(...ang)) * r;
  check(Math.abs(arc - w) / w < 0.03, 'wrapped text keeps its width along the curve (arc length)', `${arc.toFixed(2)} mm of arc for ${w.toFixed(2)} mm of text`);
  const zs = pts.map((p) => p[2]);
  check(Math.abs(Math.max(...zs) - Math.min(...zs) - 8) < 0.05, 'wrapped text keeps its height along the axis', `${(Math.max(...zs) - Math.min(...zs)).toFixed(3)} mm`);
  ls.solid.delete();

  const g = run('cylinder, wrapped engrave 0.8 mm', cyl, [{ region: r8, placement: { ...pl, mode: 'engrave', depth: D } }]);
  const expectG = A * D * (1 - D / (2 * r));
  check(Math.abs(-g.dv - expectG) / expectG < 0.08, 'wrapped engrave removes about area × depth', `${g.dv.toFixed(1)} mm³ for ${expectG.toFixed(1)} (${pct(-g.dv, expectG)})`);
  const cut = labelSolid(wasm, g.surface, r8, { ...pl, mode: 'engrave', depth: D });
  const floor = capHeights(cut.solid, -1, axisN, axisH);
  check(inBand(floor, D, 0.95, 1.08), 'wrapped engraving keeps its depth under the curved side', span(floor));
  cut.solid.delete();

  // Flat stamp on the same cylinder: one plane, from under the lowest surface point to 1 mm above the highest.
  const f = labelSolid(wasm, e.surface, r8, { ...pl, wrap: false });
  const fx = vertsOf(f.solid).map((p) => p[0]);
  check(Math.abs(Math.max(...fx) - (r + H)) < 1e-3, 'flat stamp tops 1 mm above the highest point', `x max ${Math.max(...fx).toFixed(3)}`);
  check(Math.min(...fx) < r * Math.cos(w / 2 / r) - 0.29 + 0.5, 'flat stamp reaches under the lowest point', `x min ${Math.min(...fx).toFixed(2)}, surface at the ends ${Math.sqrt(r * r - (w / 2) ** 2).toFixed(2)}`);
  f.solid.delete();
  const fl = run('cylinder, flat emboss', cyl, [{ region: r8, placement: { ...pl, wrap: false } }]);
  check(fl.dv > A * H, 'flat emboss on a curve fills the gap under the letters', `${fl.dv.toFixed(1)} mm³`);

  // A logo wrapped on the side.
  const lo = logoOutline(wasm, [{ color: '#000', polygons: [[[0, 0], [100, 0], [100, 30], [0, 30]], [[10, 10], [10, 20], [90, 20], [90, 10]]] }], 40);
  const logo = ringsRegion(wasm, lo.rings, 12);
  run('cylinder, wrapped logo emboss', cyl, [{ region: logo, placement: pl }]);
  logo.delete();
  r8.delete();
  cyl.delete();
}

// ---------------------------------------------------------------------------------------------------------------
// Sphere r 25: wrapped and flat labels on a doubly curved surface.
{
  const R = 25, H = 1;
  const sph = wasm.Manifold.sphere(R, 192);
  const r8 = region(7);
  const A = r8.area();
  const pl: Placement = { point: [0, -R, 0], normal: [0, -1, 0], mode: 'emboss', wrap: true, depth: H };
  const e = run('sphere, wrapped emboss 1 mm', sph, [{ region: r8, placement: pl }]);
  const expect = A * H * (1 + H / R);
  check(Math.abs(e.dv - expect) / expect < 0.12, 'wrapped emboss on a sphere adds about area × height', `${e.dv.toFixed(1)} mm³ for ${expect.toFixed(1)} (${pct(e.dv, expect)})`);
  const ls = labelSolid(wasm, e.surface, r8, pl);
  const radN = (p: Vec3): Vec3 => [p[0] / Math.hypot(...p), p[1] / Math.hypot(...p), p[2] / Math.hypot(...p)];
  const tops = capHeights(ls.solid, 1, radN, (p) => Math.hypot(...p) - R);
  check(inBand(tops, H, 0.93, 1.1), 'wrapped text keeps its height above the sphere', span(tops));
  ls.solid.delete();
  const g = run('sphere, wrapped engrave 0.8 mm', sph, [{ region: r8, placement: { ...pl, mode: 'engrave', depth: 0.8 } }]);
  check(g.dv < -0.8 * A * 0.85 && g.dv > -0.8 * A * 1.15, 'wrapped engrave on a sphere removes about area × depth', `${g.dv.toFixed(1)} mm³ for ${(-0.8 * A).toFixed(1)}`);
  const gc = labelSolid(wasm, g.surface, r8, { ...pl, mode: 'engrave', depth: 0.8 });
  const sfloor = capHeights(gc.solid, -1, radN, (p) => Math.hypot(...p) - R);
  check(inBand(sfloor, 0.8, 0.93, 1.1), 'wrapped engraving keeps its depth under the sphere', span(sfloor));
  gc.solid.delete();
  const f = run('sphere, flat engrave 0.8 mm', sph, [{ region: r8, placement: { ...pl, mode: 'engrave', wrap: false, depth: 0.8 } }]);
  check(f.dv < -0.8 * A, 'flat engrave on a sphere cuts at least area × depth', `${f.dv.toFixed(1)} mm³`);
  r8.delete();
  sph.delete();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
