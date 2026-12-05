// Lithophane maker, colour and light box, in a real browser (FR, EN, DE), on the built site only (no API needed):
//   npm run pages && npx vite build
//   node C:/…/static-serve.mjs dist 8804        (or any static server for dist/ that answers /api/* with 404)
//   PW_CHROMIUM=<chrome-headless-shell.exe> node scripts/e2e-litho-color.mjs http://127.0.0.1:8804
// Checks: every text translated; colour 3MF = one object with one closed part per filament (names, colours, slots
// for Bambu Studio / OrcaSlicer and PrusaSlicer); flat heart / frame STL closed; light box 3MF and ZIP with closed
// parts; no page error; no request to another host. Screenshots in dist-server/e2e-litho-color/.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://127.0.0.1:8804';
const origin = new URL(base);
const out = 'dist-server/e2e-litho-color';
mkdirSync(out, { recursive: true });
const PHOTO = 'public/hero/poster.jpg';
const PHOTO2 = 'public/showcase/david.webp';
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

/** Open and non-manifold edges of a triangle list (vertices welded by exact position). */
function closed(tris) {
  const ids = new Map();
  const id = (p) => {
    const k = `${p[0]},${p[1]},${p[2]}`;
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k);
  };
  const edges = new Map();
  for (const t of tris) {
    const v = t.map(id);
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const n of edges.values()) if (n !== 2) bad++;
  return { tris: tris.length, bad };
}

function stlTris(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint32(80, true);
  const tris = [];
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12;
    tris.push([0, 1, 2].map((k) => [0, 1, 2].map((c) => dv.getFloat32(o + k * 12 + c * 4, true))));
  }
  return tris;
}

/** The mesh objects of a 3MF: name, base material index and closedness. */
function threeMf(bytes) {
  const files = unzipSync(bytes);
  const model = strFromU8(files['3D/3dmodel.model']);
  const objects = [...model.matchAll(/<object id="(\d+)" type="model" name="([^"]*)"( pid="1" pindex="(\d+)")?><mesh>([\s\S]*?)<\/mesh>/g)].map((m) => {
    const v = [...m[5].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((x) => [+x[1], +x[2], +x[3]]);
    const t = [...m[5].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((x) => [v[+x[1]], v[+x[2]], v[+x[3]]]);
    return { id: m[1], name: m[2], pindex: m[4], ...closed(t) };
  });
  const components = [...model.matchAll(/<component objectid="(\d+)"\/>/g)].map((m) => m[1]);
  const items = [...model.matchAll(/<item objectid="(\d+)"/g)].length;
  const bases = [...model.matchAll(/<base name="([^"]+)" displaycolor="([^"]+)"\/>/g)].map((m) => `${m[1]} ${m[2]}`);
  const bambu = files['Metadata/model_settings.config'] ? strFromU8(files['Metadata/model_settings.config']) : '';
  const slots = [...bambu.matchAll(/<part id="(\d+)"[^>]*>\s*<metadata key="name" value="([^"]+)"\/>\s*<metadata key="extruder" value="(\d+)"\/>/g)].map((m) => `${m[2]}=${m[3]}`);
  const prusa = files['Metadata/Slic3r_PE_model.config'] ? strFromU8(files['Metadata/Slic3r_PE_model.config']) : '';
  return { objects, components, items, bases, slots, prusaVolumes: (prusa.match(/<volume /g) ?? []).length };
}

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const foreign = new Set();

async function session(lang, viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: lang === 'de' ? 'de-DE' : lang === 'en' ? 'en-GB' : 'fr-FR', acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${lang}] ${e}`));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['data:', 'blob:'].includes(u.protocol) && u.hostname !== origin.hostname && u.hostname !== 'localhost') foreign.add(u.host);
  });
  return { ctx, page };
}

async function save(page, click, tag) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), click()]);
  const f = `${out}/${tag}-${d.suggestedFilename()}`;
  await d.saveAs(f);
  return { f, name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync(f)), size: statSync(f).size };
}

/** No raw key, placeholder or empty label in the visible panel and page. */
async function texts(page, lang) {
  const raw = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('[data-i18n]')) {
      const txt = el.textContent.trim();
      if (!txt || /^(tl|tools|plans)\.[\w.]+$/.test(txt) || /\{\w+\}/.test(txt)) if (el.offsetParent !== null) bad.push(`${el.dataset.i18n}="${txt}"`);
    }
    const body = document.body.innerText;
    if (/\{(n|d|w|h|vw|vh|g|size|tris|light|width)\}/.test(body)) bad.push('placeholder in page');
    return bad;
  });
  check(raw.length === 0, `[${lang}] texts translated${raw.length ? ': ' + raw.slice(0, 8).join(', ') : ''}`);
}

const waitShape = (page, shape) => page.waitForSelector(`#out-size[data-shape="${shape}"]`, { timeout: 120000 });

try {
  for (const lang of ['fr', 'en', 'de']) {
    const { ctx, page } = await session(lang);
    const prefix = lang === 'fr' ? '' : `/${lang}`;
    await page.goto(`${base}${prefix}/tools/lithophane-maker.html`, { waitUntil: 'networkidle' });
    const h1 = (await page.textContent('h1'))?.trim();
    const faq = await page.locator('.tool-seo details').count();
    const q7 = (await page.locator('.tool-seo details summary').nth(6).textContent())?.trim();
    check(!!h1 && faq === 8 && !!q7, `[${lang}] page: "${h1}", ${faq} FAQ entries, q7 "${q7}"`);
    const ld = await page.evaluate(() => [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join(''));
    check((ld.match(/"@type":"Question"/g) ?? []).length === 8, `[${lang}] FAQ structured data has 8 questions`);

    // Flat colour lithophane.
    await page.setInputFiles('#file', PHOTO);
    await waitShape(page, 'flat');
    await page.check('#color');
    await waitShape(page, 'color-flat');
    const fil = (await page.textContent('#filaments'))?.replace(/\s+/g, ' ').trim();
    check(/1 · .*2 · Cyan.*3 · Magenta.*4 · /.test(fil ?? ''), `[${lang}] filament list: ${fil}`);
    const dl = (await page.textContent('#download'))?.trim();
    check(/3MF/.test(dl ?? ''), `[${lang}] download button: "${dl}" · ${await page.textContent('#out-size')}`);
    await texts(page, lang);
    await page.screenshot({ path: `${out}/${lang}-color-flat.png` });
    let s = await save(page, () => page.click('#download'), lang);
    let m = threeMf(s.bytes);
    check(
      m.objects.length === 4 && m.objects.every((o) => o.bad === 0 && o.tris > 0) && m.components.length === 4 && m.items === 1 && m.slots.join() === 'White=1,Cyan=2,Magenta=3,Yellow=4' && m.prusaVolumes === 4 && m.bases.length === 4,
      `[${lang}] colour 3MF ${s.name} (${Math.round(s.size / 1024)} KB): ${m.objects.map((o) => `${o.name} ${o.tris} tris, ${o.bad} bad edges`).join('; ')} · 1 object with ${m.components.length} parts · ${m.bases.join(', ')}`,
    );
    if (lang !== 'fr') {
      // Light box with two photos on four panels (they repeat), 3MF.
      await page.click('#shape button[data-value="box"]');
      await page.setInputFiles('#file', [PHOTO, PHOTO2]);
      await page.waitForFunction(() => document.querySelectorAll('#box-photos figure').length === 2, null, { timeout: 60000 });
      await waitShape(page, 'box');
      await texts(page, lang);
      await page.screenshot({ path: `${out}/${lang}-box.png` });
      s = await save(page, () => page.click('#download'), lang);
      m = threeMf(s.bytes);
      check(m.objects.length === 6 && m.objects.every((o) => o.bad === 0), `[${lang}] light box 3MF ${s.name}: ${m.objects.map((o) => `${o.name} (${o.bad} bad edges)`).join(', ')}`);
      await ctx.close();
      continue;
    }

    // FR: black layer, curved, cylinder lamp, framed flat outlines, light box in both formats, phone layout.
    await page.check('#black');
    await waitShape(page, 'color-flat');
    await page.waitForFunction(() => /5 ·/.test(document.querySelector('#filaments')?.textContent || ''), null, { timeout: 60000 });
    s = await save(page, () => page.click('#download'), lang);
    m = threeMf(s.bytes);
    check(m.objects.length === 5 && m.objects.every((o) => o.bad === 0) && m.slots.at(-1) === 'Black=5', `[fr] CMYK 3MF: ${m.objects.map((o) => o.name).join(', ')}, all closed`);
    await page.uncheck('#black');
    await page.click('#shape button[data-value="curved"]');
    await waitShape(page, 'color-curved');
    await page.screenshot({ path: `${out}/fr-color-curved.png` });
    s = await save(page, () => page.click('#download'), lang);
    m = threeMf(s.bytes);
    check(m.objects.length === 4 && m.objects.every((o) => o.bad === 0), `[fr] curved colour 3MF: ${m.objects.map((o) => `${o.name} ${o.tris}`).join(', ')}, all closed`);
    await page.click('#shape button[data-value="cylinder"]');
    await page.fill('#width', '180');
    await page.dispatchEvent('#width', 'change');
    await page.selectOption('#lamp-base', 'recess');
    await waitShape(page, 'color-cylinder-lamp');
    await page.screenshot({ path: `${out}/fr-color-lamp.png` });
    s = await save(page, () => page.click('#download'), lang);
    m = threeMf(s.bytes);
    check(m.objects.length === 5 && m.objects.every((o) => o.bad === 0) && m.slots.at(-1) === 'Base=1', `[fr] colour lamp 3MF: ${m.objects.map((o) => o.name).join(', ')} (${m.slots.join(' ')}), all closed`);
    await page.selectOption('#lamp-base', 'none');
    await page.fill('#width', '100');
    await page.dispatchEvent('#width', 'change');
    await page.uncheck('#color');
    await page.click('#shape button[data-value="flat"]');
    for (const ol of ['heart', 'frame']) {
      await page.click(`#flat-outline button[data-value="${ol}"]`);
      await waitShape(page, `flat-${ol}`);
      check(await page.isHidden('#color-opts'), `[fr] ${ol}: colour option hidden`);
      if (ol === 'heart') await page.screenshot({ path: `${out}/fr-flat-heart.png` });
      s = await save(page, () => page.click('#download'), lang);
      const c = closed(stlTris(s.bytes));
      check(c.bad === 0 && c.tris > 1000, `[fr] flat ${ol} STL ${s.name}: ${c.tris} tris, ${c.bad} bad edges`);
    }
    await page.click('#flat-outline button[data-value="rect"]');

    await page.click('#shape button[data-value="box"]');
    await page.setInputFiles('#file', [PHOTO, PHOTO2]);
    await page.waitForFunction(() => document.querySelectorAll('#box-photos figure').length === 2, null, { timeout: 60000 });
    await waitShape(page, 'box');
    const hint = await page.textContent('#box-photos-hint');
    const info = await page.textContent('#box-info');
    check(/répètent/.test(hint ?? '') && /Panneaux de/.test(info ?? ''), `[fr] light box: "${hint}" · ${info} · ${await page.textContent('#out-size')}`);
    await texts(page, 'fr');
    await page.screenshot({ path: `${out}/fr-box.png` });
    s = await save(page, () => page.click('#download'), 'fr');
    m = threeMf(s.bytes);
    check(m.objects.length === 6 && m.objects.every((o) => o.bad === 0) && m.items === 6, `[fr] light box 3MF ${s.name}: ${m.objects.map((o) => `${o.name} ${o.tris}`).join(', ')}, ${m.items} build items, all closed`);
    await page.selectOption('#box-format', 'zip');
    s = await save(page, () => page.click('#download'), 'fr');
    const zip = unzipSync(s.bytes);
    const stls = Object.keys(zip).filter((k) => k.endsWith('.stl'));
    const bad = stls.map((k) => [k, closed(stlTris(zip[k]))]).filter(([, c]) => c.bad > 0);
    const readme = Object.keys(zip).find((k) => k.endsWith('README.txt'));
    check(stls.length === 6 && bad.length === 0 && !!readme && /Montage/.test(strFromU8(zip[readme])), `[fr] light box ZIP ${s.name}: ${stls.map((k) => k.split('/').pop()).join(', ')} + README, all closed`);
    // One photo only, removed with ×: the panel count drops to one photo panel.
    await page.click('#box-photos figure:nth-child(2) .x');
    await page.waitForFunction(() => document.querySelectorAll('#box-photos figure').length === 1, null, { timeout: 30000 });
    await page.selectOption('#panels', '1');
    await page.waitForTimeout(1500);
    check(!/répètent/.test((await page.textContent('#box-photos-hint')) ?? ''), `[fr] one photo on one panel: "${await page.textContent('#box-photos-hint')}"`);
    await ctx.close();

    // Phone: no horizontal scroll, colour options and the six shapes fit.
    const phone = await session('fr', { width: 390, height: 844 });
    await phone.page.goto(`${base}/tools/lithophane-maker.html`, { waitUntil: 'networkidle' });
    await phone.page.setInputFiles('#file', PHOTO);
    await waitShape(phone.page, 'flat');
    await phone.page.check('#color');
    await waitShape(phone.page, 'color-flat');
    const over = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(over <= 1, `[phone] no horizontal scroll (${over}px)`);
    await phone.page.screenshot({ path: `${out}/phone-color.png`, fullPage: true });
    await phone.page.click('#shape button[data-value="box"]');
    await waitShape(phone.page, 'box');
    await phone.page.screenshot({ path: `${out}/phone-box.png`, fullPage: true });
    await phone.ctx.close();
  }
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  check(foreign.size === 0, `no request to another host${foreign.size ? ': ' + [...foreign].join(', ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
