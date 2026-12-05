// Engine smoke tests: node dist-server/test-engine.mjs
import Module from 'manifold-3d';
import * as THREE from 'three';
import { runSplit, extractMesh } from '../src/shared/engine';
import { autoGrid, effectiveBed, evenCuts } from '../src/shared/plan';
import { tiltFrame, transformSoup, weld } from '../src/shared/geometry';
import { parseSTL, soupToSTL, meshToSTL } from '../src/shared/stl';
import { buildPackage } from '../src/shared/package';
import { dovetailCheck } from './dovetail-check';
import { validateParams } from '../server/validate';
import type { MeshData, SplitParams, SplitResult, Vec3 } from '../src/shared/types';
import { mkdirSync, writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const wasm = await Module();
wasm.setup();

function soupFromGeometry(g: THREE.BufferGeometry): Float32Array {
  const ng = g.index ? g.toNonIndexed() : g;
  return new Float32Array(ng.getAttribute('position').array as Float32Array);
}

function soupFromManifold(m: any): Float32Array {
  const mesh = extractMesh(m);
  const out = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) out.set(mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3), i * 3);
  return out;
}

function plan(soup: Float32Array, scale: number, bed: Vec3, connector: SplitParams['connector'], orient = true): SplitParams {
  const { size } = transformSoup(soup, [0, 0, 0], scale);
  const eff = effectiveBed(bed, 5, connector);
  const n = autoGrid(size, eff, orient);
  return {
    rotation: [0, 0, 0], scale, bed, margin: 5, orient, connector, labels: true,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
  };
}

function check(name: string, soup: Float32Array, params: SplitParams, expect: { minParts?: number } = {}) {
  const t = performance.now();
  const res = runSplit(wasm, soup, params, { forExport: true });
  const ms = Math.round(performance.now() - t);
  const allFit = res.parts.every((p) => p.fits);
  const sumVol = res.parts.reduce((s, p) => s + p.volume, 0);
  // Re-import every part as a solid to prove the output is watertight.
  let solid = 0;
  for (const p of res.parts) {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: p.printMesh!.positions, triVerts: p.printMesh!.indices }));
    if (m.status() === 'NoError' && m.volume() > 0) solid++;
    m.delete();
  }
  const ok = solid === res.parts.length && allFit && res.parts.length >= (expect.minParts ?? 1);
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}: size=${res.modelSize.map((v) => v.toFixed(0)).join('x')} grid=${res.grid.join('x')} parts=${res.parts.length} ` +
      `connectors=${res.connectors.length} pins=${res.pins.map((p) => `${p.count}x d${p.diameter} L${p.length}`).join(',')} ` +
      `vol=${(res.volume / 1000).toFixed(0)}cm3 sumParts=${(sumVol / 1000).toFixed(0)}cm3 solid=${solid}/${res.parts.length} fit=${allFit} ` +
      `down=${res.parts.map((p) => p.downFace ?? '-').join('')} warnings=${JSON.stringify(res.warnings)} ${ms}ms ${JSON.stringify(res.timings)}`,
  );
  return res;
}

const pins = { type: 'pins' as const, diameter: 6, depth: 10, clearance: 0.15 };
const pegs = { type: 'pegs' as const, diameter: 8, depth: 8, clearance: 0.2 };
const none = { type: 'none' as const, diameter: 6, depth: 10, clearance: 0.15 };

// 1. Plain box.
const box = soupFromGeometry(new THREE.BoxGeometry(300, 200, 150));
check('box pins', box, plan(box, 1, [256, 256, 256], pins), { minParts: 2 });

// 2. Torus knot, scaled up to ~600 mm.
const knot = soupFromGeometry(new THREE.TorusKnotGeometry(10, 3, 256, 32));
const knotRes = check('knot pins x12', knot, plan(knot, 12, [256, 256, 256], pins), { minParts: 4 });
check('knot pegs x12', knot, plan(knot, 12, [256, 256, 256], pegs), { minParts: 4 });
check('knot none x12 no-orient', knot, plan(knot, 12, [220, 220, 250], none, false), { minParts: 4 });

// 3. Hollow vase (thin walls), via Manifold.
const outer = wasm.Manifold.cylinder(400, 120, 150, 96);
const inner = wasm.Manifold.cylinder(400, 112, 142, 96).translate([0, 0, 6]);
const vase = soupFromManifold(outer.subtract(inner));
check('vase pins', vase, plan(vase, 1, [256, 256, 256], pins), { minParts: 4 });

// 4. Broken sphere: a few triangles removed -> auto repair.
const sphere = soupFromGeometry(new THREE.SphereGeometry(100, 64, 32));
const broken = new Float32Array([...sphere.subarray(0, 9 * 500), ...sphere.subarray(9 * 503)]);
check('broken sphere', broken, plan(broken, 2, [256, 256, 256], pins), { minParts: 4 });

// 4b. Free rotation (yaw): a 600 mm bar lying at 45°.
const bar = soupFromGeometry(new THREE.BoxGeometry(600, 60, 60).rotateZ(Math.PI / 4));
const flat = plan(bar, 1, [256, 256, 256], pins);
const turned = { ...plan(bar, 1, [256, 256, 256], pins), yaw: -45 };
{
  const { size } = transformSoup(bar, [0, 0, 0], 1, -45);
  const n = autoGrid(size, effectiveBed([256, 256, 256], 5, pins), true);
  turned.cuts = [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])];
}
const rFlat = check('diagonal bar, no yaw', bar, flat, { minParts: 2 });
const rTurned = check('diagonal bar, yaw -45°', bar, turned, { minParts: 2 });
console.log(rTurned.parts.length < rFlat.parts.length ? `PASS yaw reduces parts ${rFlat.parts.length} → ${rTurned.parts.length}` : `FAIL yaw did not reduce parts (${rFlat.parts.length} → ${rTurned.parts.length})`);

// 5. STL round trip + packaging.
const stl = soupToSTL(knot);
const back = parseSTL(stl);
console.log(back.length === knot.length ? 'PASS stl roundtrip' : 'FAIL stl roundtrip');
const pkg = buildPackage(knotRes, plan(knot, 12, [256, 256, 256], pins), 'knot');
mkdirSync('dist-server/test-out', { recursive: true });
writeFileSync('dist-server/test-out/knot.zip', pkg.zip);
writeFileSync('dist-server/test-out/knot.3mf', pkg.threeMF);
writeFileSync('dist-server/test-out/knot_P01.stl', meshToSTL(knotRes.parts[0].printMesh!));
console.log(`PASS package zip=${(pkg.zip.length / 1e6).toFixed(1)}MB 3mf=${(pkg.threeMF.length / 1e6).toFixed(1)}MB files=${pkg.files.length}`);

// 6. Magnet pockets: same pocket on both sides, no pins to print, a fit coupon.
const magnets = { type: 'magnets' as const, diameter: 6, depth: 3, clearance: 0.15 };
const magRes = check('knot magnets x12', knot, plan(knot, 12, [256, 256, 256], magnets), { minParts: 4 });
const pocketsOk = magRes.connectors.length > 0 && magRes.connectors.every((c) => Math.abs(c.depthNeg - 3.2) < 1e-6 && Math.abs(c.depthPos - 3.2) < 1e-6);
console.log(
  pocketsOk && magRes.pins.length === 0 && !!magRes.coupon
    ? `PASS magnets: ${magRes.connectors.length} joints (${2 * magRes.connectors.length} magnets), pockets 3.2 mm, no pins, coupon`
    : `FAIL magnets: joints=${magRes.connectors.length} pins=${magRes.pins.length} coupon=${!!magRes.coupon}`,
);

// 7. Ready-to-print plates: every object inside the bed, no two objects overlapping.
function checkPlates(name: string, p: ReturnType<typeof buildPackage>, bed: Vec3) {
  const zip = unzipSync(p.zip);
  const plateFiles = Object.keys(zip).filter((f) => /\/plates\/.*\.3mf$/.test(f)).sort();
  const problems: string[] = [];
  let objects = 0;
  for (const f of plateFiles) {
    const model = strFromU8(unzipSync(zip[f])['3D/3dmodel.model']);
    const boxes = new Map<string, number[]>();
    for (const m of model.matchAll(/<object id="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const v of m[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)"/g)) {
        const x = Number(v[1]), y = Number(v[2]);
        b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
      }
      boxes.set(m[1], b);
    }
    const placed: number[][] = [];
    for (const it of model.matchAll(/<item objectid="(\d+)" transform="([^"]+)"/g)) {
      const t = it[2].split(' ').map(Number);
      const b = boxes.get(it[1])!;
      const xs: number[] = [], ys: number[] = [];
      for (const [x, y] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) {
        xs.push(x * t[0] + y * t[3] + t[9]);
        ys.push(x * t[1] + y * t[4] + t[10]);
      }
      placed.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
    objects += placed.length;
    placed.forEach((a, i) => {
      if (a[0] < -0.01 || a[1] < -0.01 || a[2] > bed[0] + 0.01 || a[3] > bed[1] + 0.01) problems.push(`${f} object ${i + 1} outside the bed`);
      for (let j = i + 1; j < placed.length; j++) {
        const c = placed[j];
        if (Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > 0.01 && Math.min(a[3], c[3]) - Math.max(a[1], c[1]) > 0.01) problems.push(`${f} objects ${i + 1} and ${j + 1} overlap`);
      }
    });
  }
  const readme = strFromU8(zip[Object.keys(zip).find((f) => f.endsWith('README.txt'))!]);
  const ok = plateFiles.length === p.plates && plateFiles.length > 0 && !problems.length && readme.includes('ASSEMBLY ORDER');
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${plateFiles.length} plates, ${objects} objects${problems.length ? ' — ' + problems.slice(0, 5).join('; ') : ''}`);
}
checkPlates('plates knot pins (P1S)', pkg, [256, 256, 256]);
const miniParams = plan(knot, 12, [180, 180, 180], pins);
checkPlates('plates knot pins (A1 mini)', buildPackage(runSplit(wasm, knot, miniParams, { forExport: true }), miniParams, 'knot'), [180, 180, 180]);
checkPlates('plates knot magnets', buildPackage(magRes, plan(knot, 12, [256, 256, 256], magnets), 'knot'), [256, 256, 256]);

// ---------------------------------------------------------------- tilted cuts, dovetails, shaped pins
const ok = (cond: boolean, msg: string) => console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
const toManifold = (m: MeshData) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
const closed = (m: MeshData) => {
  const x = toManifold(m);
  const good = x.status() === 'NoError' && x.volume() > 0;
  x.delete();
  return good;
};
function planWith(soup: Float32Array, scale: number, bed: Vec3, connector: SplitParams['connector'], extra: Partial<SplitParams> = {}): SplitParams {
  const { size } = transformSoup(soup, [0, 0, 0], scale, extra.yaw ?? 0, extra.tilt);
  const n = autoGrid(size, effectiveBed(bed, 5, connector), extra.orient ?? true);
  return {
    rotation: [0, 0, 0], scale, bed, margin: 5, orient: true, connector, labels: true,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])], ...extra,
  };
}
/** Area of a regular n-gon of circumradius r (what Manifold builds for a circle). */
const ngon = (r: number, n = 32) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n);
/** Cross-section area of a hole: round, hexagon (across flats d + 2c) or D (flat at 0.6 r + c). */
function holeArea(shape: string | undefined, d: number, c: number) {
  const R = d / 2 + c;
  if (shape === 'hex') return 2 * Math.sqrt(3) * R * R;
  if (shape === 'd') {
    const f = 0.3 * d + c;
    return ngon(R) - (R * R * Math.acos(f / R) - f * Math.sqrt(R * R - f * f));
  }
  return ngon(R);
}

// 8. Tilted cut planes: a bar lying at 30° in the XZ plane splits into fewer parts once the planes follow it.
const slanted = soupFromGeometry(new THREE.BoxGeometry(600, 60, 60).rotateY(Math.PI / 6));
const straightRes = check('slanted bar, planes untilted', slanted, planWith(slanted, 1, [256, 256, 256], pins), { minParts: 2 });
const tiltParams = planWith(slanted, 1, [256, 256, 256], pins, { tilt: [0, 30], labels: false });
const tiltRes = check('slanted bar, planes tilted 30° around Y', slanted, tiltParams, { minParts: 2 });
ok(tiltRes.parts.length < straightRes.parts.length, `tilted planes reduce parts ${straightRes.parts.length} → ${tiltRes.parts.length}`);
ok(
  tiltRes.parts.every((p) => Math.min(...p.printSize) > 59 && Math.min(...p.printSize) < 61),
  `tilted parts are cut square to the bar (thinnest side ${tiltRes.parts.map((p) => Math.min(...p.printSize).toFixed(1)).join(', ')} mm)`,
);
{
  // The parts come back exactly onto the model with the preview's frame matrix.
  const frame = tiltFrame(slanted, [0, 0, 0], 1, 0, [0, 30])!;
  const shown = transformSoup(slanted, [0, 0, 0], 1);
  const m = frame.matrix;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of tiltRes.parts)
    for (let k = 0; k < p.mesh.positions.length; k += 3) {
      const [x, y, z] = [p.mesh.positions[k], p.mesh.positions[k + 1], p.mesh.positions[k + 2]];
      for (let r = 0; r < 3; r++) {
        const v = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
        min[r] = Math.min(min[r], v);
        max[r] = Math.max(max[r], v);
      }
    }
  const err = Math.max(...[0, 1, 2].map((r) => Math.max(Math.abs(min[r]), Math.abs(max[r] - shown.size[r]))));
  ok(err < 0.05, `preview frame puts the tilted parts back on the model (off by ${err.toFixed(3)} mm)`);
  const sizeOk = [0, 1, 2].every((r) => Math.abs(frame.size[r] - tiltRes.modelSize[r]) < 0.01);
  ok(sizeOk, `preview frame size = engine size in the tilted frame (${frame.size.map((v) => v.toFixed(1)).join(' x ')})`);
  // Volume: model minus the dowel holes.
  const holes = tiltRes.connectors.reduce((s, c) => s + holeArea(undefined, c.diameter, pins.clearance) * (c.depthNeg + c.depthPos), 0);
  const sum = tiltRes.parts.reduce((s, p) => s + p.volume, 0);
  const off = Math.abs(tiltRes.volume - holes - sum);
  ok(off < 0.02 * holes + 1e-4 * tiltRes.volume, `tilted split volume: model ${(tiltRes.volume / 1000).toFixed(1)} − holes ${(holes / 1000).toFixed(2)} = parts ${(sum / 1000).toFixed(1)} cm³ (off ${off.toFixed(0)} mm³)`);
}
check('knot pins, planes tilted 15°/−25°', knot, planWith(knot, 12, [256, 256, 256], pins, { tilt: [15, -25] }), { minParts: 4 });

// 9. Hexagonal and D-shaped pins and pegs: closed parts, holes the right size, pins lying on a flat.
for (const shape of ['hex', 'd'] as const) {
  const shapedPins = { ...pins, shape };
  const p = planWith(knot, 12, [256, 256, 256], shapedPins, { labels: false });
  const r = check(`knot ${shape} pins`, knot, p, { minParts: 4 });
  const holes = r.connectors.reduce((s, c) => s + holeArea(shape, c.diameter, pins.clearance) * (c.depthNeg + c.depthPos), 0);
  const sum = r.parts.reduce((s, q) => s + q.volume, 0);
  const off = Math.abs(r.volume - holes - sum);
  ok(r.connectors.every((c) => c.shape === shape) && off < 0.02 * holes + 1e-4 * r.volume, `${shape} holes: model − ${r.connectors.length} holes = parts (off ${off.toFixed(0)} of ${holes.toFixed(0)} mm³)`);
  const pin = toManifold(r.pins[0].mesh!);
  const bb = pin.boundingBox();
  const flat = pin.slice(0.05);
  const across = shape === 'hex' ? 6 : 0.8 * 6;
  ok(
    pin.status() === 'NoError' && r.pins[0].shape === shape && Math.abs(bb.max[2] - across) < 0.01 && flat.area() > 0.5 * r.pins[0].length * (shape === 'hex' ? 6 / Math.sqrt(3) : 4),
    `${shape} pin lies on a flat: height ${bb.max[2].toFixed(2)} mm, ${flat.area().toFixed(0)} mm² on the bed`,
  );
  flat.delete();
  pin.delete();
  ok(!!r.coupon && closed(r.coupon), `${shape} fit coupon is a closed solid`);
  const pg = check(`knot ${shape} pegs`, knot, planWith(knot, 12, [256, 256, 256], { ...pegs, shape }), { minParts: 4 });
  ok(pg.connectors.length > 0 && pg.connectors.every((c) => c.shape === shape), `${shape} pegs: ${pg.connectors.length} placed`);
}

// 10. Dovetails: closed parts that fit, the tongue sits in its groove with the clearance all round and slides in from an edge.
const dove = { type: 'dovetail' as const, diameter: 6, depth: 10, clearance: 0.15 };
function dovetailFit(name: string, r: SplitResult, clearance: number) {
  const res = dovetailCheck(wasm, r, clearance);
  ok(res.ok, `${name}: ${res.text}`);
}
const boxDove = check('box dovetail', box, planWith(box, 1, [256, 256, 256], dove), { minParts: 2 });
dovetailFit('box dovetail', boxDove, dove.clearance);
ok(boxDove.parts.every((p) => p.labeled), 'box dovetail: part numbers engraved beside the tongue');
const knotDove = check('knot dovetail x12', knot, planWith(knot, 12, [256, 256, 256], dove), { minParts: 4 });
dovetailFit('knot dovetail', knotDove, dove.clearance);
ok(!!knotDove.coupon && closed(knotDove.coupon), 'dovetail fit coupon (3 grooves + tongue) is a closed solid');
const tiltDove = check('box dovetail, planes tilted 20°/−10°', box, planWith(box, 1, [256, 256, 256], { ...dove, clearance: 0.25 }, { tilt: [20, -10] }), { minParts: 2 });
dovetailFit('tilted box dovetail', tiltDove, 0.25);
const vaseDove = check('vase dovetail (6 mm walls)', vase, planWith(vase, 1, [256, 256, 256], dove), { minParts: 4 });
ok(vaseDove.warnings.some((w) => w.code === 'dovetail_skipped'), `thin walls skip the dovetail with a warning (${JSON.stringify(vaseDove.warnings.find((w) => w.code === 'dovetail_skipped'))})`);
{
  const { Manifold } = wasm;
  const ball = (r: number, z: number) => Manifold.sphere(r, 96).translate([0, 0, z]);
  const neck = (r: number, z0: number, z1: number) => Manifold.cylinder(z1 - z0, r, r, 48).translate([0, 0, z0]);
  const snow = soupFromManifold(Manifold.union([ball(115, 115), neck(25, 200, 290), ball(90, 350), neck(18, 420, 480), ball(60, 520)]));
  const nat = check('snowman natural dovetail', snow, planWith(snow, 1, [256, 256, 256], dove, { mode: 'natural' }), { minParts: 3 });
  ok(nat.joins?.length === 2 && nat.joins.every((j) => j.connectors === 1), `natural split: one dovetail per neck (${JSON.stringify(nat.joins)})`);
  dovetailFit('natural dovetail', nat, dove.clearance);
  const natHex = check('snowman natural hex pegs', snow, planWith(snow, 1, [256, 256, 256], { ...pegs, shape: 'hex' }, { mode: 'natural' }), { minParts: 3 });
  ok(natHex.connectors.length > 0 && natHex.connectors.every((c) => c.shape === 'hex'), 'natural split takes hexagonal pegs');
}

// 11. Export package of a dovetail split and a hexagonal-pin split: every STL in the ZIP is a closed solid.
function checkZip(name: string, r: SplitResult, p: SplitParams, expect: RegExp[]) {
  const pk = buildPackage(r, p, name);
  const zip = unzipSync(pk.zip);
  const stls = Object.keys(zip).filter((f) => f.endsWith('.stl'));
  const bad = stls.filter((f) => {
    const welded = weld(parseSTL(zip[f]));
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: welded.verts, triVerts: welded.tris });
    mesh.merge();
    const solid = new wasm.Manifold(mesh);
    const fine = solid.status() === 'NoError' && solid.volume() > 0;
    solid.delete();
    return !fine;
  });
  const readme = strFromU8(zip[Object.keys(zip).find((f) => f.endsWith('README.txt'))!]);
  const missing = expect.filter((re) => !re.test(readme) && !Object.keys(zip).some((f) => re.test(f)));
  ok(!bad.length && !missing.length && stls.length > r.parts.length, `${name} ZIP: ${stls.length} STL files, all closed${bad.length ? ' — open: ' + bad.join(', ') : ''}${missing.length ? ' — missing ' + missing.join(', ') : ''}`);
  writeFileSync(`dist-server/test-out/${name}.zip`, pk.zip);
}
const doveP = planWith(knot, 12, [256, 256, 256], dove);
checkZip('knot-dovetail', runSplit(wasm, knot, doveP, { forExport: true }), doveP, [/dovetails \/ queues d'aronde/, /fit_test_1-2-3\.stl$/]);
const hexP = planWith(knot, 12, [256, 256, 256], { ...pins, shape: 'hex' }, { tilt: [10, 0] });
checkZip('knot-hex-tilted', runSplit(wasm, knot, hexP, { forExport: true }), hexP, [/hexagonal pin 6 mm across flats/, /Cut planes tilted/, /pins_hex6mm/]);

// 12. The API accepts the new options and nothing else.
{
  const base = { rotation: [0, 0, 0], scale: 1, bed: [256, 256, 256], margin: 5, cuts: [[100], [], []], connector: { ...pins }, orient: true };
  const accepts = (p: object) => {
    try {
      return validateParams(p);
    } catch {
      return null;
    }
  };
  const tilted = accepts({ ...base, tilt: [15, -10] });
  const hex = accepts({ ...base, connector: { ...pins, shape: 'hex' } });
  const plain = accepts({ ...base, tilt: [0, 0], connector: { ...pins, shape: 'round' } });
  ok(
    tilted?.tilt?.join() === '15,-10' && hex?.connector.shape === 'hex' && accepts({ ...base, connector: { ...dove } })?.connector.type === 'dovetail' &&
      !!plain && !('tilt' in plain) && !('shape' in plain.connector),
    'validateParams keeps tilt, shape and dovetail; an untilted, round request stays as before',
  );
  ok(
    [{ tilt: [120, 0] }, { tilt: [5] }, { tilt: ['x', 0] }, { connector: { ...pins, shape: 'star' } }, { connector: { ...pins, type: 'glue' } }].every((x) => accepts({ ...base, ...x }) === null),
    'validateParams refuses a tilt beyond ±90°, a malformed tilt, an unknown shape or connector',
  );
}
