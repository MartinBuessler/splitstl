// Text or logo on a model, end to end in a real browser, on a built site served locally (no API needed):
//   FR: a mug (cylinder) loaded, clicked, text wrapped and raised, STL + two-colour 3MF downloaded and checked closed;
//   EN: a box, a logo PNG from public/ traced in the browser and engraved, then the SVG portico logo raised beside it;
//   DE: two labels (raised flat + engraved wrapped), STL + 3MF; phone layout; no request to another host.
// Models are made here with manifold-3d. Screenshots in dist-server/e2e-surface-text/.
//   npm run pages && npx vite build
//   node <scratchpad>/static-serve.mjs dist 8806      (or any static server of dist/ that answers /api/* with 404)
//   node scripts/e2e-surface-text.mjs http://127.0.0.1:8806
import { chromium } from 'playwright';
import Module from 'manifold-3d';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://127.0.0.1:8806';
const origin = new URL(base).host;
const out = 'dist-server/e2e-surface-text';
mkdirSync(out, { recursive: true });
let failed = 0, passed = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (ok) passed++;
  else failed++;
};

// ---- Test models (binary STL, mm).
const wasm = await Module();
wasm.setup();
function stl(m, file) {
  const mesh = m.getMesh();
  const tv = mesh.triVerts, vp = mesh.vertProperties, np = mesh.numProp, n = tv.length / 3;
  const buf = Buffer.alloc(84 + n * 50);
  buf.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++)
      for (let a = 0; a < 3; a++) buf.writeFloatLE(vp[tv[t * 3 + k] * np + a], 84 + t * 50 + 12 + k * 12 + a * 4);
  writeFileSync(file, buf);
  return { file, volume: m.volume() };
}
const mug = stl(wasm.Manifold.cylinder(70, 30, 30, 160), `${out}/mug.stl`);
const box = stl(wasm.Manifold.cube([70, 50, 24]), `${out}/box.stl`);
// The site's portico mark as an SVG logo (made of <path> and <rect>), without the favicon's background tile.
const portico = `${out}/portico.svg`;
writeFileSync(portico, readFileSync('public/favicon.svg', 'utf8').replace(/<rect width="32" height="32"[^>]*\/>/, '').replace(/#fff\b/g, '#1d3f72'));

// ---- Mesh checks: closed = every edge used by exactly two triangles, once in each direction; volume > 0.
function closedMesh(verts, tris) {
  const key = (i) => `${verts[i * 3]},${verts[i * 3 + 1]},${verts[i * 3 + 2]}`;
  const id = new Map();
  const v = (i) => {
    const k = key(i);
    if (!id.has(k)) id.set(k, id.size);
    return id.get(k);
  };
  const directed = new Map();
  let vol = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const a = v(tris[t]), b = v(tris[t + 1]), c = v(tris[t + 2]);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) directed.set(`${p}>${q}`, (directed.get(`${p}>${q}`) ?? 0) + 1);
    const [ax, ay, az] = [verts[tris[t] * 3], verts[tris[t] * 3 + 1], verts[tris[t] * 3 + 2]];
    const [bx, by, bz] = [verts[tris[t + 1] * 3], verts[tris[t + 1] * 3 + 1], verts[tris[t + 1] * 3 + 2]];
    const [cx, cy, cz] = [verts[tris[t + 2] * 3], verts[tris[t + 2] * 3 + 1], verts[tris[t + 2] * 3 + 2]];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  let bad = 0;
  for (const [k, n] of directed) {
    const [p, q] = k.split('>');
    if (n !== 1 || directed.get(`${q}>${p}`) !== 1) bad++;
  }
  return { ok: bad === 0 && vol > 0, bad, vol, tris: tris.length / 3 };
}
function readStl(file) {
  const b = readFileSync(file);
  const n = b.readUInt32LE(80);
  const verts = new Float32Array(n * 9), tris = new Uint32Array(n * 3);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 9; k++) verts[t * 9 + k] = b.readFloatLE(84 + t * 50 + 12 + k * 4);
  for (let i = 0; i < n * 3; i++) tris[i] = i;
  return closedMesh(verts, tris);
}
function read3mf(file) {
  const model = strFromU8(unzipSync(new Uint8Array(readFileSync(file)))['3D/3dmodel.model']);
  return [...model.matchAll(/<object [^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/object>/g)].map(([, name, body]) => {
    const verts = [...body.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].flatMap((m) => [+m[1], +m[2], +m[3]]);
    const tris = [...body.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((m) => [+m[1], +m[2], +m[3]]);
    return { name, ...closedMesh(verts, tris) };
  });
}

// ---- Browser.
const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM || undefined,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const requests = [];
const errors = [];
async function newPage(locale, viewport = { width: 1366, height: 900 }, mobile = false) {
  const ctx = await browser.newContext({ viewport, locale, acceptDownloads: true, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  // No visit counted even locally (the static server has no API anyway).
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  const page = await ctx.newPage();
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => errors.push(`[${locale}] ${e}`));
  return page;
}
const state = (page) => page.evaluate(() => document.documentElement.dataset.surfaceText || '');
const waitState = (page, s, timeout = 120000) => page.waitForFunction((v) => document.documentElement.dataset.surfaceText === v, s, { timeout });
async function save(page, click, name, min = 500) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), click()]);
  const f = `${out}/${name}-${d.suggestedFilename()}`;
  await d.saveAs(f);
  check(statSync(f).size > min, `${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
  return f;
}
/**
 * Clicks the 3D view at a fraction of its size (centre by default), or a little around it if the click misses the
 * model, until the page reports a picked point (data-surface-pick, cleared before each try). Returns [x, y, z, nx, ny, nz].
 */
async function clickModel(page, fx = 0.5, fy = 0.5) {
  const r = await page.locator('#stage canvas').boundingBox();
  for (const [dx, dy] of [[0, 0], [0, 0.06], [0.06, 0], [-0.06, 0], [0, -0.06], [0, 0.12], [0.12, 0.06]]) {
    await page.evaluate(() => delete document.documentElement.dataset.surfacePick);
    await page.mouse.click(r.x + r.width * (fx + dx), r.y + r.height * (fy + dy));
    const p = await page.waitForFunction(() => document.documentElement.dataset.surfacePick, null, { timeout: 2000 }).catch(() => null);
    if (p) {
      await waitState(page, 'placed', 5000);
      return (await p.jsonValue()).split(',').map(Number);
    }
  }
  throw new Error(`no point of the model under (${fx}, ${fy})`);
}
async function seg(page, id, value) {
  await page.click(`#${id} button[data-value="${value}"]`);
}
async function noRawKeys(page, lang) {
  const text = await page.evaluate(() => document.body.innerText);
  const raw = text.match(/\b(tse|tt|tools|plans|lg)\.[a-zA-Z][\w.]*/g) || [];
  check(!raw.length && !/\{[a-z]+\}/i.test(text), `[${lang}] every text translated (no raw key, no {var})${raw.length ? ': ' + raw.slice(0, 5).join(', ') : ''}`);
}
async function waitGhost(page) {
  await page.waitForTimeout(400);
  await page.waitForFunction(() => !document.querySelector('#apply')?.disabled, null, { timeout: 60000 });
  await page.waitForTimeout(1200);
}

try {
  // ---------- FR: mug, wrapped raised text, STL + two-colour 3MF.
  {
    const page = await newPage('fr-FR');
    await page.goto(`${base}/tools/add-text-to-stl.html`, { waitUntil: 'networkidle' });
    const title = await page.title();
    check(/Ajouter du texte sur un STL/.test(title), `[fr] title: ${title}`);
    check((await page.textContent('h1')).includes('Ajouter du texte'), `[fr] h1: ${await page.textContent('h1')}`);
    await noRawKeys(page, 'fr');
    await page.setInputFiles('#file', mug.file);
    await waitState(page, 'ready');
    check(!(await page.isHidden('#stage-hint')), `[fr] hint over the model: ${await page.textContent('#stage-hint')}`);
    await page.fill('#text', 'SplitSTL');
    check((await page.getAttribute('#wrap button[data-value="wrap"]', 'aria-checked')) === 'true', '[fr] wrapped on the surface by default');
    await clickModel(page);
    check(/déplacer/.test(await page.textContent('#stage-hint')), '[fr] label placed by a click on the model');
    await waitGhost(page);
    await page.screenshot({ path: `${out}/fr-preview.png` });
    await page.locator('#stage').screenshot({ path: `${out}/fr-preview-stage.png` });
    await page.click('#apply');
    await waitState(page, 'applied');
    const results = await page.textContent('#results');
    check(/Solide fermé✓ oui/.test(results), `[fr] result: ${results}`);
    await page.screenshot({ path: `${out}/fr-result.png` });
    await page.locator('#stage').screenshot({ path: `${out}/fr-result-stage.png` });
    const s = readStl(await save(page, () => page.click('#download'), 'fr-wrapped-emboss-stl', 50_000));
    check(s.ok && s.vol > mug.volume, `[fr] STL closed (${s.tris} triangles, ${s.bad} bad edges), volume ${(s.vol / 1000).toFixed(2)} > mug ${(mug.volume / 1000).toFixed(2)} cm³`);
    await page.selectOption('#format', '3mf');
    check((await page.textContent('#format option[value="3mf"]')).includes('2 couleurs'), '[fr] 3MF offered in two colours');
    const objs = read3mf(await save(page, () => page.click('#download'), 'fr-wrapped-emboss-3mf', 20_000));
    check(objs.length === 2 && objs.every((o) => o.ok), `[fr] 3MF: ${objs.map((o) => `${o.name} ${o.ok ? 'closed' : 'OPEN'} ${(o.vol / 1000).toFixed(2)} cm³`).join(', ')}`);
    check(Math.abs(objs.reduce((a, o) => a + o.vol, 0) - s.vol) < 2, '[fr] 3MF bodies add up to the STL solid');
    await page.close();
  }

  // ---------- EN: box, logo PNG traced in the browser and engraved.
  {
    const page = await newPage('en-GB');
    await page.goto(`${base}/en/tools/add-text-to-stl.html`, { waitUntil: 'networkidle' });
    check(/Add text to an STL/.test(await page.title()), `[en] title: ${await page.title()}`);
    await noRawKeys(page, 'en');
    await page.setInputFiles('#file', box.file);
    await waitState(page, 'ready');
    await seg(page, 'kind', 'logo');
    await page.setInputFiles('#logo-file', 'public/og.png');
    await page.waitForFunction(() => /traced/.test(document.querySelector('#logo-status')?.textContent || ''), null, { timeout: 120000 });
    check(!(await page.isHidden('#logo-preview')), '[en] logo traced in the browser, preview shown');
    await seg(page, 'mode', 'engrave');
    await page.fill('#size', '18');
    await page.dispatchEvent('#size', 'change');
    await clickModel(page);
    await waitGhost(page);
    await page.screenshot({ path: `${out}/en-logo-preview.png` });
    await page.click('#apply');
    await waitState(page, 'applied');
    await page.screenshot({ path: `${out}/en-logo-engraved.png` });
    const s = readStl(await save(page, () => page.click('#download'), 'en-logo-engrave-stl', 20_000));
    check(s.ok && s.vol < box.volume - 50, `[en] engraved STL closed (${s.tris} triangles), ${((box.volume - s.vol) / 1000).toFixed(2)} cm³ removed`);
    await page.selectOption('#format', '3mf');
    const objs = read3mf(await save(page, () => page.click('#download'), 'en-logo-engrave-3mf', 5_000));
    check(objs.length === 1 && objs[0].ok, `[en] engrave-only 3MF: one closed body`);
    // A second label: the SVG portico mark, raised flat.
    await page.click('#add-label');
    await seg(page, 'mode', 'emboss');
    await seg(page, 'wrap', 'flat');
    await page.setInputFiles('#logo-file', portico);
    await page.waitForFunction(() => /traced/.test(document.querySelector('#logo-status')?.textContent || ''), null, { timeout: 60000 });
    await page.fill('#size', '12');
    await page.dispatchEvent('#size', 'change');
    await clickModel(page, 0.42, 0.42);
    await waitGhost(page);
    await page.click('#apply');
    await waitState(page, 'applied');
    await page.locator('#stage').screenshot({ path: `${out}/en-two-logos-stage.png` });
    const two = read3mf(await save(page, () => page.click('#download'), 'en-two-logos-3mf', 5_000));
    check(two.length === 2 && two.every((o) => o.ok), `[en] PNG engraved + SVG raised, 3MF: ${two.map((o) => `${o.name} ${o.ok ? 'closed' : 'OPEN'}`).join(', ')}`);
    await page.selectOption('#format', 'stl');
    const s2 = readStl(await save(page, () => page.click('#download'), 'en-two-logos-stl', 20_000));
    check(s2.ok, `[en] PNG engraved + SVG raised, STL closed (${s2.tris} triangles)`);
    await page.close();
  }

  // ---------- DE: two labels (raised flat + engraved wrapped), STL + 3MF.
  {
    const page = await newPage('de-DE');
    await page.goto(`${base}/de/tools/add-text-to-stl.html`, { waitUntil: 'networkidle' });
    check(/Text auf STL hinzufügen/.test(await page.title()), `[de] title: ${await page.title()}`);
    await noRawKeys(page, 'de');
    await page.setInputFiles('#file', mug.file);
    await waitState(page, 'ready');
    await page.fill('#text', 'Oma');
    await page.dispatchEvent('#text', 'input');
    await seg(page, 'wrap', 'flat');
    await clickModel(page, 0.5, 0.42);
    await page.click('#add-label');
    check((await page.$$('.se-label')).length === 2, '[de] second label added');
    await page.fill('#text', '2026');
    await page.dispatchEvent('#text', 'input');
    await seg(page, 'mode', 'engrave');
    await seg(page, 'wrap', 'wrap');
    await clickModel(page, 0.5, 0.62);
    await waitGhost(page);
    await page.screenshot({ path: `${out}/de-two-labels.png` });
    await page.click('#apply');
    await waitState(page, 'applied');
    await page.locator('#stage').screenshot({ path: `${out}/de-result-stage.png` });
    check(/Beschriftungen2/.test(await page.textContent('#results')), `[de] result: ${await page.textContent('#results')}`);
    const s = readStl(await save(page, () => page.click('#download'), 'de-two-labels-stl', 50_000));
    check(s.ok, `[de] STL closed (${s.tris} triangles)`);
    await page.selectOption('#format', '3mf');
    const objs = read3mf(await save(page, () => page.click('#download'), 'de-two-labels-3mf', 20_000));
    check(objs.length === 2 && objs.every((o) => o.ok), `[de] 3MF: ${objs.map((o) => `${o.name} ${o.ok ? 'closed' : 'OPEN'}`).join(', ')}`);
    await page.close();
  }

  // ---------- Phone layout (FR): the 3D view comes first, then the settings.
  {
    const page = await newPage('fr-FR', { width: 390, height: 844 }, true);
    await page.goto(`${base}/tools/add-text-to-stl.html`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: `${out}/phone-empty.png` });
    await page.setInputFiles('#file', mug.file);
    await waitState(page, 'ready');
    const r = await page.locator('#stage canvas').boundingBox();
    await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
    await waitState(page, 'placed', 10000);
    check(true, '[phone] label placed with a tap');
    await waitGhost(page);
    const stageTop = (await page.locator('#stage').boundingBox()).y, panelTop = (await page.locator('.se-layout .tool-panel').boundingBox()).y;
    check(stageTop < panelTop, '[phone] 3D view above the settings');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0, `[phone] no horizontal scroll (${overflow} px)`);
    await page.screenshot({ path: `${out}/phone-placed.png` });
    await page.evaluate(() => document.querySelector('.se-layout .tool-panel').scrollIntoView());
    await page.screenshot({ path: `${out}/phone-panel.png` });
    await page.close();
  }

  // ---------- Privacy: nothing but this origin (and blob:/data:).
  const foreign = requests.filter((u) => /^https?:/.test(u) && new URL(u).host !== origin);
  check(foreign.length === 0, `no request to another host (${requests.length} requests${foreign.length ? ': ' + [...new Set(foreign.map((u) => new URL(u).host))].join(', ') : ''})`);
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  check(false, `exception: ${e.stack || e}`);
} finally {
  await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
