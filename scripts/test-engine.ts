// Engine smoke tests: node dist-server/test-engine.mjs
import Module from 'manifold-3d';
import * as THREE from 'three';
import { runSplit, extractMesh } from '../src/shared/engine';
import { autoGrid, effectiveBed, evenCuts } from '../src/shared/plan';
import { transformSoup } from '../src/shared/geometry';
import { parseSTL, soupToSTL, meshToSTL } from '../src/shared/stl';
import { buildPackage } from '../src/shared/package';
import type { SplitParams, Vec3 } from '../src/shared/types';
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
