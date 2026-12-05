// Print-quote engine (src/client/quote, Kiri:Moto in public/kiri) in a real browser.
//   node scripts/e2e-quote.mjs [--quick]      (--quick skips the generated 50 MB STL)
// Uses the Vite dev server on http://localhost:5186 (started here if it isn't running) and a test
// page written to node_modules/.cache/quote/. Models are served by Playwright routes, so nothing
// touches the API or production. PASS/FAIL lines, exit code 1 on any failure.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PORT = 5186;
const BASE = `http://localhost:${PORT}`;
const CACHE = 'node_modules/.cache/quote';
const QUICK = process.argv.includes('--quick');
const MIN = 60;

let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

// ---------------------------------------------------------------- fixtures

function binaryStl(tris) {
  const b = Buffer.alloc(84 + tris.length * 50);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((p, j) => p.forEach((c, k) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + k * 4))));
  return b;
}

function boxStl(sx, sy, sz) {
  const v = [[0, 0, 0], [sx, 0, 0], [sx, sy, 0], [0, sy, 0], [0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return binaryStl(f.map(t => t.map(i => v[i])));
}

/** Bumpy sphere, radius 40 mm, 2·nlat·nlon triangles (500×1000 → 1 M triangles, 50 MB). */
function sphereStl(nlat, nlon) {
  const R = 40;
  const P = (i, j) => {
    const th = (Math.PI * i) / nlat, ph = (2 * Math.PI * j) / nlon;
    const r = R * (1 + 0.04 * Math.sin(7 * th) * Math.sin(9 * ph));
    return [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), R - r * Math.cos(th)];
  };
  const n = 2 * nlat * nlon;
  const b = Buffer.alloc(84 + n * 50);
  b.writeUInt32LE(n, 80);
  let o = 84;
  const put = (...ps) => { for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) b.writeFloatLE(ps[k][m], o + 12 + k * 12 + m * 4); o += 50; };
  for (let i = 0; i < nlat; i++) for (let j = 0; j < nlon; j++) {
    const a = P(i, j), c = P(i + 1, j + 1);
    put(a, P(i + 1, j), c);
    put(a, c, P(i, j + 1));
  }
  return b;
}

/** Enclosed volume (mm³) and triangle count of a binary STL. */
function stlVolume(buf) {
  const n = buf.readUInt32LE(80);
  let vol = 0;
  for (let i = 0, o = 84; i < n; i++, o += 50) {
    const f = k => buf.readFloatLE(o + 12 + k * 4);
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from({ length: 9 }, (_, k) => f(k));
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return { volume: Math.abs(vol), triangles: n };
}

const fixtures = new Map();
const addFixture = (name, buf) => { fixtures.set(name, buf); return name; };

// ---------------------------------------------------------------- dev server + page

const TEST_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>quote engine test</title></head>
<body><pre id="log">loading…</pre>
<script type="module">
  import { estimatePrint, cancel, warmUp, QuoteCancelled, DEFAULT_OPTIONS } from '/src/client/quote/slicer.ts';
  import { MACHINES, MATERIALS, machineById, materialById, priceQuote } from '/src/client/quote/profiles.ts';
  window.quote = { estimatePrint, cancel, QuoteCancelled, DEFAULT_OPTIONS, MACHINES, MATERIALS, machineById, materialById, priceQuote };
  // main-thread responsiveness probe: longest gap between 10 ms timer ticks
  window.probe = { last: performance.now(), maxGap: 0, reset() { this.last = performance.now(); this.maxGap = 0; } };
  setInterval(() => { const t = performance.now(); window.probe.maxGap = Math.max(window.probe.maxGap, t - window.probe.last); window.probe.last = t; }, 10);
  window.run = async (name, machine, material, opts) => {
    const buf = await (await fetch('/quote-fixtures/' + name)).arrayBuffer();
    const q = window.quote, prog = [];
    window.probe.reset();
    const t = performance.now();
    try {
      const r = await q.estimatePrint(buf, q.machineById(machine), q.materialById(material), opts, p => prog.push(p.pct));
      return { r, prog, gap: window.probe.maxGap, ms: performance.now() - t };
    } catch (e) {
      return { error: String(e && e.message || e), cancelled: e instanceof q.QuoteCancelled, prog, ms: performance.now() - t };
    }
  };
  warmUp(); // loads the engine and its pool while the page settles
  document.getElementById('log').textContent = 'ready';
  window.quoteReady = true;
</script></body></html>
`;

async function serverUp() {
  try { return (await fetch(`${BASE}/node_modules/.cache/quote/test.html`)).ok; } catch { return false; }
}

mkdirSync(CACHE, { recursive: true });
writeFileSync(join(CACHE, 'test.html'), TEST_PAGE);
let vite = null;
if (!(await serverUp())) {
  // node runs vite directly (no shell), so kill() stops the whole server
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
  for (let i = 0; i < 60 && !(await serverUp()); i++) await new Promise(r => setTimeout(r, 500));
}

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const errors = [];
try {
  check(await serverUp(), `dev server on ${BASE}`);
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/\[quote\]/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.route('**/quote-fixtures/*', route => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
    const body = fixtures.get(name);
    return body ? route.fulfill({ body, contentType: 'model/stl' }) : route.fulfill({ status: 404, body: 'missing' });
  });
  await page.goto(`${BASE}/${CACHE}/test.html`);
  await page.waitForFunction(() => window.quoteReady, null, { timeout: 60000 });

  const run = (name, machine = 'bambu-p1s', material = 'pla', opts = {}) =>
    page.evaluate(([n, m, mat, o]) => window.run(n, m, mat, o), [name, machine, material, opts]);
  const fmt = r => `${r.grams} g, ${(r.timeSec / MIN).toFixed(1)} min (print ${(r.detail.printSec / MIN).toFixed(1)} + start ${(r.detail.startupSec / MIN).toFixed(1)}; Kiri ${(r.detail.kiriSec / MIN).toFixed(1)}), ${r.layers} layers, ${(r.filamentMm / 1000).toFixed(2)} m, slice ${(r.detail.timings.totalMs / 1000).toFixed(1)} s`;
  const monotonic = a => a.every((v, i) => i === 0 || v >= a[i - 1]);
  const PLA = 1.24;

  // 1. 20 mm calibration cube on a P1S: 0.2 mm, 15 %, 2 walls
  const cube20 = addFixture('cube20.stl', boxStl(20, 20, 20));
  const c20 = await run(cube20, 'bambu-p1s', 'pla', { layerHeight: 0.2, infill: 15, walls: 2, supports: false });
  if (c20.error) check(false, `cube 20 mm: ${c20.error}`);
  else {
    const r = c20.r;
    console.log(`     cube 20 mm P1S PLA: ${fmt(r)}, by feature ${JSON.stringify(r.detail.gramsByFeature)}`);
    check(r.grams >= 3 && r.grams <= 6, `cube 20 mm weighs 3–6 g (${r.grams} g)`);
    check(r.timeSec >= 15 * MIN && r.timeSec <= 35 * MIN, `cube 20 mm takes 15–35 min (${(r.timeSec / MIN).toFixed(1)} min)`);
    check(Math.abs(r.layers - 100) <= 1, `cube 20 mm has 100 layers (${r.layers})`);
    check(r.sizeMm.every(s => Math.abs(s - 20) < 0.01) && r.fits && r.warnings.length === 0, `cube 20 mm: size ${r.sizeMm.join('×')}, fits, no warnings [${r.warnings}]`);
    check(Math.abs(r.filamentMm - (r.grams / PLA) * 1000 / (Math.PI * 0.875 ** 2)) < 5, `cube 20 mm: filament length matches weight (${r.filamentMm} mm)`);
    check(monotonic(c20.prog) && c20.prog.at(-1) === 100, `cube 20 mm: progress rises to 100 (${c20.prog.length} updates)`);
  }

  // ASCII STL, and a file drawn in cm (2 × 2 × 2) with scale 10, give the same cube
  const ascii = ['solid cube'];
  const bin = boxStl(20, 20, 20);
  for (let i = 0; i < 12; i++) {
    ascii.push(' facet normal 0 0 0', '  outer loop');
    for (let j = 0; j < 3; j++) ascii.push(`   vertex ${[0, 1, 2].map(k => bin.readFloatLE(84 + i * 50 + 12 + j * 12 + k * 4)).join(' ')}`);
    ascii.push('  endloop', ' endfacet');
  }
  ascii.push('endsolid cube');
  const ca = await run(addFixture('cube20-ascii.stl', Buffer.from(ascii.join('\n'))));
  const cm = await run(addFixture('cube2cm.stl', boxStl(2, 2, 2)), 'bambu-p1s', 'pla', { scale: 10 });
  const tiny = await run('cube2cm.stl');
  check(!ca.error && !cm.error && ca.r.grams === c20.r?.grams && cm.r.grams === c20.r?.grams,
    `ASCII STL and a cm file with scale 10 give the same cube (${ca.r?.grams} g, ${cm.r?.grams} g)`);
  check(!tiny.error && tiny.r.warnings.includes('tiny_check_units'), `2 mm cube without scale warns about units [${tiny.r?.warnings}]`);

  // 2. size scaling: 40 mm cube
  const c40 = await run(addFixture('cube40.stl', boxStl(40, 40, 40)));
  if (c40.error || c20.error) check(false, `cube 40 mm: ${c40.error || 'no 20 mm reference'}`);
  else {
    const a = c20.r, b = c40.r;
    console.log(`     cube 40 mm P1S PLA: ${fmt(b)}`);
    check(b.detail.printSec > a.detail.printSec * 2 && b.timeSec > a.timeSec, `time grows with size: print ${(a.detail.printSec / MIN).toFixed(1)} → ${(b.detail.printSec / MIN).toFixed(1)} min`);
    check(b.grams > a.grams * 4 && b.grams < a.grams * 8, `weight grows with size: ${a.grams} → ${b.grams} g`);
    check(Math.abs(b.layers - 200) <= 1, `cube 40 mm has 200 layers (${b.layers})`);
  }

  // 3. options move the result the right way
  // a solid cube lays its own volume (8 cm³ × 1.24 g/cm³ × 0.98 flow = 9.72 g); hollow is lighter
  const solid = await run(cube20, 'bambu-p1s', 'pla', { infill: 100 });
  const hollow = await run(cube20, 'bambu-p1s', 'pla', { infill: 0 });
  check(!solid.error && Math.abs(solid.r.grams - 9.72) / 9.72 < 0.06, `100 % infill cube weighs its volume: ${solid.r?.grams} g vs 9.72 g`);
  check(!hollow.error && hollow.r.grams < (c20.r?.grams ?? 0) && !hollow.r.detail.gramsByFeature['sparse infill'], `0 % infill cube: ${hollow.r?.grams} g, no sparse infill`);
  const dense = await run(cube20, 'bambu-p1s', 'pla', { infill: 40, walls: 3 });
  const fine = await run(cube20, 'bambu-p1s', 'pla', { layerHeight: 0.12 });
  if (dense.error || fine.error || c20.error) check(false, `options: ${dense.error || fine.error}`);
  else {
    check(dense.r.grams > c20.r.grams * 1.3, `40 % infill + 3 walls is heavier (${dense.r.grams} g vs ${c20.r.grams} g)`);
    check(fine.r.layers >= 165 && fine.r.layers <= 170 && fine.r.detail.printSec > c20.r.detail.printSec * 1.3, `0.12 mm layers: ${fine.r.layers} layers, print ${(fine.r.detail.printSec / MIN).toFixed(1)} min`);
  }

  // 4. every machine and material profile
  const machines = await page.evaluate(() => window.quote.MACHINES.map(m => m.id));
  const perMachine = {};
  for (const m of machines) {
    const res = await run(cube20, m);
    if (res.error) { check(false, `${m}: ${res.error}`); continue; }
    perMachine[m] = res.r;
  }
  check(Object.keys(perMachine).length === machines.length, `all ${machines.length} machine profiles: ${Object.entries(perMachine).map(([m, r]) => `${m} ${(r.detail.printSec / MIN).toFixed(1)}+${(r.detail.startupSec / MIN).toFixed(0)} min`).join(', ')}`);
  if (perMachine['creality-ender3-v3-se'] && perMachine['bambu-p1s']) {
    check(perMachine['creality-ender3-v3-se'].detail.printSec > perMachine['bambu-p1s'].detail.printSec, 'Ender-3 V3 SE prints the cube slower than a P1S');
  }
  const materials = await page.evaluate(() => window.quote.MATERIALS.map(m => m.id));
  const perMat = {};
  for (const m of materials) {
    const res = await run(addFixture('cube30.stl', boxStl(30, 30, 30)), 'bambu-p1s', m);
    if (res.error) { check(false, `${m}: ${res.error}`); continue; }
    perMat[m] = res.r;
  }
  check(Object.keys(perMat).length === materials.length, `all ${materials.length} materials (30 mm cube): ${Object.entries(perMat).map(([m, r]) => `${m} ${r.grams} g ${(r.detail.printSec / MIN).toFixed(1)} min`).join(', ')}`);
  if (perMat.pla && perMat.abs && perMat.tpu) {
    check(perMat.abs.grams < perMat.pla.grams, 'ABS (1.04 g/cm³) weighs less than PLA');
    check(perMat.tpu.detail.printSec > perMat.pla.detail.printSec * 1.5, 'TPU (3.6 mm³/s flow cap) prints much slower than PLA');
  }

  // 5. build volume checks
  const big = await run(addFixture('plate300.stl', boxStl(300, 20, 2)), 'bambu-a1-mini');
  check(!big.error && big.r.fits === false && big.r.warnings.includes('too_big'), `300 mm plate on an A1 mini: fits=${big.r?.fits} [${big.r?.warnings}] (estimate still given: ${big.r?.grams} g)`);
  const turn = await run(addFixture('plate200x240.stl', boxStl(200, 240, 2)), 'prusa-mk4s');
  check(!turn.error && turn.r.fits === true && turn.r.warnings.includes('rotate_90'), `200×240 plate on a MK4S (250×210): fits after turning [${turn.r?.warnings}]`);

  // 6. real models
  const real = [];
  const examples = 'examples-src/converted';
  for (const f of ['figurine-clay-elephant.stl', 'large-safari-truck.stl']) {
    if (existsSync(join(examples, f))) real.push({ name: f, file: join(examples, f), scale: 30 }); // files are ~2–3 units wide
  }
  const dragon = 'data/image3d-test/text-dragon-colour/figure.stl';
  if (existsSync(dragon)) real.push({ name: 'dragon-figure.stl', file: dragon, scale: 1 });
  if (!real.length) console.log('SKIP no example STL found (examples-src/converted, data/image3d-test)');
  for (const m of real) {
    const buf = readFileSync(m.file);
    const { volume, triangles } = stlVolume(buf);
    const solidG = (volume * m.scale ** 3 / 1000) * PLA;
    addFixture(m.name, buf);
    const res = await run(m.name, 'bambu-p1s', 'pla', { scale: m.scale });
    if (res.error) { check(false, `${m.name}: ${res.error}`); continue; }
    const r = res.r;
    console.log(`     ${m.name} ×${m.scale} (${triangles} triangles, ${(buf.length / 1e6).toFixed(1)} MB, ${r.sizeMm.join('×')} mm): ${fmt(r)} [${r.warnings}]`);
    check(r.grams > solidG * 0.1 && r.grams < solidG * 1.05, `${m.name}: ${r.grams} g is between 10 % and 105 % of the solid weight (${solidG.toFixed(1)} g)`);
    check(Math.abs(r.layers - Math.round(r.sizeMm[2] / 0.2)) <= 2 && r.timeSec > r.detail.startupSec, `${m.name}: ${r.layers} layers for ${r.sizeMm[2]} mm`);
    check(res.gap < 250, `${m.name}: page stays responsive (longest main-thread stall ${res.gap.toFixed(0)} ms)`);
    if (m.name === 'dragon-figure.stl') {
      const sup = await run(m.name, 'bambu-p1s', 'pla', { supports: true });
      if (sup.error) check(false, `dragon with supports: ${sup.error}`);
      else {
        console.log(`     dragon with supports: ${fmt(sup.r)}, support ${sup.r.detail.gramsByFeature.support ?? 0} g`);
        check((sup.r.detail.gramsByFeature.support ?? 0) > 1 && sup.r.grams > r.grams && !sup.r.warnings.includes('needs_supports'), `dragon: supports add material (${r.grams} → ${sup.r.grams} g)`);
        check(r.warnings.includes('needs_supports'), 'dragon without supports gets the needs_supports warning');
      }
    }
  }

  // 7. cancel: a running job rejects with QuoteCancelled, the next one still works
  const cancelName = real.find(m => m.name === 'dragon-figure.stl')?.name ?? addFixture('sphere-small.stl', sphereStl(200, 400));
  const pending = run(cancelName);
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.quote.cancel());
  const cancelled = await pending;
  check(!!cancelled.error && cancelled.cancelled, `cancel() stops a running estimate (${cancelled.error}, after ${(cancelled.ms / 1000).toFixed(1)} s)`);
  const after = await run(cube20);
  check(!after.error && Math.abs(after.r.grams - (c20.r?.grams ?? -1)) < 0.01, `next estimate after cancel works (${after.r?.grams} g)`);

  // 8. 50 MB STL (1 M triangles)
  if (!QUICK) {
    const sphere = addFixture('sphere-1m.stl', sphereStl(500, 1000));
    const res = await run(sphere);
    if (res.error) check(false, `50 MB STL: ${res.error}`);
    else {
      const { volume } = stlVolume(fixtures.get(sphere));
      console.log(`     sphere 1 M triangles, 50 MB: ${fmt(res.r)}`);
      check(res.r.layers >= 405 && res.r.layers <= 412 && res.r.grams < (volume / 1000) * PLA, `50 MB STL sliced in ${(res.ms / 1000).toFixed(1)} s, ${res.r.layers} layers`);
      check(res.gap < 250, `50 MB STL: page stays responsive (longest main-thread stall ${res.gap.toFixed(0)} ms, ${res.prog.length} progress updates)`);
    }
  }

  // 9. price helper
  const price = await page.evaluate(() => window.quote.priceQuote({ grams: 100, timeSec: 7200 }, { pricePerKg: 25, hourlyRate: 3, setupFee: 2, minPrice: 5, marginPct: 20 }));
  check(price.material === 2.5 && price.machine === 6 && price.setup === 2 && price.subtotal === 10.5 && price.margin === 2.1 && price.total === 12.6 && price.minimumTopUp === 0,
    `priceQuote 100 g / 2 h: ${JSON.stringify(price)}`);
  const floor = await page.evaluate(() => window.quote.priceQuote({ grams: 3, timeSec: 900 }, { pricePerKg: 25, hourlyRate: 3, setupFee: 1, minPrice: 5, marginPct: 20 }));
  check(floor.total === 5 && floor.minimumTopUp > 0, `priceQuote applies the minimum price (${floor.total} €, top-up ${floor.minimumTopUp} €)`);

  // 10. bad input is an error, not a crash
  const bad = await run(addFixture('empty.stl', Buffer.alloc(84)));
  check(!!bad.error && !bad.cancelled, `empty STL is rejected (${bad.error})`);
  const ok2 = await run(cube20);
  check(!ok2.error, 'engine still works after a rejected file');

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
} catch (err) {
  check(false, `unexpected: ${err?.stack || err}${errors.length ? `
   page errors: ${errors.slice(0, 5).join(" | ")}` : ""}`);
} finally {
  await browser.close();
  vite?.kill();
}
console.log(failed ? 'FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
