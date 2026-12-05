// Browser check of logo → 3D: VTracer in its worker, quantisation, stacking, then relief / cookie cutter / stamp.
// Writes a test page to node_modules/.cache/logo3d/, serves it with Vite on port 5182 (started here if nothing listens),
// and reports layers, polygon counts, timings and closedness. usage: node scripts/e2e-vectorize.mjs  (exit 1 on failure)
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 5182;
const BASE = `http://localhost:${PORT}`;
const DIR = 'node_modules/.cache/logo3d';
let failed = 0;
const check = (ok, name, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`);
};

// ---------------------------------------------------------------------------------------------------------------
// Test page

mkdirSync(DIR, { recursive: true });
const HARNESS = `import { preloadVectorizer, vectorize, vectorizeImage } from '/src/client/tools/vectorize.ts';
import { manifold } from '/src/client/tools/manifold.ts';
import { buildCookieCutter, buildRelief, buildStamp } from '/src/shared/logo3d.ts';
import { meshHealth, soupToMesh } from '/src/shared/writers.ts';

/** A typical flat logo, drawn with anti-aliasing: heart, star with a hole, ring and bold text, on white. */
function drawnLogo(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const s = size / 1000;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#e6283c';
  g.beginPath();
  g.moveTo(300 * s, 420 * s);
  g.bezierCurveTo(300 * s, 390 * s, 250 * s, 300 * s, 150 * s, 300 * s);
  g.bezierCurveTo(30 * s, 300 * s, 30 * s, 450 * s, 30 * s, 450 * s);
  g.bezierCurveTo(30 * s, 520 * s, 110 * s, 610 * s, 300 * s, 700 * s);
  g.bezierCurveTo(490 * s, 610 * s, 570 * s, 520 * s, 570 * s, 450 * s);
  g.bezierCurveTo(570 * s, 450 * s, 570 * s, 300 * s, 450 * s, 300 * s);
  g.bezierCurveTo(350 * s, 300 * s, 300 * s, 390 * s, 300 * s, 420 * s);
  g.fill();
  g.fillStyle = '#fac814';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, r = (i % 2 ? 90 : 210) * s;
    g.lineTo(760 * s + r * Math.cos(a), 470 * s + r * Math.sin(a));
  }
  g.closePath();
  g.arc(760 * s, 480 * s, 45 * s, 0, Math.PI * 2, true);
  g.fill('evenodd');
  g.strokeStyle = '#143ca0';
  g.lineWidth = 40 * s;
  g.beginPath();
  g.arc(500 * s, 150 * s, 90 * s, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#141414';
  g.font = \`bold \${170 * s}px Arial, Helvetica, sans-serif\`;
  g.textAlign = 'center';
  g.fillText('LOGO 3D', 500 * s, 900 * s);
  return c;
}

async function image(src) {
  if (src === 'drawn') return drawnLogo(1000);
  const img = new Image();
  img.src = src;
  await img.decode();
  if (!src.endsWith('.svg')) return img;
  const c = document.createElement('canvas');
  c.width = c.height = 1000;
  c.getContext('2d').drawImage(img, 0, 0, 1000, 1000);
  return c;
}

function closed(wasm, soup) {
  const h = meshHealth(soup);
  const m = soupToMesh(soup);
  const man = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
  const status = man.status();
  const parts = man.decompose();
  const out = { ok: h.watertight && status === 'NoError' && man.volume() > 0, status, open: h.openEdges, nonManifold: h.nonManifoldEdges, tris: soup.length / 9, parts: parts.length };
  parts.forEach((p) => p.delete());
  man.delete();
  return out;
}

window.runCase = async (src, opts) => {
  const img = await image(src);
  const r = await vectorizeImage(img, opts);
  const wasm = await manifold();
  const ms = { ...r.ms };
  let t = performance.now();
  const relief = buildRelief(wasm, r.layers, { widthMm: 100, baseMm: 2, layerMm: 0.8, border: true, plateColor: r.background ?? '#ffffff' });
  ms.relief = performance.now() - t;
  t = performance.now();
  const cutter = buildCookieCutter(wasm, r.layers, { widthMm: 90, heightMm: 15, bladeMm: 0.8, flangeMm: 4, inner: true });
  ms.cutter = performance.now() - t;
  t = performance.now();
  const stamp = buildStamp(wasm, r.layers, { widthMm: 60, reliefMm: 2, baseMm: 3, handle: true });
  ms.stamp = performance.now() - t;
  return {
    source: [r.width, r.height],
    traced: [r.traceWidth, r.traceHeight],
    background: r.background,
    transparent: r.transparent,
    layers: r.layers.map((l) => ({ color: l.color, rings: l.polygons.length, points: l.polygons.reduce((n, p) => n + p.length, 0), area: Math.round(l.area ?? 0) })),
    ms,
    relief: { size: relief.size, bodies: relief.bodies.map((b) => ({ name: b.name, color: b.color, ...closed(wasm, b.mesh) })) },
    cutter: { size: cutter.size, islands: cutter.islands, method: cutter.method, ...closed(wasm, cutter.mesh) },
    stamp: { size: stamp.stampSize, ...closed(wasm, stamp.mesh) },
  };
};

/** Layers only (handy to dump test inputs for the Node geometry tests). */
window.layersOf = async (src, opts) => (await vectorizeImage(await image(src), opts)).layers;

/** The plain API on ImageData (silhouette). */
window.runImageData = async () => {
  const c = drawnLogo(800);
  const data = c.getContext('2d').getImageData(0, 0, 800, 800);
  const t = performance.now();
  const layers = await vectorize(data, { colors: 1, speckle: 4, smooth: 0.5 });
  return { ms: performance.now() - t, layers: layers.map((l) => ({ color: l.color, rings: l.polygons.length })) };
};
/** Worker + VTracer wasm + manifold start-up, as a page would do on load. */
window.warmUp = async () => {
  const t = performance.now();
  await preloadVectorizer();
  return performance.now() - t;
};
window.__ready = true;
`;
// Vite caches modules under node_modules without watching them: a content-hashed name keeps a running server fresh.
const harnessFile = `harness-${createHash('sha1').update(HARNESS).digest('hex').slice(0, 10)}.js`;
for (const f of readdirSync(DIR)) if (/^harness.*\.js$/.test(f) && f !== harnessFile) rmSync(`${DIR}/${f}`);
writeFileSync(`${DIR}/${harnessFile}`, HARNESS);
writeFileSync(
  `${DIR}/index.html`,
  `<!doctype html><html><head><meta charset="utf-8"><title>logo3d e2e</title></head><body><script type="module" src="./${harnessFile}"></script></body></html>\n`,
);

// ---------------------------------------------------------------------------------------------------------------
// Dev server

async function up() {
  try {
    const r = await fetch(`${BASE}/${DIR}/index.html`);
    return r.ok;
  } catch {
    return false;
  }
}

let server = null;
if (!(await up())) {
  server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => process.stderr.write(d));
  const t0 = Date.now();
  while (!(await up())) {
    if (Date.now() - t0 > 60000) {
      console.log('FAIL vite dev server did not start on ' + PORT);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

function stopServer() {
  if (!server) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server.kill('SIGTERM');
}

// ---------------------------------------------------------------------------------------------------------------
// Cases

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${BASE}/${DIR}/index.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });

  const fmt = (o) => Object.entries(o).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ');
  const summary = (r) => `${r.layers.length} layers [${r.layers.map((l) => `${l.color} ${l.rings} rings/${l.points} pts`).join('; ')}], bg ${r.background}${r.transparent ? ' (transparent)' : ''}, traced ${r.traced.join('×')}`;
  const allClosed = (r) => r.relief.bodies.every((b) => b.ok) && r.cutter.ok && r.stamp.ok;
  const closedText = (r) =>
    `relief ${r.relief.bodies.map((b) => (b.ok ? 'ok' : `BAD(${b.status} open ${b.open} nm ${b.nonManifold})`)).join('/')} ${r.relief.size.map((v) => v.toFixed(1)).join('×')} mm; ` +
    `cutter ${r.cutter.ok ? "ok" : "BAD"} (${r.cutter.method}) ${r.cutter.tris} tris ${r.cutter.parts} part(s); stamp ${r.stamp.ok ? 'ok' : 'BAD'} ${r.stamp.parts} parts`;

  const run = (src, opts) => page.evaluate(([s, o]) => window.runCase(s, o), [src, opts]);

  // Start-up (worker, VTracer and manifold wasm), then a drawn 1000 px logo traced for the first time, then again.
  const startup = await page.evaluate(() => window.warmUp());
  const opts4 = { colors: 4, speckle: 4, smooth: 0.5 };
  const first = await run('drawn', opts4);
  const warm = await run('drawn', opts4);
  const want = ['#141414', '#143ca0', '#e6283c', '#fac814'];
  const near = (a, b) => {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 40;
  };
  const matched = want.every((w) => warm.layers.some((l) => near(l.color, w)));
  check(warm.layers.length === 4 && matched && warm.background === '#ffffff', 'drawn logo 1000 px, 4 colours', summary(warm));
  check(first.ms.total < 2000 && warm.ms.total < 2000, 'drawn logo vectorize time (< 2 s)', `start-up ${Math.round(startup)} ms (dev server, once per page), first trace ${fmt(first.ms)} ms; again ${fmt(warm.ms)} ms`);
  check(allClosed(warm), 'drawn logo products closed', closedText(warm));
  const relief = warm.relief.size[0];
  check(Math.abs(relief - 100) < 0.05 && Math.abs(warm.cutter.size[0] - 90) < 0.1 && Math.abs(warm.stamp.size[0] - 60) < 0.05 && warm.cutter.parts === 1, 'drawn logo sizes',
    `relief ${relief.toFixed(2)} (100), cutter ${warm.cutter.size[0].toFixed(2)} (90), stamp ${warm.stamp.size[0].toFixed(2)} (60) mm`);

  // Silhouette mode on the same logo.
  const bw = await run('drawn', { colors: 1, speckle: 4, smooth: 0.5 });
  check(bw.layers.length === 1 && allClosed(bw), 'drawn logo silhouette (1 colour)', `${summary(bw)}; ${closedText(bw)}; ${fmt(bw.ms)} ms`);

  // The site's favicon (transparent rounded corners, white faces with opacity): 3 colours and silhouette.
  const fav = await run('/favicon.svg', { colors: 3, speckle: 4, smooth: 0.3 });
  check(fav.transparent && fav.layers.length >= 2 && allClosed(fav), 'favicon.svg 3 colours (transparent background)', `${summary(fav)}; ${closedText(fav)}; ${fmt(fav.ms)} ms`);
  const fav1 = await run('/favicon.svg', { colors: 1, speckle: 4, smooth: 0.3 });
  check(fav1.layers.length === 1 && allClosed(fav1), 'favicon.svg silhouette', `${summary(fav1)}; ${closedText(fav1)}`);

  // Real raster artwork from the site (rendered images with text): stress test, no exact expectation.
  for (const src of ['/hero/poster.jpg', '/og/home-fr.jpg']) {
    const r = await run(src, { colors: 4, speckle: 6, smooth: 0.5 });
    check(r.layers.length >= 1 && allClosed(r), `${src} 4 colours`, `${summary(r)}; ${closedText(r)}; ${fmt(r.ms)} ms`);
  }

  const id = await page.evaluate(() => window.runImageData());
  check(id.layers.length === 1 && id.layers[0].rings > 3, 'vectorize(ImageData) silhouette', `${id.layers.length} layer, ${id.layers[0]?.rings} rings, ${Math.round(id.ms)} ms`);

  check(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
} catch (e) {
  check(false, 'e2e run', String(e && e.stack ? e.stack : e));
} finally {
  await browser.close();
  stopServer();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall vectorize e2e checks PASS');
process.exit(failed ? 1 : 0);
