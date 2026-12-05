// Free tools geometry tests: every generated body must be a closed, valid solid. node dist-server/scripts/test-tools.mjs
import Module from 'manifold-3d';
import opentype from 'opentype.js';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { BALL_TAB, ballMesh, lampMinWidth, lithophaneMesh, ornamentMesh, type Picture } from '../src/shared/lithophane';
import { meshHealth, measureSoup, soupToMesh, writeModel } from '../src/shared/writers';
import { extrude, polygonPath, roundedRect, textShapes } from '../src/client/tools/text3d';
import { isClosed, reduceSoup } from '../src/shared/reduce';
import { weld } from '../src/shared/geometry';
import { COLOR_EPS, colorLithophane, separate, type ColorOptions, type RGBPicture } from '../src/shared/lithocolor';
import { arrange, BOX, lightBox, type LightBoxOptions } from '../src/shared/lightbox';
import { multipart3MF } from '../src/shared/multipart3mf';
import type { MeshData } from '../src/shared/types';

const wasm = await Module();
wasm.setup();
let failed = false;

function solid(name: string, soup: Float32Array, expectBodies?: number, expectGenus?: number) {
  const h = meshHealth(soup);
  const mesh = soupToMesh(soup);
  let status = 'n/a', vol = 0, bodies = 0, genus = NaN;
  try {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
    status = m.status();
    vol = m.volume();
    bodies = m.decompose().length;
    genus = m.genus();
    m.delete();
  } catch (e) {
    status = String(e);
  }
  const ok =
    h.watertight && status === 'NoError' && vol > 0 && (expectBodies === undefined || bodies === expectBodies) && (expectGenus === undefined || genus === expectGenus);
  if (!ok) failed = true;
  const size = measureSoup(soup).size;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${soup.length / 9} tris, ${size.map((v) => v.toFixed(1)).join('×')} mm, open=${h.openEdges} nonManifold=${h.nonManifoldEdges} manifold=${status} vol=${(vol / 1000).toFixed(2)}cm3 bodies=${bodies} genus=${genus}`);
  return { vol, size, min: measureSoup(soup).min };
}

/** A named sanity check on numbers. */
function expect(name: string, ok: boolean, detail: string) {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
}

/**
 * Triangles lying in the plane `axis` = value (within 1e-4) whose normal points the wrong way along that axis
 * (sign = +1 or -1): a folded triangle in a flat face shows up here (manifold's status does not see it).
 * Slivers under 1e-4 mm2 (collinear points along straight edges) have no meaningful orientation and are skipped.
 */
function flipped(soup: Float32Array, value: number, sign: number, axis = 2) {
  let bad = 0, n = 0;
  const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
  for (let i = 0; i < soup.length; i += 9) {
    if (Math.abs(soup[i + axis] - value) > 1e-4 || Math.abs(soup[i + 3 + axis] - value) > 1e-4 || Math.abs(soup[i + 6 + axis] - value) > 1e-4) continue;
    n++;
    const nz = (soup[i + 3 + a] - soup[i + a]) * (soup[i + 6 + b] - soup[i + b]) - (soup[i + 3 + b] - soup[i + b]) * (soup[i + 6 + a] - soup[i + a]);
    if (Math.abs(nz) < 2e-4) continue;
    if (nz * sign <= 0) bad++;
  }
  return { bad, n };
}

// Lithophanes from a synthetic heightmap.
const cols = 80, rows = 50;
const thick = new Float32Array(cols * rows);
for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) thick[r * cols + q] = 0.8 + 2.2 * (0.5 + 0.5 * Math.sin(q / 6) * Math.cos(r / 5));
const hm = { cols, rows, W: 100, H: 62.5, thick };
solid('lithophane flat', lithophaneMesh(hm, 'flat'), 1);
solid('lithophane curved 120°', lithophaneMesh(hm, 'curved', 120), 1);
solid('lithophane cylinder', lithophaneMesh(hm, 'cylinder'), 1, 1);

// Night-light lamp: the cylinder on a base with a tea-light recess (closed, a cup) or hole (a ring).
{
  const W = Math.ceil(lampMinWidth(40)) + 4, R = W / (2 * Math.PI);
  const lampHm = { cols: 160, rows: 50, W, H: 62.5, thick: new Float32Array(160 * 50) };
  for (let r = 0; r < 50; r++) for (let q = 0; q < 160; q++) lampHm.thick[r * 160 + q] = 0.8 + 2.2 * (0.5 + 0.5 * Math.sin(q / 6) * Math.cos(r / 5));
  for (const mode of ['recess', 'hole'] as const) {
    const soup = lithophaneMesh(lampHm, 'cylinder', 120, { mode, light: 40 });
    const s = solid(`lithophane lamp, base with tea-light ${mode}`, soup, 1, mode === 'recess' ? 0 : 1);
    const dia = 2 * (R + 3 + 2.5);
    const bottom = flipped(soup, 0, -1), top = flipped(soup, 4, 1), floor = flipped(soup, 2, 1);
    // Volume: tube between R + 0.8 and R + 3, plus the base disc minus the recess or hole.
    const tube = (r0: number, r1: number) => Math.PI * (r1 * r1 - r0 * r0) * 62.5;
    const disc = Math.PI * (dia / 2) ** 2 * 4 - Math.PI * 20 * 20 * (mode === 'recess' ? 2 : 4);
    const vMin = tube(R, R + 0.8) + disc, vMax = tube(R, R + 3) + disc;
    expect(`lamp ${mode}: size and faces`, Math.abs(s.size[0] - dia) < 0.2 && Math.abs(s.size[2] - 66.5) < 1e-3 && s.min[2] === 0 && bottom.bad === 0 && top.bad === 0 && floor.bad === 0 && s.vol > vMin && s.vol < vMax,
      `Ø ${s.size[0].toFixed(1)} (expect ${dia.toFixed(1)}), height ${s.size[2].toFixed(2)}, bottom faces ${bottom.n} (${bottom.bad} flipped), base top ${top.n} (${top.bad} flipped), recess floor ${floor.n} (${floor.bad} flipped), vol ${(s.vol / 1000).toFixed(1)} in [${(vMin / 1000).toFixed(1)}, ${(vMax / 1000).toFixed(1)}] cm3`);
  }
}

// Ornament and ball sample a synthetic picture (rings and stripes, 4:3).
const picture = (c: number, r: number): Picture => {
  const dark = new Float32Array(c * r);
  for (let y = 0; y < r; y++) for (let x = 0; x < c; x++) dark[y * c + x] = 0.5 + 0.5 * Math.sin((x / c) * 18) * Math.cos((y / r) * 11);
  return { cols: c, rows: r, dark };
};
const base = { tmin: 0.8, tmax: 3, border: 3, res: 0.4, maxSamples: 400_000, aspect: 4 / 3, picture };
for (const outline of ['circle', 'heart', 'star'] as const) {
  const r = ornamentMesh(wasm, { ...base, outline, W: 80 });
  const s = solid(`lithophane ornament ${outline}`, r.soup, 1, 1);
  // Width of the outline, a loop above it, 4 mm frame; volume between a 0.8 mm and a 4 mm disc of that outline.
  const topF = flipped(r.soup, 4, 1), botF = flipped(r.soup, 0, -1);
  const area = outline === 'circle' ? Math.PI * 40 * 40 : outline === 'heart' ? 0.62 * 80 * 80 : 0.36 * 80 * 80;
  expect(`ornament ${outline}: size and faces`, Math.abs(s.size[0] - 80) < 0.5 && s.size[1] > 0.85 * 80 && s.size[1] < 1.25 * 80 && Math.abs(s.size[2] - 4) < 1e-3 && s.min[2] === 0 && topF.bad === 0 && botF.bad === 0 && topF.n > 0 && botF.n > 0 && s.vol > 0.8 * area && s.vol < 4 * area * 1.1,
    `${s.size.map((v) => v.toFixed(1)).join(' × ')} mm, vol ${(s.vol / 1000).toFixed(1)} cm3 (outline ≈ ${(area / 100).toFixed(0)} cm2), frame top ${topF.n} faces (${topF.bad} flipped), bottom ${botF.n} (${botF.bad}), ${r.light.cols}×${r.light.rows} preview`);
}
for (const [label, D, opening, loop, aspect] of [
  ['Ø80, 40 mm opening, loop', 80, 40, true, 4 / 3],
  ['Ø80, no loop', 80, 40, false, 4 / 3],
  ['Ø60, 20 mm opening (flared foot)', 60, 20, true, 1],
  ['Ø70, panorama all the way round', 70, 38, true, 5],
  ['Ø50, opening too wide (reduced)', 50, 60, true, 16 / 9],
] as const) {
  const r = ballMesh({ ...base, D, opening, loop, aspect });
  const s = solid(`lithophane ball ${label}`, r.soup, 1, loop ? 1 : 0);
  // Shell: every vertex is on the inner sphere or at least 0.8 mm outside it; the bed ring faces down;
  // the opening at z = 0 has the reported diameter; the cap under the tab faces up.
  const Ro = D / 2, R = Ro - 3;
  let zc = 0;
  let minR = Infinity, thin = 0;
  for (let i = 0; i < r.soup.length; i += 3) if (r.soup[i + 2] < 1e-6) minR = Math.min(minR, Math.hypot(r.soup[i], r.soup[i + 1]));
  zc = Math.sqrt(R * R - (r.opening / 2) ** 2);
  for (let i = 0; i < r.soup.length; i += 3) {
    const d = Math.hypot(r.soup[i], r.soup[i + 1], r.soup[i + 2] - zc);
    if (d > R + 1e-3 && d < R + 0.8 - 1e-3) thin++;
  }
  const bed = flipped(r.soup, 0, -1);
  const tabH = loop ? 2 * BALL_TAB.hole + BALL_TAB.under + BALL_TAB.wall : 0;
  const cap = flipped(r.soup, r.size[2] - tabH, 1), finFront = flipped(r.soup, -BALL_TAB.thick / 2, -1, 1), finBack = flipped(r.soup, BALL_TAB.thick / 2, 1, 1);
  expect(`ball ${label}: flat faces`, cap.n > 0 && cap.bad === 0 && finFront.bad === 0 && finBack.bad === 0 && finFront.n === (loop ? 68 : 0),
    `cap ${cap.n} faces (${cap.bad} flipped), tab front ${finFront.n} (${finFront.bad}), back ${finBack.n} (${finBack.bad})`);
  const vShell = (4 / 3) * Math.PI * (Ro ** 3 - R ** 3);
  expect(`ball ${label}: shell, opening, bed`, thin === 0 && Math.abs(minR * 2 - r.opening) < 0.05 && bed.bad === 0 && bed.n > 0 && s.size[0] < D + 0.01 && s.size[0] > D - 2 * (3 - 0.8) && s.vol > 0.4 * vShell && s.vol < 1.2 * vShell && Math.abs(s.size[2] - r.size[2]) < 0.01,
    `opening Ø${r.opening.toFixed(1)} (asked ${opening}), ${thin} vertices thinner than 0.8 mm, bed ${bed.n} faces (${bed.bad} flipped), height ${s.size[2].toFixed(1)}, vol ${(s.vol / 1000).toFixed(1)} cm3 (shell ${(vShell / 1000).toFixed(1)}), picture ${r.light.W.toFixed(0)} × ${r.light.H.toFixed(0)} mm`);
}

// Text and plates.
const font = (file: string) => opentype.parse(readFileSync(`public/fonts/${file}`).buffer as ArrayBuffer);
for (const f of ['ArchivoBlack-Regular.ttf', 'BebasNeue-Regular.ttf', 'BlackOpsOne-Regular.ttf', 'Pacifico-Regular.ttf', 'Lobster-Regular.ttf']) {
  const { shapes, box } = textShapes(font(f), 'SplitSTL 08\nAbc', 12);
  const text = extrude(shapes, 2, 3);
  // Glyphs may overlap in script fonts: check each glyph body separately.
  let bad = 0;
  for (const s of shapes) {
    const h = meshHealth(extrude([s], 2, 3));
    if (!h.watertight) bad++;
  }
  const ok = shapes.length > 0 && bad === 0 && box.max.x > box.min.x;
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} text ${f}: ${shapes.length} glyph shapes, ${bad} not watertight, ${(text.length / 9) | 0} tris, ${(box.max.x - box.min.x).toFixed(1)}×${(box.max.y - box.min.y).toFixed(1)} mm`);
}
const plate = roundedRect(0, 0, 80, 30, 4);
plate.holes.push(polygonPath(-32, 0, 3, 0));
solid('keychain plate with hole', extrude([plate], 3, 0, 12), 1);
const tol = roundedRect(0, 0, 90, 24, 3);
[0, 4, 6].forEach((sides, i) => tol.holes.push(polygonPath(-25 + i * 25, -2, 3.2 / (sides ? Math.cos(Math.PI / sides) : 1), sides, sides === 4 ? Math.PI / 4 : 0)));
solid('tolerance plate (round, square, hex holes)', extrude([tol], 5, 0, 32), 1);
solid('hex pin', extrude([new THREE.Shape(polygonPath(0, 0, 3 / Math.cos(Math.PI / 6), 6).getPoints().reverse())], 10), 1);

// Writers: the two-colour 3MF keeps both bodies, at their heights.
const two = writeModel('3mf', [{ name: 'plate', soup: extrude([plate], 3) }, { name: 'text', soup: extrude(textShapes(font('ArchivoBlack-Regular.ttf'), 'AB', 10).shapes, 2, 3) }], 'test');
const model = strFromU8(unzipSync(two)['3D/3dmodel.model']);
const items = [...model.matchAll(/<item objectid="\d+" transform="([^"]+)"/g)].map((m) => m[1].split(' ').map(Number));
const ok3mf = items.length === 2 && Math.abs(items[1][11] - 3) < 1e-6 && Math.abs(items[0][11]) < 1e-6;
if (!ok3mf) failed = true;
console.log(`${ok3mf ? 'PASS' : 'FAIL'} two-colour 3MF: ${items.length} objects, text lifted to z=${items[1]?.[11]}`);
for (const f of ['stl', 'stl-ascii', 'obj', 'ply'] as const) {
  const bytes = writeModel(f, [{ name: 'p', soup: extrude([plate], 3) }], 'p');
  const okf = bytes.length > 100;
  if (!okf) failed = true;
  console.log(`${okf ? 'PASS' : 'FAIL'} writer ${f}: ${bytes.length} bytes`);
}
// Converter: STL size reduction (meshoptimizer). Closed meshes stay closed, an open mesh keeps its border.
function torusSoup(nu: number, nv: number, R = 40, r = 12) {
  const at = (i: number, j: number) => {
    const u = (2 * Math.PI * (i % nu)) / nu, v = (2 * Math.PI * (j % nv)) / nv;
    return [(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)];
  };
  const out: number[] = [];
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) out.push(...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i, j + 1));
  return new Float32Array(out);
}
function borderEdges(soup: Float32Array) {
  const w = weld(soup);
  const count = new Map<number, number>();
  const nv = w.verts.length / 3;
  for (let i = 0; i < w.tris.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = w.tris[i + k], b = w.tris[i + ((k + 1) % 3)];
      const key = Math.min(a, b) * nv + Math.max(a, b);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  return [...count.values()].filter((n) => n === 1).length;
}
const torus = torusSoup(160, 100);
for (const pct of [50, 10]) {
  const r = await reduceSoup(torus, (torus.length / 9) * (pct / 100));
  const ok = r.closedBefore && r.closedAfter && r.reachedTarget && r.after <= Math.ceil((r.before * pct) / 100) + 2 && r.errorMm < 1;
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} reduce torus to ${pct} %: ${r.before} → ${r.after} tris, closed ${r.closedBefore} → ${r.closedAfter}, error ${r.errorMm.toFixed(3)} mm`);
  solid(`reduced torus ${pct} % is a valid solid`, r.soup, 1);
}
const litho = lithophaneMesh(hm, 'flat');
const rl = await reduceSoup(litho, litho.length / 9 / 4);
solid(`reduced lithophane (${rl.before} → ${rl.after} tris, closed ${rl.closedAfter})`, rl.soup, 1);
// Open bumpy sheet: locking the border keeps every border edge.
const sheet: number[] = [];
const hgt = (x: number, y: number) => 3 * Math.sin(x / 7) * Math.cos(y / 9);
for (let x = 0; x < 80; x++)
  for (let y = 0; y < 80; y++) sheet.push(x, y, hgt(x, y), x + 1, y, hgt(x + 1, y), x + 1, y + 1, hgt(x + 1, y + 1), x, y, hgt(x, y), x + 1, y + 1, hgt(x + 1, y + 1), x, y + 1, hgt(x, y + 1));
const sheetSoup = new Float32Array(sheet);
const rs = await reduceSoup(sheetSoup, sheetSoup.length / 9 / 5, { lockBorder: true });
const okSheet = !rs.closedBefore && !rs.closedAfter && rs.after < rs.before / 2 && borderEdges(rs.soup) === borderEdges(sheetSoup);
if (!okSheet) failed = true;
console.log(`${okSheet ? 'PASS' : 'FAIL'} reduce open sheet with locked border: ${rs.before} → ${rs.after} tris, border edges ${borderEdges(sheetSoup)} → ${borderEdges(rs.soup)}`);
const w0 = weld(torus);
const okClosed = isClosed(w0.tris, w0.verts.length / 3) && !isClosed(w0.tris.slice(3), w0.verts.length / 3);
if (!okClosed) failed = true;
console.log(`${okClosed ? 'PASS' : 'FAIL'} isClosed: torus closed, torus minus one triangle open`);
// ---- Colour lithophane (CMYW): every body closed, bodies touching without overlapping, thicknesses in range. ----
{
  const meshSoup = (m: MeshData) => {
    const out = new Float32Array(m.indices.length * 3);
    for (let i = 0; i < m.indices.length; i++) out.set(m.positions.subarray(m.indices[i] * 3, m.indices[i] * 3 + 3), i * 3);
    return out;
  };
  const toM = (m: MeshData) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
  // Hues across, brightness down, a dark band and a white band: every layer goes from absent to full.
  const rgbPic = (c: number, r: number): RGBPicture => {
    const rgb = new Float32Array(c * r * 3);
    for (let y = 0; y < r; y++)
      for (let x = 0; x < c; x++) {
        const h = (x / c) * 6, v = y < r * 0.15 ? 1 : y > r * 0.85 ? 0 : 1 - (0.7 * y) / r, s = y < r * 0.15 ? 0 : 1;
        // HSV to RGB.
        const k = (n: number) => {
          const e = (n + h) % 6;
          return v - v * s * Math.max(0, Math.min(e, 4 - e, 1));
        };
        rgb[(y * c + x) * 3] = k(5);
        rgb[(y * c + x) * 3 + 1] = k(3);
        rgb[(y * c + x) * 3 + 2] = k(1);
      }
    return { cols: c, rows: r, rgb };
  };
  const cases: [string, Partial<ColorOptions>][] = [
    ['flat CMY', { shape: 'flat' }],
    ['flat CMYK, fine detail', { shape: 'flat', black: true, res: 0.2 }],
    ['curved 120° CMY', { shape: 'curved', arcDeg: 120 }],
    ['cylinder CMYK', { shape: 'cylinder', W: 120, black: true }],
    ['cylinder lamp, recess base', { shape: 'cylinder', W: 150, base: { mode: 'recess', light: 40 }, res: 0.4 }],
    ['cylinder lamp, hole base', { shape: 'cylinder', W: 150, base: { mode: 'hole', light: 40 }, res: 0.4 }],
  ];
  for (const [label, extra] of cases) {
    const o: ColorOptions = { shape: 'flat', W: 60, arcDeg: 120, tmin: 0.8, tmax: 2.8, layer: 0.6, black: false, border: 2, res: 0.25, maxSamples: 120_000, aspect: 4 / 3, picture: rgbPic, ...extra };
    const r = colorLithophane(o);
    const expectKeys = ['white', 'cyan', 'magenta', 'yellow', ...(o.black ? ['black'] : []), ...(o.base ? ['base'] : [])];
    expect(`colour ${label}: bodies`, r.bodies.map((b) => b.key).join() === expectKeys.join(), `${r.bodies.map((b) => `${b.name} (slot ${b.slot})`).join(', ')}, grid ${r.grid.cols}×${r.grid.rows} / colour ${r.grid.ccols}×${r.grid.crows} (f=${r.grid.f})`);
    for (const b of r.bodies) solid(`colour ${label}: ${b.name}`, meshSoup(b.mesh), 1, b.key === 'base' && o.base?.mode === 'hole' ? 1 : o.shape === 'cylinder' && b.key !== 'base' ? 1 : 0);
    // Thickness ranges: white between tmin and tmax, each colour layer between 0 and the layer max, all reached.
    let wMin = Infinity, wMax = -Infinity;
    for (const t of r.white) {
      wMin = Math.min(wMin, t);
      wMax = Math.max(wMax, t);
    }
    const ranges = r.layers.map((l) => {
      let lo = Infinity, hi = -Infinity;
      for (const t of l.thick) {
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
      }
      return [lo, hi];
    });
    expect(`colour ${label}: thickness ranges`, Math.abs(wMin - o.tmin) < 0.05 && Math.abs(wMax - o.tmax) < 1e-4 && ranges.every(([lo, hi]) => lo === 0 && hi <= o.layer + 1e-6 && hi > 0.95 * o.layer),
      `white ${wMin.toFixed(2)}–${wMax.toFixed(2)} mm, ${r.layers.map((l, i) => `${l.key} ${ranges[i][0].toFixed(2)}–${ranges[i][1].toFixed(2)}`).join(', ')} (max ${o.layer})`);
    // Geometric thickness of each body along the stack (flat: z extent of the colour layers; curved: radial).
    if (o.shape === 'flat') {
      const zs = r.bodies.map((b) => measureSoup(meshSoup(b.mesh)));
      const nCol = r.layers.length;
      expect(`colour ${label}: stack heights`, zs[1].min[2] === 0 && zs.slice(1).every((z) => z.max[2] <= nCol * (o.layer + COLOR_EPS) + 1e-4) && Math.abs(zs[0].max[2] - zs[0].min[2]) <= o.tmax + nCol * (o.layer + COLOR_EPS) + 1e-3,
        `colour layers up to z=${Math.max(...zs.slice(1).map((z) => z.max[2])).toFixed(2)} mm (≤ ${(nCol * (o.layer + COLOR_EPS)).toFixed(2)}), white top at ${zs[0].max[2].toFixed(2)} mm`);
    }
    // No overlap: the intersection of every pair has no volume; together they make one solid (they touch).
    const ms = r.bodies.map((b) => toM(b.mesh));
    let worst = 0, pairs = 0;
    for (let i = 0; i < ms.length; i++)
      for (let j = i + 1; j < ms.length; j++) {
        const x = ms[i].intersect(ms[j]);
        worst = Math.max(worst, x.volume());
        x.delete();
        pairs++;
      }
    const all = wasm.Manifold.union(ms);
    const sum = ms.reduce((s, m) => s + m.volume(), 0);
    const parts = all.decompose();
    expect(`colour ${label}: no overlap, one object`, worst < 1e-3 && Math.abs(all.volume() - sum) < 1e-3 * sum && parts.length === 1,
      `${pairs} pairs, largest intersection ${worst.toExponential(1)} mm3, union ${(all.volume() / 1000).toFixed(3)} vs sum ${(sum / 1000).toFixed(3)} cm3, ${parts.length} piece(s) together, size ${r.size.map((v) => v.toFixed(1)).join(' × ')} mm`);
    for (const m of [...ms, all, ...parts]) m.delete();
    // The 3MF: one parent object with a component per body, names, colours and filament slots for the slicers.
    if (label === 'flat CMYK, fine detail' || label === 'cylinder lamp, recess base') {
      const files = unzipSync(multipart3MF(r.bodies, 'Colour lithophane', 'test'));
      const model = strFromU8(files['3D/3dmodel.model']);
      const meshes = [...model.matchAll(/<object id="(\d+)" type="model" name="([^"]+)" pid="1" pindex="(\d+)"><mesh>([\s\S]*?)<\/mesh>/g)];
      const comps = [...model.matchAll(/<component objectid="(\d+)"\/>/g)].map((m) => m[1]);
      const bambu = strFromU8(files['Metadata/model_settings.config']);
      const prusa = strFromU8(files['Metadata/Slic3r_PE_model.config']);
      const closed = meshes.every((m) => {
        const v = [...m[4].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((x) => [+x[1], +x[2], +x[3]]);
        const t = [...m[4].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((x) => [+x[1], +x[2], +x[3]]);
        const soup = new Float32Array(t.length * 9);
        t.forEach((tr, i) => tr.forEach((k, j) => soup.set(v[k], i * 9 + j * 3)));
        return meshHealth(soup).watertight;
      });
      const slots = [...bambu.matchAll(/<part id="(\d+)" subtype="normal_part">\s*<metadata key="name" value="([^"]+)"\/>\s*<metadata key="extruder" value="(\d+)"\/>/g)].map((m) => `${m[2]}:${m[3]}`);
      expect(`colour ${label}: 3MF`, meshes.length === r.bodies.length && comps.length === r.bodies.length && closed && slots.length === r.bodies.length && (prusa.match(/<volume /g) ?? []).length === r.bodies.length && /<base name="Cyan" displaycolor="#00AEEFFF"\/>/.test(model),
        `${meshes.length} mesh objects (${meshes.map((m) => m[2]).join(', ')}), parent with ${comps.length} components, all closed: ${closed}, slots ${slots.join(' ')}`);
    }
  }
  // Separation: white keeps its brightness (HSV value), the colour layers its hue; grey has no colour.
  const red = separate(1, 0, 0, true), grey = separate(0.5, 0.5, 0.5, true), dark = separate(0.02, 0.01, 0.01, true);
  expect('colour separation', red.value === 1 && red.c === 0 && red.m === 1 && red.y === 1 && red.k === 0 && grey.c === 0 && grey.m === 0 && grey.y === 0 && dark.k > 0.8 && dark.c === 0,
    `red → C${red.c} M${red.m} Y${red.y} K${red.k}, grey → C${grey.c} M${grey.m} Y${grey.y}, near black → K${dark.k.toFixed(2)} C${dark.c.toFixed(2)}`);
}

// ---- Framed flat lithophanes without a loop: heart, rounded frame, circle. ----
for (const outline of ['heart', 'rect', 'circle'] as const) {
  const r = ornamentMesh(wasm, { ...base, outline, W: 90, loop: false });
  const s = solid(`flat lithophane, ${outline} outline (no loop)`, r.soup, 1, 0);
  expect(`flat ${outline}: size`, Math.abs(s.size[0] - 90) < 0.5 && (outline !== 'rect' || Math.abs(s.size[1] - 90 * 0.75) < 0.5) && s.size[1] < 95,
    `${s.size.map((v) => v.toFixed(1)).join(' × ')} mm`);
}

// ---- Light box: frame, panels and lid closed; the panels fit their grooves with the clearance. ----
{
  for (const [label, opts] of [
    ['100 mm, 4 photos', { W: 100, H: 100, panels: 4 }],
    ['80 mm, 1 photo, tight clearance, big light', { W: 80, H: 60, panels: 1, clearance: 0.15, light: 90 }],
  ] as const) {
    const photos = [0, 1, 2, 3].map((k) => (k < opts.panels ? picture : null));
    const o: LightBoxOptions = { tmin: 0.8, tmax: 3, clearance: 0.3, baseH: 20, light: 40, border: 2, res: 0.5, maxSamples: 60_000, photos, ...opts };
    const box = lightBox(wasm, o);
    const D = box.dims;
    for (const p of box.parts) solid(`light box ${label}: ${p.name}`, p.soup, 1);
    const frame = box.parts.find((p) => p.kind === 'frame')!, lid = box.parts.find((p) => p.kind === 'lid')!;
    const fM = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: soupToMesh(frame.placed).positions, triVerts: soupToMesh(frame.placed).indices }));
    const lM = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: soupToMesh(lid.placed).positions, triVerts: soupToMesh(lid.placed).indices }));
    let worst = 0, gapHit = 0, ok = true;
    const notes: string[] = [];
    box.parts
      .filter((p) => p.kind === 'panel')
      .forEach((p, k) => {
        const pm = soupToMesh(p.placed);
        const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: pm.positions, triVerts: pm.indices }));
        for (const other of [fM, lM]) {
          const x = m.intersect(other);
          worst = Math.max(worst, x.volume());
          x.delete();
        }
        // The panel's box grown by the clearance (less 0.02 mm) on every side but its bottom (it rests in the groove).
        const b = m.boundingBox();
        const e = D.cl - 0.02;
        const grown = wasm.Manifold.cube([b.max[0] - b.min[0] + 2 * e, b.max[1] - b.min[1] + 2 * e, b.max[2] - b.min[2] + e]).translate([b.min[0] - e, b.min[1] - e, b.min[2]]);
        for (const other of [fM, lM]) {
          const x = grown.intersect(other);
          gapHit = Math.max(gapHit, x.volume());
          x.delete();
        }
        const ext = measureSoup(p.soup);
        const thick = ext.size[2], inGroove = D.post - (BOX.groove - D.cl);
        ok &&= thick <= D.groove - 2 * D.cl + 1e-4 && Math.abs(ext.size[0] - D.Wp) < 1e-3 && Math.abs(ext.size[1] - D.Hp) < 1e-3 && inGroove > 0 && BOX.groove - D.cl >= 1;
        if (k === 0) notes.push(`panel ${ext.size.map((v) => v.toFixed(1)).join(' × ')} mm (groove ${D.groove.toFixed(2)} mm wide, ${BOX.groove} mm deep), visible ${(D.win.x1 - D.win.x0).toFixed(1)} × ${(D.win.y1 - D.win.y0).toFixed(1)} mm`);
        m.delete();
        grown.delete();
      });
    expect(`light box ${label}: panels fit with ${D.cl} mm clearance`, ok && worst < 1e-6 && gapHit < 1e-6, `${notes.join('')}; overlap ${worst.toExponential(1)} mm3, inside the clearance ${gapHit.toExponential(1)} mm3`);
    // Light cavity (clamped to the inside of the box), floor under it, cable notch through the back.
    const cavity = D.light <= D.lightMax && D.light <= o.light;
    const fs = measureSoup(frame.soup), ls = measureSoup(lid.soup);
    expect(`light box ${label}: sizes`, cavity && Math.abs(fs.size[0] - D.W) < 1e-3 && Math.abs(fs.size[2] - (D.hb + D.H)) < 1e-3 && Math.abs(ls.size[2] - D.lidT) < 1e-3 && ls.min[2] === 0 && box.light.length === opts.panels,
      `frame ${fs.size.map((v) => v.toFixed(1)).join(' × ')}, lid ${ls.size.map((v) => v.toFixed(1)).join(' × ')} mm, light Ø${D.light.toFixed(1)} (asked ${o.light}, max ${D.lightMax.toFixed(1)}), ${box.light.length} photo panel(s)`);
    fM.delete();
    lM.delete();
    // Parts laid out for printing do not overlap.
    const laid = arrange(box.parts);
    const boxes = laid.map((s) => measureSoup(s));
    let overlap = false;
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++)
        if (boxes[i].min[0] < boxes[j].max[0] && boxes[j].min[0] < boxes[i].max[0] && boxes[i].min[1] < boxes[j].max[1] && boxes[j].min[1] < boxes[i].max[1]) overlap = true;
    expect(`light box ${label}: print layout`, !overlap && boxes.every((b) => Math.abs(b.min[2]) < 1e-4), `${laid.length} parts side by side on z = 0`);
  }
}
process.exit(failed ? 1 : 0);
