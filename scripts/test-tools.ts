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
process.exit(failed ? 1 : 0);
