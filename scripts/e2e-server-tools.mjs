// Server-side tools through the shared GPU/CPU queue, on the local free-mode server (port 8791, started with the stub
// scripts of docs/OPERATIONS.md so no GPU is used). node scripts/e2e-server-tools.mjs
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

/** Binary STL of an axis-aligned box (x × y × z mm); one size = cube. */
function cubeStl(a, y = a, z = a) {
  const v = [[0,0,0],[a,0,0],[a,y,0],[0,y,0],[0,0,z],[a,0,z],[a,y,z],[0,y,z]];
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const b = Buffer.alloc(84 + f.length * 50);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, n) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + n * 4))));
  return b;
}

const base = process.argv[2] || 'http://localhost:8791';
const out = 'dist-server/e2e-server-tools';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
try {
  // Queue endpoint.
  const q = await (await fetch(`${base}/api/gpu/queue`)).json();
  check(Array.isArray(q.running) && typeof q.waiting === 'number', `GPU queue endpoint: ${JSON.stringify(q)}`);

  // Lithophane: a small photo offers "Upscale x4", the result replaces the photo.
  await page.goto(`${base}/tools/lithophane-maker.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', 'public/home/text-drawn.webp');
  await page.waitForSelector('#upscale-box:not([hidden])', { timeout: 30000 });
  check(/720 px/.test(await page.textContent('#upscale-text')), `small photo → upscale offered: ${await page.textContent('#upscale-text')}`);
  check(await page.isChecked('#upscale-face'), 'natural faces ticked by default for lithophanes');
  await page.click('#upscale-go');
  await page.waitForFunction(() => /agrandie/.test(document.querySelector('#upscale-progress')?.textContent || ''), null, { timeout: 60000 });
  check(true, `upscaled: ${await page.textContent('#upscale-progress')}`);
  await page.waitForFunction(() => /_x4/.test(document.querySelector('#file-name')?.textContent || ''), null, { timeout: 30000 });
  check(true, `lithophane now uses ${await page.textContent('#file-name')}`);
  check(await page.isHidden('#upscale-box') || /agrandie/.test(await page.textContent('#upscale-progress')), 'no second offer for the upscaled photo');

  // API: bad input refused, a job can be read back and its file downloaded.
  const bad = await fetch(`${base}/api/tools/upscale/jobs`, { method: 'POST', body: 'not an image at all, really not' });
  check(bad.status === 400 && (await bad.json()).error === 'bad_image', `non-image refused (${bad.status})`);
  const png = await (await fetch(`${base}/home/text-drawn.webp`)).arrayBuffer();
  const created = await (await fetch(`${base}/api/tools/upscale/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: png })).json();
  let v = created;
  for (let i = 0; i < 60 && v.status !== 'done' && v.status !== 'error'; i++) {
    await new Promise((r) => setTimeout(r, 500));
    v = await (await fetch(`${base}/api/tools/jobs/${created.id}`)).json();
  }
  check(v.status === 'done' && v.files.length === 1 && v.result?.out_size?.[0] > 720, `API job done: ${JSON.stringify({ status: v.status, files: v.files, out: v.result?.out_size })}`);
  const file = await fetch(`${base}/api/tools/jobs/${created.id}/files/${v.files[0]}`);
  check(file.ok && (await file.arrayBuffer()).byteLength > 10000, 'result file downloads');
  const missing = await fetch(`${base}/api/tools/jobs/${created.id}/files/job.json`);
  check(missing.status === 404, 'only published outputs can be downloaded (job.json refused)');
  const unknown = await fetch(`${base}/api/tools/jobs/AAAAAAAAAAAAAAAA`);
  check(unknown.status === 404, 'unknown job → 404');

  // Gridfinity (browser only): default bin, labels on the tabs, drawer-filling baseplate, STL download.
  await page.goto(`${base}/tools/gridfinity-generator.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 30000 });
  check(/84 × 42/.test(await page.textContent('#badge')) && /Compartiments : 2/.test(await page.textContent('#gf-info')), `default 2×1 bin: ${await page.textContent('#badge')} · ${await page.textContent('#gf-info')}`);
  await page.fill('#labels', 'Vis, Écrous');
  await page.dispatchEvent('#labels', 'input');
  await page.waitForTimeout(1500);
  await page.selectOption('#format', '3mf');
  const [g3] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#download')]);
  check(/.3mf$/.test(g3.suggestedFilename()), `bin with labels as two-colour 3MF: ${g3.suggestedFilename()}`);
  await page.click('#gf-kind button[data-value="plate"]');
  await page.check('#fit-on');
  await page.fill('#fit-w', '460');
  await page.fill('#fit-d', '380');
  await page.dispatchEvent('#fit-d', 'change');
  // One piece (the generator splits to the printer's bed by default: scripts/e2e-gridfinity-plus.mjs tests that).
  await page.selectOption('#printer', 'none');
  await page.waitForFunction(() => /10 × 9/.test(document.querySelector('#gf-info')?.textContent || '') && !document.querySelector('#gf-split')?.hidden, null, { timeout: 30000 });
  check(true, `drawer 460×380 → ${await page.textContent('#gf-info')}`);
  check(await page.isVisible('#gf-split'), 'plate larger than a bed offers the splitter');
  await page.selectOption('#format', 'stl');
  const [g1] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#download')]);
  check(/baseplate_10x9.stl$/.test(g1.suggestedFilename()), `baseplate STL: ${g1.suggestedFilename()}`);

  // Print quote: real slicing in the browser.
  writeFileSync(`${out}/cube20.stl`, cubeStl(20));
  await page.goto(`${base}/tools/print-quote.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', `${out}/cube20.stl`);
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  const res = (await page.textContent('#results')).replace(/\s+/g, ' ');
  const mins = Number(/(\d+) min/.exec(res)?.[1] ?? 0), grams = Number(/([\d,]+) g/.exec(res)?.[1]?.replace(',', '.') ?? 0);
  check(mins >= 10 && mins <= 30 && grams >= 2 && grams <= 6, `20 mm cube on a P1S: ${mins} min, ${grams} g (${res.slice(0, 120)})`);
  check(/Total/.test(res) && (await page.isHidden('#split-it')), 'price total shown, fits the bed');
  await page.click('.rates summary');
  await page.fill('#hourly', '3');
  await page.dispatchEvent('#hourly', 'input');
  check(/Temps machine/.test(await page.textContent('#results')), 'machine rate adds a line without slicing again');
  await page.fill('#qty', '4');
  await page.dispatchEvent('#qty', 'input');
  const res4 = (await page.textContent('#results')).replace(/\s+/g, ' ');
  const grams4 = Number(/([\d,]+) g/.exec(res4)?.[1]?.replace(',', '.') ?? 0);
  check(Math.abs(grams4 - 4 * grams) < 0.6, `quantity 4 → ${grams4} g`);
  // Too big for an A1 mini: a thin 200 × 20 × 2 mm plate (quick to slice).
  writeFileSync(`${out}/plate200.stl`, cubeStl(200, 20, 2));
  await page.selectOption('#machine', 'bambu-a1-mini');
  await page.setInputFiles('#file', `${out}/plate200.stl`);
  await page.waitForFunction(() => !document.querySelector('#split-it')?.hidden, null, { timeout: 120000 });
  check(/plateau/.test(await page.textContent('#warnings')), `200 mm plate on an A1 mini → too big, split offered: ${await page.textContent('#warnings')}`);

  // Logo to 3D: an SVG and a raster drawing, three products, STL and multicolour 3MF.
  await page.goto(`${base}/tools/logo-to-3d.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', 'public/favicon.svg');
  await page.waitForFunction(() => /mm/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 60000 });
  check(/^100 ×/.test(await page.textContent('#badge')), `SVG logo → raised sign ${await page.textContent('#badge')} (${await page.textContent('#trace-status')})`);
  for (const p of ['cutter', 'stamp']) {
    const before = await page.textContent('#badge');
    await page.click(`#product button[data-value="${p}"]`);
    await page.waitForFunction((b) => document.querySelector('#badge')?.textContent !== b, before, { timeout: 30000 });
    check(true, `${p}: ${await page.textContent('#badge')}`);
  }
  const [lg1] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#download')]);
  check(/favicon_stamp\.stl$/.test(lg1.suggestedFilename()), `stamp STL: ${lg1.suggestedFilename()}`);
  await page.setInputFiles('#file', 'public/home/text-drawn.webp');
  await page.waitForFunction(() => /:\s*\d/.test(document.querySelector('#trace-status')?.textContent || ''), null, { timeout: 60000 });
  await page.click('#product button[data-value="relief"]');
  await page.selectOption('#colors', '4');
  await page.waitForFunction(() => /:\s*4/.test(document.querySelector('#trace-status')?.textContent || ''), null, { timeout: 60000 });
  check(true, `drawing traced with 4 colours: ${await page.textContent('#trace-status')}`);
  await page.selectOption('#format', '3mf');
  const [lg2] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#download')]);
  check(/text-drawn_relief\.3mf$/.test(lg2.suggestedFilename()), `multicolour 3MF: ${lg2.suggestedFilename()}`);

  // Parametric parts (build123d, CPU queue): default enclosure with STL + STEP, then a bolt.
  await page.goto(`${base}/tools/parametric-parts.html`, { waitUntil: 'networkidle' });
  check((await page.locator('.gen-btn').count()) === 7 && /Boîtier/.test(await page.textContent('#gen-list')), `7 generators, French labels: ${(await page.textContent('#gen-list')).slice(0, 80)}`);
  check(/Largeur intérieure/.test(await page.textContent('#cad-form')), 'form built from the schema, translated');
  await page.check('#fmt-step');
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  const dl = await page.textContent('#downloads');
  check(/STL/.test(dl) && /STEP/.test(dl) && /mm/.test(await page.textContent('#badge')), `enclosure generated: ${dl.trim()} · ${await page.textContent('#badge')}`);
  await page.click('.gen-btn[data-kind="thread"]');
  check(/Taille/.test(await page.textContent('#cad-form')) && !(await page.isVisible('#result')), 'switching to the bolt resets the form');
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  check(true, `bolt + nut generated: ${await page.textContent('#badge')}`);
  const [cad1] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#downloads [data-file$=".stl"]')]);
  check(/thread\.stl$/.test(cad1.suggestedFilename()), `bolt STL downloads: ${cad1.suggestedFilename()}`);

  // Resin hollowing (CPU queue): the AI dragon.
  await page.goto(`${base}/tools/resin-hollowing.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', 'data/image3d-test/text-dragon-colour/figure.stl');
  await page.waitForFunction(() => !document.querySelector('#run')?.disabled, null, { timeout: 30000 });
  check(/cm³/.test(await page.textContent('#model-info')), `model measured: ${await page.textContent('#model-info')}`);
  await page.click('#run');
  await page.waitForSelector('#result:not([hidden])', { timeout: 180000 });
  const hr = (await page.textContent('#results')).replace(/\s+/g, ' ');
  const saved = Number(/économisée\s*(\d+)/.exec(hr)?.[1] ?? 0);
  check(saved >= 30 && saved <= 90, `hollowed: ${hr}`);
  const [h1] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#dl-shell')]);
  check(/figure_hollow\.stl$/.test(h1.suggestedFilename()), `hollow shell downloads: ${h1.suggestedFilename()}`);
  check(await page.isVisible('#dl-plugs'), 'plugs offered');

  // Photo relief shows the same offer.
  await page.goto(`${base}/tools/photo-relief.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', 'public/home/text-drawn.webp');
  await page.waitForSelector('#upscale-box:not([hidden])', { timeout: 30000 });
  check(await page.isChecked('#upscale-face') === false, 'photo relief: upscale offered, natural faces off by default');
  await page.screenshot({ path: `${out}/relief.png` });
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
