// Renders the tool pictures (public/thumbs/*.webp) from the real tools, museum edition: public-domain SMK sculptures
// and paintings run through the tools themselves, on a light warm-grey stage (#f4f3ef).
// Local free-mode server on port 8791 (docs/OPERATIONS.md: VRAM_GUARD=false; CAD and hollowing run for real on the CPU).
// CPU only (SwiftShader, WebGPU hidden so the depth model runs on WebAssembly). Never point it at splitstl.com.
//   node scripts/render-tool-thumbs.mjs [names…] && <venv python> scripts/make-thumbs.py [names…]
// Inputs (node_modules/.cache/museum-stl/, fetched by scripts/museum/thumbs-inputs.mjs): the SMK "small" STLs of
// Venus de Milo (KAS434), Apollo Belvedere (KAS353), Head of David (KAS2232), Nefertiti (DEP439), Socrates (KAS635),
// the TRELLIS.2 reconstruction of the David (public/museum/recon-model.stl.gz) and two SMK paintings
// (Købke KMS1767 for the lithophane, Hammershøi KMS3352 for the relief).
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const base = process.env.THUMB_BASE || 'http://localhost:8791';
const IN = 'node_modules/.cache/museum-stl';
const out = 'node_modules/.cache/thumb-renders';
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const want = (n) => !only.length || only.includes(n);
const STAGE_BG = '#f4f3ef';
const stl = (id) => `${IN}/${id}.stl`;
if (!existsSync(stl('KAS434'))) throw new Error('inputs missing: node scripts/museum/thumbs-inputs.mjs');

// A few tool scripts still carry colours of the old identity; the pictures use the museum palette
// (same geometry, only the material colour of the preview changes).
const RECOLOUR = { '#3d7be0': '#3b5f8f', '#e8742f': '#b9ab8f', '#22a06b': '#5f7f6b', '#f25a1d': '#b0894f' };

// PW_CHROMIUM: a Chromium already on disk when the one matching this Playwright version is missing.
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebGPU'], executablePath: process.env.PW_CHROMIUM || undefined });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2, locale: 'en-GB' });
await ctx.addInitScript(() => { try { delete Navigator.prototype.gpu; } catch {} });
// Keep every API call on the local server (dist/config.json may hold the live tunnel after a deploy build), never
// reach production, and no visit counts even locally.
await ctx.route((u) => u.origin === new URL(base).origin && u.pathname === '/config.json', (r) => r.fulfill({ contentType: 'application/json', body: '{"apiBase":""}' }));
await ctx.route(/trycloudflare\.com|splitstl\.com|splitstl-app/, (r) => r.abort());
await ctx.route('**/api/events**', (r) => r.fulfill({ status: 204, body: '' }));
await ctx.route('**/assets/*.js', async (r) => {
  const res = await r.fetch();
  let body = await res.text();
  for (const [a, b] of Object.entries(RECOLOUR)) body = body.split(a).join(b).split(a.toUpperCase()).join(b);
  r.fulfill({ response: res, body });
});
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
const style = (css) => page.addStyleTag({ content: css });
const stageBg = () => style(`#stage,#stage canvas{background:${STAGE_BG}!important;background-image:none!important}`);
const clean = () => style('.stage-badge,.empty,.light-preview,.i3d-example,.topbar,#stage-toolbar,#summary,#parts-drawer,.tooltip,.mv-hint{visibility:hidden!important}');
const shot = async (name, wait = 1500) => {
  await clean();
  await stageBg();
  await page.waitForTimeout(wait);
  await page.locator('#stage').screenshot({ path: `${out}/${name}.png` });
  console.log('rendered', name);
};
const set = async (sel, v, ev = 'change') => {
  await page.fill(sel, String(v));
  await page.dispatchEvent(sel, ev);
};
const tool = (slug) => page.goto(`${base}/en/tools/${slug}.html`, { waitUntil: 'networkidle' });

// --- Editor: a statue split for a small printer (grid, then natural joints), exploded.
const explode = (v) => page.evaluate((v) => { const e = document.querySelector('#explode'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#recenter').click(); }, v);
async function editorSplit(name, file, scalePct, mode, printer = 'bambu-a1mini', exp = '0.5') {
  await page.goto(`${base}/app.html?printer=${printer}${mode === 'natural' ? '&mode=natural' : ''}`, { waitUntil: 'networkidle' });
  await stageBg();
  await page.setInputFiles('#file-input', file);
  await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
  if (scalePct) await set('#scale-pct', scalePct);
  await page.waitForTimeout(800);
  if (mode === 'natural' && !(await page.locator('#cut-mode button[data-value="natural"][aria-checked="true"], #cut-mode button[data-value="natural"][aria-pressed="true"]').count())) {
    await page.click('#cut-mode button[data-value="natural"]');
  }
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => !document.querySelector('#progress:not([hidden])'), null, { timeout: 300000 }).catch(() => {});
  await page.waitForTimeout(8000);
  for (const id of ['show-planes', 'show-bed']) if (await page.isChecked('#' + id)) await page.click('#' + id);
  await explode(exp);
  console.log(name, 'parts:', await page.textContent('#sum-parts'));
  await shot(name, 2500);
}

if (want('split')) await editorSplit('split', stl('KAS434'), 420, 'grid');
if (want('natural')) await editorSplit('natural', stl('KAS353'), 420, 'natural');

// --- STL viewer (mini viewer, stone): a model on the bed of a printer.
async function viewerShot(name, file, printer = 'bambu-p1s') {
  await tool('stl-viewer');
  await page.selectOption('#printer', printer);
  await page.setInputFiles('#file', file);
  await page.waitForFunction(() => document.querySelector('#results')?.textContent?.includes('mm'), null, { timeout: 120000 });
  await shot(name, 2500);
}
/** A binary STL scaled so its height is `h` mm (the SMK scans come at life size). */
function scaled(src, h) {
  const b = Buffer.from(readFileSync(src));
  const n = b.readUInt32LE(80);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) for (let v = 0; v < 3; v++) { const z = b.readFloatLE(84 + i * 50 + 12 + v * 12 + 8); lo = Math.min(lo, z); hi = Math.max(hi, z); }
  const k = h / (hi - lo);
  for (let i = 0; i < n; i++) for (let j = 0; j < 9; j++) { const o = 84 + i * 50 + 12 + j * 4; b.writeFloatLE(b.readFloatLE(o) * k, o); }
  const dst = `${out}/${src.split('/').pop().replace('.stl', '')}-${h}mm.stl`;
  writeFileSync(dst, b);
  return dst;
}
if (want('viewer')) await viewerShot('viewer', scaled(stl('DEP439'), 250), 'bambu-p1s');
/** Turns the camera around the vertical axis by dragging on the stage (OrbitControls). */
async function orbit(dx, dy = 0) {
  const b = await page.locator('#stage canvas').boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(x + (dx * i) / 20, y + (dy * i) / 20);
  await page.mouse.up();
  await page.waitForTimeout(1500);
}
/** The STL converter's preview: the same stone mini viewer, without a printer bed. */
async function modelShot(name, file, drag = 0) {
  await tool('stl-converter');
  await page.setInputFiles('#file', file);
  await page.waitForFunction(() => document.querySelector('#stage canvas') && !document.querySelector('#empty:not([hidden])'), null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(5000);
  if (drag) await orbit(drag, Number(process.env.DY ?? -50));
  await shot(name, 2500);
}
// image -> 3D: the TRELLIS.2 reconstruction of the SMK Head of David (public/museum/recon-model.stl.gz).
if (want('image3d')) {
  const f = `${out}/recon-david.stl`;
  writeFileSync(f, gunzipSync(readFileSync('public/museum/recon-model.stl.gz')));
  await modelShot('image3d-result', f, Number(process.env.DRAG ?? 130));
}
// photo scan: the real gpu/scan.py result of 40 photos of the AliceVision Buddha dataset (CC BY 4.0), the page example (rendered with DY=-20).
if (want('scan')) {
  const f = `${out}/scan-buddha.stl`;
  writeFileSync(f, gunzipSync(readFileSync('public/showcase/scan-buddha-preview.stl.gz')));
  await modelShot('scan-result', f, Number(process.env.DRAG_SCAN ?? 420));
}
// text -> 3D: no text -> 3D run without the GPU, so its picture is the same AI model (TRELLIS.2 reconstruction of the
// SMK Head of David) seen from the front, alone; no prompt card is shown (none produced this model).
if (want('text3d')) {
  const f = `${out}/recon-david.stl`;
  writeFileSync(f, gunzipSync(readFileSync('public/museum/recon-model.stl.gz')));
  await modelShot('text3d-result', f, Number(process.env.DRAG3 ?? 40));
}

// --- Gift figurine: the Socrates herm on a plinth with its name.
if (want('gift')) {
  await tool('gift-figurine');
  await page.waitForFunction(() => /mm/.test(document.querySelector('#gift-size')?.textContent || ''), null, { timeout: 60000 });
  await page.setInputFiles('#own-stl', stl('KAS635'));
  await page.click('#base-shape button[data-value="rect"]');
  await set('#base-margin', 4);
  await set('#gift-text', 12);
  await page.selectOption('#gift-font', 'BebasNeue-Regular.ttf').catch(() => {});
  await page.dispatchEvent('#gift-font', 'change').catch(() => {});
  await page.fill('#gift-name', 'SOCRATES');
  await page.dispatchEvent('#gift-name', 'input');
  await page.waitForTimeout(12000);
  await shot('gift', 2500);
}

// --- Resin hollowing: the Head of David, hollowed, cut view.
if (want('hollow')) {
  await tool('resin-hollowing');
  await page.setInputFiles('#file', stl('KAS2232'));
  await page.waitForFunction(() => !document.querySelector('#run')?.disabled, null, { timeout: 60000 });
  await page.click('#run');
  await page.waitForSelector('#result:not([hidden])', { timeout: 900000 });
  await page.waitForTimeout(3000);
  await shot('hollow', 2500);
}

// --- Print cost (Kiri:Moto in the browser): the Venus de Milo.
if (want('quote')) {
  await tool('print-quote');
  await page.setInputFiles('#file', stl('KAS434'));
  await page.waitForSelector('#result:not([hidden])', { timeout: 600000 });
  await shot('quote', 2500);
}

// --- Lithophane: Købke, "Julius Eckersberg as a boy" (SMK KMS1767), curved panel; plus its backlit view.
if (want('lithophane')) {
  await tool('lithophane-maker');
  await page.selectOption('#detail', '0.25');
  await page.setInputFiles('#file', `${IN}/kobke-litho.png`);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  await page.locator('#light-canvas').screenshot({ path: `${out}/lithophane-light.png` }).catch((e) => console.log('light', String(e)));
  await page.click('#shape button[data-value="curved"]');
  await page.waitForFunction(() => /°|Ø|R\s?=|mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 120000 });
  await page.waitForTimeout(5000);
  await shot('lithophane', 2500);
}

// --- Photo relief: Hammershøi, "Ida Hammershøi with a tea cup" (SMK KMS3352), depth from Depth Anything (CPU, WebAssembly).
// (RELIEF_IMG=colosseum gives Eckersberg KMS1776, flatter.)
if (want('relief')) {
  await tool('photo-relief');
  await set('#relief', Number(process.env.RELIEF ?? 16));
  await set('#frame', 2.5);
  await page.evaluate(() => { const e = document.querySelector('#flat'); e.value = '0'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#shape button[data-value="rect"]');
  await page.setInputFiles('#file', `${IN}/${process.env.RELIEF_IMG ?? "ida"}.png`);
  await page.waitForSelector('#download:not([disabled])', { timeout: 900000 });
  await page.waitForTimeout(4000);
  await orbit(Number(process.env.RDX ?? 50), Number(process.env.RDY ?? 50));
  await shot('relief', 2500);
}

// --- 3D text: a museum label plaque.
if (want('text')) {
  await tool('3d-text-generator');
  await page.waitForFunction(() => /mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 30000 });
  await page.fill('#text', 'VENUS DE MILO');
  await page.dispatchEvent('#text', 'input');
  await page.waitForTimeout(1500);
  await page.selectOption('#font', 'BebasNeue-Regular.ttf');
  await page.dispatchEvent('#font', 'change');
  await page.waitForTimeout(1500);
  await page.click('#style button[data-value="plate"]');
  await page.waitForTimeout(800);
  await set('#pad', 7);
  await page.waitForTimeout(4500);
  await orbit(Number(process.env.TDX ?? 30), Number(process.env.TDY ?? 75));
  await shot('text');
}

// --- Parametric parts (build123d on the CPU): an L-bracket with a centre gusset, the kind that holds a display shelf.
if (want('parts')) {
  await tool('parametric-parts');
  await page.click('#gen-list button[data-kind="bracket"]');
  await page.waitForTimeout(500);
  await page.selectOption('[data-key="gusset"]', 'center');
  await set('[data-key="countersink"]', '', 'change').catch(() => {});
  if (!(await page.isChecked('[data-key="countersink"]'))) await page.click('[data-key="countersink"]');
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 300000 });
  await shot('parts', 3000);
}

if (want('gridfinity')) {
  await tool('gridfinity-generator');
  await set('#gx', 3);
  await set('#gy', 2);
  await set('#div-x', 2);
  await set('#div-y', 1);
  await set('#labels', 'Brushes, Chisels, Pins, Magnets, Glue, Wax', 'input');
  await page.waitForTimeout(5000);
  await shot('gridfinity');
}

// --- Logo to 3D: the lab's own portico mark (scripts/partials.mjs ICON), traced and extruded.
if (want('logo')) {
  const png = `${out}/portico-logo.png`;
  const { ICON } = await import('./partials.mjs');
  const p2 = await ctx.newPage();
  await p2.setViewportSize({ width: 600, height: 600 });
  await p2.setContent(`<body style="margin:0;background:#fff;display:grid;place-items:center;height:600px"><div style="width:520px;height:520px">${ICON.replace('var(--accent)', '#1d3f72').replace('<svg ', '<svg width="520" height="520" ')}</div></body>`);
  await p2.screenshot({ path: png });
  await p2.close();
  await tool('logo-to-3d');
  await page.setInputFiles('#file', png);
  await page.waitForFunction(() => /:\s*\d/.test(document.querySelector('#trace-status')?.textContent || ''), null, { timeout: 120000 });
  await set('#layer', 1.5);
  await page.waitForTimeout(4000);
  await shot('logo');
}

if (want('tolerance')) {
  await tool('tolerance-test');
  await page.waitForFunction(() => document.querySelectorAll('#results dt').length > 3, null, { timeout: 30000 });
  await page.click('#shape button[data-value="hex"]');
  await page.waitForTimeout(3000);
  await shot('tolerance');
}

// --- Surface texture: a turned vase (an amphora-like profile, written here as an STL), knurled all round with the
// cylindrical projection; bed face and lip kept smooth.
if (want('texture')) {
  const vase = `${out}/texture-vase.stl`;
  const n = 160, rings = 120, H = 100;
  const r = (z) => 16 + 22 * Math.exp(-(((z - 40) / 28) ** 2)) + 4 * Math.exp(-(((z - H) / 6) ** 2));
  const p = (i, k) => {
    const z = (k / rings) * H, a = (2 * Math.PI * i) / n;
    return [r(z) * Math.cos(a), r(z) * Math.sin(a), z];
  };
  const tris = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < rings; k++) tris.push([p(i, k), p(i + 1, k), p(i + 1, k + 1)], [p(i, k), p(i + 1, k + 1), p(i, k + 1)]);
    tris.push([[0, 0, 0], p(i + 1, 0), p(i, 0)], [[0, 0, H], p(i, rings), p(i + 1, rings)]);
  }
  const b = Buffer.alloc(84 + tris.length * 50);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, j) => t.flat().forEach((v, q) => b.writeFloatLE(v, 84 + j * 50 + 12 + q * 4)));
  writeFileSync(vase, b);
  await tool('stl-surface-texture');
  await page.setInputFiles('#file', vase);
  await page.waitForFunction(() => /·/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 120000 });
  await page.selectOption('#projection', 'cylinder');
  await set('#scale', 6);
  await set('#depth', 1.2);
  await page.check('#flat-top');
  await page.waitForTimeout(1200);
  await page.waitForFunction(() => /·/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 120000 });
  await shot('texture', 2500);
}

// --- QR code plate: the page's Wi-Fi plate, code raised in a second colour, caption and Wi-Fi icon below.
if (want('qrcode')) {
  await tool('3d-qr-code-generator');
  await page.waitForFunction(() => !document.querySelector('#download')?.disabled, null, { timeout: 60000 });
  await set('#wifi-ssid', 'Museum guests', 'input');
  await page.waitForTimeout(3000);
  await shot('qrcode');
}

// --- G-code viewer: the page's own example (an amphora) shown up to its widest layer, coloured by feature.
if (want('gcode')) {
  await page.goto(`${base}/en/tools/gcode-viewer.html?nobed`, { waitUntil: 'networkidle' });
  await page.click('#sample');
  await page.waitForFunction(() => document.querySelector('#r-layers')?.textContent?.trim() === '160', null, { timeout: 60000 });
  await page.uncheck('#dim');
  await page.$eval('#hi', (el) => {
    el.value = '92';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(1500);
  await orbit(-60, 20);
  await shot('gcode');
}

// --- OpenSCAD customizer: the plant pot sample, twisted, with its saucer (works on a static build of the site too).
if (want('openscad')) {
  await page.goto(`${base}/en/tools/openscad-customizer.html?sample=pot`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.osState === 'ok', null, { timeout: 180000 });
  await page.locator('#params input[type=range][data-p="twist"]').fill('60');
  await page.waitForFunction(() => !document.documentElement.dataset.osPending && document.documentElement.dataset.osState === 'ok', null, { timeout: 180000 });
  await shot('openscad', 2500);
}

await browser.close();
