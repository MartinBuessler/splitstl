// STL converter end to end: STEP both ways on our PC (py/cad/step.py through the CPU queue), size reduction and the free
// 3MF/GLB exports in a real browser. Runs against a local free-mode server that serves dist/ (no GPU, no accounts):
//   PORT=8793 DATA_DIR=E:/SplitSTL/tmp/conv-e2e-data AUTH_ENABLED=false PAYMENT_MODE=free VRAM_GUARD=false \
//     ALLOWED_ORIGINS=http://localhost:8793 CAD_PYTHON=E:/SplitSTL/venv-cad/Scripts/python.exe node dist-server/server/index.mjs
//   node scripts/e2e-converter.mjs [baseUrl] [dataDir]
// --browser-only skips the API checks (limits, deleted uploads) and drives only the page, e.g. against a stand-in API.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const browserOnly = process.argv.includes('--browser-only');
const base = argv[0] || 'http://localhost:8793';
const dataDir = argv[1] || 'E:/SplitSTL/tmp/conv-e2e-data';
const out = 'dist-server/e2e-converter';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

/** Binary STL from a list of triangles [[x,y,z]×3]. */
function stl(tris) {
  const b = Buffer.alloc(84 + tris.length * 50);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((p, j) => p.forEach((c, n) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + n * 4))));
  return b;
}
function cube(a = 20) {
  const v = [[0, 0, 0], [a, 0, 0], [a, a, 0], [0, a, 0], [0, 0, a], [a, 0, a], [a, a, a], [0, a, a]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return f.map((t) => t.map((k) => v[k]));
}
function torus(nu, nv, R = 40, r = 12) {
  const at = (i, j) => {
    const u = (2 * Math.PI * (i % nu)) / nu, w = (2 * Math.PI * (j % nv)) / nv;
    return [(R + r * Math.cos(w)) * Math.cos(u), (R + r * Math.cos(w)) * Math.sin(u), r * Math.sin(w)];
  };
  const out = [];
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) out.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
  return out;
}
const post = (body, name, params = {}) =>
  fetch(`${base}/api/tools/step/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), 'X-Params': Buffer.from(JSON.stringify(params)).toString('base64url') },
    body,
  });
async function follow(id) {
  let v;
  for (let i = 0; i < 600; i++) {
    v = await (await fetch(`${base}/api/tools/jobs/${id}`)).json();
    if (v.status === 'done' || v.status === 'error') return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  return v;
}
const inputsLeft = (id) => (existsSync(join(dataDir, 'tools', id)) ? readdirSync(join(dataDir, 'tools', id)).filter((f) => f.startsWith('input.')) : ['(no folder)']);

// PW_CHROMIUM: path of an already installed Chromium when Playwright's own build is missing.
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, locale: 'fr-FR', acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`${page.url()}: ${e}`));
async function dl(click, name, timeout = 180000) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout }), click()]);
  const file = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(file);
  check(statSync(file).size > 80, `${name}: ${d.suggestedFilename()} (${(statSync(file).size / 1024).toFixed(0)} KB)`);
  return file;
}

try {
  const health = await (await fetch(`${base}/api/health`)).json();
  if (!browserOnly) await apiChecks(health);
  await browserChecks();
} catch (e) {
  failed = true;
  console.error(e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(failed ? '\nSOME CHECKS FAILED' : '\nall converter checks passed');
process.exit(failed ? 1 : 0);

// ---------- API ----------
async function apiChecks(health) {
  check(health.step?.available === true && health.step.freeTriangles > 0 && health.step.proTriangles >= health.step.freeTriangles, `health: ${JSON.stringify(health.step)}`);

  let r = await post(Buffer.from('this is not a mesh, nor a STEP file, just some text that is long enough to pass the size check......'), 'junk.stl');
  check(r.status === 400 && (await r.json()).error === 'bad_file', `junk refused (${r.status})`);
  r = await post(Buffer.alloc(200, 65), 'fake.step');
  check(r.status === 400 && (await r.json()).error === 'bad_file', `.step without a STEP header refused (${r.status})`);
  const big = Buffer.alloc(84 + 50 * (health.step.proTriangles + 1));
  big.writeUInt32LE(health.step.proTriangles + 1, 80);
  r = await post(big, 'big.stl');
  check(r.status === 413 && (await r.json()).error === 'too_many_triangles', `STL above the Pro limit refused before any work (${r.status})`);
  const hugeStep = Buffer.alloc((health.step.maxStepMB + 1) * 1048576, 32);
  hugeStep.write('ISO-10303-21;\n');
  r = await post(hugeStep, 'huge.step');
  check(r.status === 413 && (await r.json()).error === 'file_too_large', `STEP above ${health.step.maxStepMB} MB refused (${r.status})`);

  // Mesh → STEP: a cube gives 6 planar faces and one solid; the upload is deleted.
  r = await post(stl(cube()), 'cube.stl');
  let v = await r.json();
  check(r.status === 201 && v.tool === 'step', `cube job created (${r.status} ${v.status})`);
  v = await follow(v.id);
  check(v.status === 'done' && v.files.includes('model.step') && v.result?.faces === 6 && v.result?.solids === 1 && v.result?.watertight === true, `cube → STEP: ${JSON.stringify({ status: v.status, error: v.error, files: v.files, faces: v.result?.faces, solids: v.result?.solids })}`);
  check(!JSON.stringify(v.result ?? {}).includes(':\\\\') && !JSON.stringify(v.result ?? {}).includes('E:/'), 'no server path in the job result');
  check(inputsLeft(v.id).length === 0, `uploaded STL deleted after the job (${inputsLeft(v.id).join(', ') || 'none left'})`);
  const stepBuf = Buffer.from(await (await fetch(`${base}/api/tools/jobs/${v.id}/files/model.step`)).arrayBuffer());
  check(stepBuf.toString('latin1', 0, 13) === 'ISO-10303-21;' && /AUTOMOTIVE_DESIGN/.test(stepBuf.toString('latin1', 0, 2000)), `STEP file downloads (AP214, ${stepBuf.length} bytes)`);
  writeFileSync(`${out}/cube.step`, stepBuf);

  // STEP → STL + 3MF.
  r = await post(stepBuf, 'cube.step', { deflection: 0.1 });
  v = await follow((await r.json()).id);
  check(v.status === 'done' && v.files.includes('model.stl') && v.files.includes('model.3mf') && v.result?.triangles === 12 && v.result?.watertight === true, `STEP → STL/3MF: ${JSON.stringify({ status: v.status, error: v.error, files: v.files, tris: v.result?.triangles })}`);
  check(inputsLeft(v.id).length === 0, 'uploaded STEP deleted after the job');
  const stlBack = Buffer.from(await (await fetch(`${base}/api/tools/jobs/${v.id}/files/model.stl`)).arrayBuffer());
  check(stlBack.length === 84 + 50 * 12, `STL downloads (${stlBack.length} bytes)`);
  const job = await fetch(`${base}/api/tools/jobs/${v.id}/files/input.step`);
  check(job.status === 404, 'the upload is never downloadable');
}

// ---------- browser ----------
async function browserChecks() {
  const tor = torus(120, 80); // 19,200 triangles
  writeFileSync(`${out}/torus.stl`, stl(tor));
  await page.goto(`${base}/tools/stl-converter.html`, { waitUntil: 'networkidle' });
  const formats = await page.textContent('#format');
  check(!/Pro/.test(formats) && /STEP/.test(formats), `formats all free, STEP offered: ${formats.replace(/\s+/g, ' ')}`);
  await page.setInputFiles('#file', `${out}/torus.stl`);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#model-stats')?.textContent || ''), null, { timeout: 30000 });
  check(/19\s?200 triangles/.test(await page.textContent('#model-stats')), `model stats: ${await page.textContent('#model-stats')}`);
  await page.fill('#reduce-pct', '25');
  await page.click('#reduce');
  await page.waitForSelector('#reduce-stats:not([hidden])', { timeout: 60000 });
  const stats = (await page.textContent('#reduce-stats')).replace(/\s+/g, ' ');
  check(/19\s?200 → 4\s?800/.test(stats) && /oui → oui/.test(stats), `reduced to 25 %: ${stats}`);
  check(await page.isHidden('#reduce-warn'), 'no warning (closed mesh stayed closed, target reached)');
  await page.screenshot({ path: `${out}/reduced.png` });
  const reducedStl = await dl(() => page.click('#download'), 'reduced STL');
  check(statSync(reducedStl).size === 84 + 50 * 4800, `reduced STL has 4,800 triangles (${statSync(reducedStl).size} bytes)`);
  for (const f of ['3mf', 'glb']) {
    await page.selectOption('#format', f);
    await dl(() => page.click('#download'), `free ${f.toUpperCase()} export`);
  }
  check(await page.isHidden('#pro-dialog[open]').catch(() => true), 'no Pro dialog for 3MF/GLB');

  // Mesh → STEP from the page (the reduced torus).
  await page.selectOption('#format', 'step');
  check(/Vienne/.test(await page.textContent('#step-out')) && /7 jours/.test(await page.textContent('#step-out')), 'STEP note says where the file goes and how long it is kept');
  const t0 = Date.now();
  const stepFile = await dl(() => page.click('#download'), 'STEP from the page');
  check(readFileSync(stepFile, 'latin1').startsWith('ISO-10303-21;'), `page STEP is a STEP file (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  await page.waitForSelector('#step-result:not([hidden])');
  check(/oui/.test(await page.textContent('#step-result')), `STEP result: ${(await page.textContent('#step-result')).replace(/\s+/g, ' ')}`);
  await page.screenshot({ path: `${out}/step-out.png` });

  // STEP → STL from the page, then the mesh goes on through the browser tools.
  await page.setInputFiles('#file', stepFile);
  await page.waitForSelector('#step-in:not([hidden])');
  check(await page.isDisabled('#download'), 'nothing to export before the STEP is converted');
  await page.selectOption('#deflection', '0.1');
  await page.click('#step-read');
  await page.waitForSelector('#step-in-result:not([hidden])', { timeout: 180000 });
  check(/4\s?800/.test(await page.textContent('#step-in-stats')), `STEP read back: ${(await page.textContent('#step-in-stats')).replace(/\s+/g, ' ')}`);
  await dl(() => page.click('#dl-step-stl'), 'STL made from the STEP');
  await dl(() => page.click('#dl-step-3mf'), '3MF made from the STEP');
  await page.selectOption('#format', 'obj');
  await dl(() => page.click('#download'), 'OBJ of the converted STEP');
  await page.screenshot({ path: `${out}/step-in.png` });

  // English and German pages carry the search phrases.
  await page.goto(`${base}/en/tools/stl-converter.html`, { waitUntil: 'networkidle' });
  check(/STL to STEP/.test(await page.title()) && (await page.locator('.tool-seo details').count()) === 6, `EN: ${await page.title()}`);
  await page.goto(`${base}/de/tools/stl-converter.html`, { waitUntil: 'networkidle' });
  check(/STL in STEP/.test(await page.title()) && /STL in STEP umwandeln/.test(await page.textContent('.tool-seo')), `DE: ${await page.title()}`);
  check(errors.length === 0, `no page errors ${errors.join(' | ')}`);
}
