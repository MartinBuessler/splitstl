// Heavy files from the backend PC instead of Firebase Hosting (server/cdn.ts, src/client/cdn.ts), in a real browser:
// 1. backend up: home videos, the relief depth model + ONNX runtime, the OpenSCAD engine and the scan example come
//    from the API host's /cdn/, none of them from the site;
// 2. backend down: the same files come from the site, and the tools still work.
// Two local servers (scripts/test-cdn.ts): the build in dist/ on :8795 with config.json → :8796, and /cdn on :8796.
// No production API is contacted.   Run after `npx vite build`:   node scripts/e2e-cdn.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const SITE = 8795, API = 8796;
const site = `http://127.0.0.1:${SITE}`, api = `http://127.0.0.1:${API}`;
const PHOTO = 'public/showcase/david.webp';
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

function serve(...args) {
  const p = spawn(process.execPath, ['scripts/run-ts.mjs', 'scripts/test-cdn.ts', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((ok, ko) => {
    p.stdout.on('data', (d) => {
      const s = String(d);
      if (/^\[cdn\]/m.test(s)) process.stdout.write('  ' + s);
      if (/ on :\d+/.test(s)) ok(p);
    });
    p.once('exit', (c) => ko(new Error('server exited ' + c)));
  });
}

const heavy = (u) => /\/(models|openscad)\/|ort-wasm|\.mp4$|\.stl\.gz$/.test(u);
const from = (reqs, host) => reqs.filter((u) => heavy(u) && u.startsWith(host));

async function session(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'en-US' });
  const page = await ctx.newPage();
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => console.log('  pageerror: ' + e));
  page.on('console', (m) => m.type() !== 'log' && !/api\/|Failed to load resource/.test(m.text()) && console.log(`  console.${m.type()}: ${m.text().slice(0, 300)}`));
  page.on('requestfailed', (r) => console.log(`  requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  return { ctx, page, requests };
}

async function tour(browser, label, backendUp) {
  const want = backendUp ? api + '/cdn/' : site + '/';
  const avoid = backendUp ? site + '/' : api + '/cdn/';

  // Home: the three figure videos.
  let s = await session(browser);
  await s.page.goto(`${site}/en/`, { waitUntil: 'load' });
  await s.page.waitForFunction(() => [...document.querySelectorAll('.m-fig video source')].every((e) => e.getAttribute('src')), null, { timeout: 15000 });
  const srcs = await s.page.$$eval('.m-fig video source', (e) => e.map((x) => x.src));
  check(srcs.length === 3 && srcs.every((u) => u.startsWith(want)), `[${label}] home videos from ${want}: ${srcs.map((u) => new URL(u).pathname).join(', ')}`);
  await s.page.waitForFunction(() => document.querySelector('.m-fig video')?.readyState >= 2, null, { timeout: 20000 });
  check(true, `[${label}] Figure 1 video plays (readyState ≥ 2)`);
  check(from(s.requests, avoid).length === 0, `[${label}] no video fetched from ${avoid}`);
  await s.ctx.close();

  // Photo relief: depth model + ONNX runtime.
  s = await session(browser);
  await s.page.goto(`${site}/en/tools/photo-relief.html`, { waitUntil: 'load' });
  await s.page.setInputFiles('#file', PHOTO);
  await s.page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 240000 });
  const model = from(s.requests, want).filter((u) => /\/models\/|ort-wasm/.test(u));
  check(model.some((u) => /model_(quantized|fp16)\.onnx$/.test(u)) && model.some((u) => /ort-wasm.*\.wasm$/.test(u)), `[${label}] relief model and runtime from ${want} (${model.length} files)`);
  check(from(s.requests, avoid).length === 0, `[${label}] relief fetched nothing heavy from ${avoid}`);
  check(true, `[${label}] relief computed: ${await s.page.textContent('#out-size')}`);
  await s.ctx.close();

  // OpenSCAD: engine (module + wasm) in the worker.
  s = await session(browser);
  await s.page.goto(`${site}/en/tools/openscad-customizer.html`, { waitUntil: 'domcontentloaded' });
  await s.page.waitForFunction(() => Number(document.documentElement.dataset.osRenders || 0) > 0, null, { timeout: 180000 });
  const state = await s.page.evaluate(() => document.documentElement.dataset.osState);
  const eng = from(s.requests, want).filter((u) => /\/openscad\//.test(u));
  check(state === 'ok' && eng.length >= 2, `[${label}] OpenSCAD renders (${state}) with its engine from ${want}: ${eng.map((u) => u.split('/').pop()).join(', ')}`);
  check(from(s.requests, avoid).length === 0, `[${label}] OpenSCAD fetched nothing from ${avoid}`);
  await s.ctx.close();

  // Photo scan: the example mesh.
  s = await session(browser);
  await s.page.goto(`${site}/en/tools/photo-scan.html`, { waitUntil: 'load' });
  await s.page.waitForFunction(() => !document.querySelector('#badge')?.hidden, null, { timeout: 30000 }).catch(() => {});
  const ex = from(s.requests, want).filter((u) => /\.stl\.gz$/.test(u));
  check(ex.length === 1 && !(await s.page.locator('#badge').isHidden()), `[${label}] scan example shown, mesh from ${want}`);
  await s.ctx.close();
}

const children = [];
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
try {
  const apiProc = await serve('--api', String(API));
  children.push(apiProc);
  children.push(await serve('--site', String(SITE), String(API)));
  await tour(browser, 'backend up', true);
  apiProc.kill();
  await new Promise((r) => setTimeout(r, 500));
  await tour(browser, 'backend down', false);
} catch (e) {
  check(false, 'run: ' + (e?.stack || e));
} finally {
  await browser.close();
  for (const c of children) c.kill();
}
console.log(failed ? 'SOME CHECKS FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
