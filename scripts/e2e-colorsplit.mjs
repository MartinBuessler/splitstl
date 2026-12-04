// Colour split page, end to end in a real browser, on a local static build only (no API needed, never production):
//   npx vite build && npx vite preview --port 8795 --strictPort
//   node scripts/make-colorsplit-sample.mjs --test-dir dist-server/e2e-colorsplit && node scripts/e2e-colorsplit.mjs [http://localhost:8795]
// Sample GLB, OBJ + MTL + PNG (as files and as a ZIP), a missing texture, a coloured PLY, palette edits, the
// painted 3MF (zip, XML parsed by the browser, every triangle painted, colours = palette), FR/EN/DE texts.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';

const base = process.argv[2] || 'http://localhost:8795';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base)) throw new Error('local test server only');
const dir = 'dist-server/e2e-colorsplit';
mkdirSync(dir, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

/** Playwright's own Chromium, or the newest headless shell already installed when the expected build is missing. */
async function launch() {
  const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  try {
    return await chromium.launch({ args });
  } catch (e) {
    const root = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    if (!/Executable doesn't exist/.test(String(e)) || !existsSync(root)) throw e;
    for (const d of readdirSync(root).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse()) {
      const exe = join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (existsSync(exe)) return chromium.launch({ args, executablePath: exe });
    }
    throw e;
  }
}
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'en-GB', acceptDownloads: true });
// Everything stays local: no tunnel, no production, API answered here.
const events = [];
await ctx.route((u) => u.pathname === '/config.json', (r) => r.fulfill({ contentType: 'application/json', body: '{"apiBase":""}' }));
await ctx.route(/trycloudflare\.com|splitstl\.com|splitstl-app|googleapis|gstatic|firebase/, (r) => r.abort());
await ctx.route('**/api/**', (r) => {
  const p = new URL(r.request().url()).pathname;
  if (p === '/api/events') {
    events.push(r.request().postData() || '');
    return r.fulfill({ status: 204, body: '' });
  }
  if (p === '/api/health') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, authEnabled: false, paymentMode: 'free' }) });
  return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text()) && errors.push(m.text()));

/** Lab distance between two #RRGGBB colours. */
function lab(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const x = (0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.95047, y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], z = (0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const dE = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
const AMPHORA = { clay: '#C2652F', black: '#1B1714', cream: '#E8D6AE', red: '#7A2418' };

/** The slicers' paint string → filament states (TriangleSelector::deserialize). */
function states(code) {
  const nib = [...code].reverse().map((ch) => parseInt(ch, 16));
  let p = 0;
  const out = [];
  const read = () => {
    const c = nib[p++];
    if (c & 3) {
      for (let k = 0; k < 4; k++) read();
      return;
    }
    out.push((c & 12) === 12 ? nib[p++] + 3 : c >> 2);
  };
  read();
  if (p !== nib.length) throw new Error('bad paint string ' + code);
  return out;
}

const palette = () => page.$$eval('#palette .cs-row code', (els) => els.map((e) => e.textContent));
const waitPalette = async (n) => page.waitForFunction((n) => document.querySelectorAll('#palette .cs-row').length === n && document.querySelector('#status')?.hidden !== false, n, { timeout: 180000 });
const results = () => page.$$eval('#results dt, #results dd', (els) => els.map((e) => e.textContent).join(' | '));
const warnText = () => page.$eval('#cs-warn', (el) => (el.hidden ? '' : el.textContent));

/** Downloads the 3MF and checks it; returns its palette. */
async function get3mf(label, expect) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#download')]);
  const f = `${dir}/${label}-${d.suggestedFilename()}`;
  await d.saveAs(f);
  const files = unzipSync(new Uint8Array(readFileSync(f)));
  check(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/thumbnail.png'].every((k) => k in files), `${label}: 3MF ${d.suggestedFilename()} (${Math.round(readFileSync(f).length / 1024)} KB) has model, rels and thumbnail`);
  const xml = strFromU8(files['3D/3dmodel.model']);
  const parsed = await page.evaluate((x) => {
    const doc = new DOMParser().parseFromString(x, 'application/xml');
    if (doc.querySelector('parsererror')) return { error: doc.querySelector('parsererror').textContent.slice(0, 200) };
    const ns = 'http://schemas.slic3r.org/3mf/2017/06';
    const tris = [...doc.getElementsByTagName('triangle')];
    return {
      tris: tris.length,
      verts: doc.getElementsByTagName('vertex').length,
      codes: tris.map((t) => t.getAttribute('paint_color')),
      same: tris.every((t) => t.getAttribute('paint_color') === t.getAttributeNS(ns, 'mmu_segmentation')),
      bases: [...doc.getElementsByTagName('base')].map((b) => b.getAttribute('displaycolor')),
      unit: doc.documentElement.getAttribute('unit'),
    };
  }, xml);
  if (parsed.error) return check(false, `${label}: XML parse error ${parsed.error}`);
  const all = new Set();
  let bad = 0, split = 0;
  for (const c of parsed.codes) {
    if (!c) bad++;
    else {
      const s = states(c);
      if (s.length > 1) split++;
      s.forEach((x) => all.add(x));
    }
  }
  check(parsed.tris === expect.tris && !bad && parsed.same, `${label}: ${parsed.tris} triangles, every one painted, paint_color = slic3rpe:mmu_segmentation`);
  const k = expect.k;
  check([...all].every((x) => x >= 1 && x <= k) && all.size === k, `${label}: filaments used ${[...all].sort().join(',')} of ${k}; ${split} triangles painted in sub-triangles`);
  const shown = await palette();
  check(parsed.bases.length === k && parsed.bases.every((b, i) => b === shown[i] + 'FF') && parsed.unit === 'millimeter', `${label}: base materials = palette shown (${parsed.bases.join(' ')})`);
  for (const [n, v] of Object.entries(files)) if (n.endsWith('.png')) writeFileSync(`${dir}/${label}-thumb.png`, v);
  return { codes: parsed.codes, split };
}

try {
  // ---- English page, sample amphora.
  await page.goto(`${base}/en/tools/split-stl-by-color.html`, { waitUntil: 'networkidle' });
  check((await page.title()).startsWith('Split STL by color'), `EN title: ${await page.title()}`);
  check((await page.locator('.tool-seo details').count()) === 4, 'EN page: 4 FAQ entries');
  const ld = await page.$$eval('script[type="application/ld+json"]', (s) => s.map((x) => x.textContent).join(''));
  check(/"FAQPage"/.test(ld) && /"isAccessibleForFree":true/.test(ld), 'EN page: JSON-LD with the FAQ, free web application');
  await page.click('#sample');
  await waitPalette(4);
  let pal = await palette();
  const r1 = await results();
  console.log('  results:', r1);
  check(/Triangles \| 21[,.  ]?696/.test(r1) && /Closed solid \| yes/.test(r1) && /147/.test(r1), 'amphora: 21 696 triangles (pole slivers dropped), closed, 147 mm high (glTF metres → mm)');
  const want = Object.values(AMPHORA);
  check(want.every((c) => pal.some((p) => dE(c, p) < 10)), `amphora: 4 filaments found ${pal.join(' ')} ≈ clay, black, cream, red`);
  check(!(await warnText()), 'amphora: no warning');
  await page.waitForTimeout(1500);
  /** Share of the stage canvas covered by the model (the renderer clears to transparent). */
  const covered = () => page.$eval('#stage canvas', (c) => {
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0);
    const d = x.getImageData(0, 0, t.width, t.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n / (d.length / 4);
  });
  const cov = await covered();
  check(cov > 0.05, `preview draws the painted model (${(cov * 100).toFixed(0)} % of the stage)`);
  await page.screenshot({ path: `${dir}/amphora-en.png` });
  await page.locator('#stage').screenshot({ path: `${dir}/amphora-stage.png` });
  const a4 = await get3mf('amphora-4', { tris: 21696, k: 4 });
  check(a4.split > 500, `amphora: patterns painted inside triangles (${a4.split} triangles split)`);
  check(events.some((e) => /"tool"/.test(e) && /colorsplit/.test(e)), 'usage counted as colorsplit');

  // Original view and back.
  await page.click('#view button[data-value="orig"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}/amphora-original.png` });
  await page.click('#view button[data-value="paint"]');

  // Merge red into black: 3 filaments; then recolour filament 1.
  const iRed = pal.findIndex((p) => dE(p, AMPHORA.red) < 10), iBlack = pal.findIndex((p) => dE(p, AMPHORA.black) < 10);
  await page.locator('#palette .cs-row').nth(iRed).locator('select').selectOption(String(iBlack));
  await waitPalette(3);
  pal = await palette();
  check(pal.length === 3 && !pal.some((p) => dE(p, AMPHORA.red) < 10), `merge red into black: ${pal.join(' ')}`);
  await page.locator('#palette .cs-row').first().locator('input[type=color]').evaluate((el) => {
    el.value = '#ff0000';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  pal = await palette();
  check(pal[0] === '#FF0000', 'filament 1 recoloured to #FF0000');
  await get3mf('amphora-merged', { tris: 21696, k: 3 });

  // Two filaments, whole triangles.
  await page.selectOption('#colors', '2');
  await waitPalette(2);
  await page.selectOption('#detail', '0');
  await page.waitForTimeout(300);
  await waitPalette(2);
  const w2 = await get3mf('amphora-2-whole', { tris: 21696, k: 2 });
  check(w2.split === 0, 'whole triangles: no sub-triangles');

  // ---- OBJ + MTL + PNG (texture in a sub-folder of the MTL), then as a ZIP, then without its picture.
  const obj = [`${dir}/amphora.obj`, `${dir}/amphora.mtl`, `${dir}/amphora.png`];
  await page.goto(`${base}/en/tools/split-stl-by-color.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', obj);
  await waitPalette(4);
  pal = await palette();
  check(want.every((c) => pal.some((p) => dE(c, p) < 10)) && !(await warnText()), `OBJ + MTL + PNG: ${pal.join(' ')}, no warning`);
  check(/147/.test(await results()), 'OBJ (mm, Y up): 147 mm high');
  await get3mf('obj', { tris: 21696, k: 4 });
  writeFileSync(`${dir}/amphora-obj.zip`, zipSync({ 'amphora/amphora.obj': readFileSync(obj[0]), 'amphora/amphora.mtl': readFileSync(obj[1]), 'amphora/textures/amphora.png': readFileSync(obj[2]) }));
  await page.setInputFiles('#file', `${dir}/amphora-obj.zip`);
  await waitPalette(4);
  pal = await palette();
  check(want.every((c) => pal.some((p) => dE(c, p) < 10)), `ZIP of OBJ + MTL + PNG: ${pal.join(' ')}`);
  await page.setInputFiles('#file', [obj[0], obj[1]]);
  await page.waitForFunction(() => /amphora\.png/.test(document.querySelector('#cs-warn')?.textContent || ''), null, { timeout: 120000 });
  check(true, `OBJ without its picture: ${await warnText()}`);

  // ---- Vertex-coloured PLY (Z up).
  await page.setInputFiles('#file', `${dir}/amphora.ply`);
  await waitPalette(4);
  pal = await palette();
  const upZ = await page.getAttribute('#up button[data-value="z"]', 'aria-checked');
  check(upZ === 'true' && want.filter((c) => pal.some((p) => dE(c, p) < 14)).length >= 3, `PLY vertex colours, Z up: ${pal.join(' ')}`);
  await get3mf('ply', { tris: 21696, k: 4 });

  // ---- A file without colour, and a wrong file.
  writeFileSync(`${dir}/plain.obj`, 'v 0 0 0\nv 10 0 0\nv 0 10 0\nv 0 0 10\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n');
  await page.setInputFiles('#file', `${dir}/plain.obj`);
  await page.waitForFunction(() => /No colour/.test(document.querySelector('#cs-warn')?.textContent || ''), null, { timeout: 60000 });
  check(true, 'plain OBJ: "no colour" warning');
  writeFileSync(`${dir}/notes.txt`, 'hello');
  await page.setInputFiles('#file', `${dir}/notes.txt`);
  await page.waitForFunction(() => !document.querySelector('#msg')?.hidden, null, { timeout: 30000 });
  check(/GLB, glTF, OBJ or PLY/.test(await page.textContent('#msg')), `wrong file: ${await page.textContent('#msg')}`);

  // ---- French and German pages: titles, labels, no raw keys.
  for (const [path, title, label] of [['/tools/split-stl-by-color.html', 'Découper un STL par couleur', 'Filaments'], ['/de/tools/split-stl-by-color.html', 'STL nach Farben trennen', 'Filamente']]) {
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.click('#sample');
    await waitPalette(4);
    const raw = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => !e.children.length && /^(cs|tcs)\.[\w.]+$/.test((e.textContent || '').trim())).map((e) => e.textContent));
    check((await page.title()).startsWith(title) && (await page.textContent('label:has(#colors) span')) === label && !raw.length, `${path}: "${await page.title()}", labels translated${raw.length ? ', raw keys: ' + raw.join(' ') : ''}`);
    await page.screenshot({ path: `${dir}/amphora-${path.startsWith('/de') ? 'de' : 'fr'}.png` });
  }

  // ---- Hub and menu link to the tool.
  await page.goto(`${base}/en/tools/`, { waitUntil: 'networkidle' });
  check((await page.locator('a.tool-card[href="/en/tools/split-stl-by-color.html"]').count()) === 1, 'hub: tool card links to the page');
  check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' / ') : ''}`);
} catch (e) {
  check(false, String(e?.stack || e));
  await page.screenshot({ path: `${dir}/failure.png` }).catch(() => {});
}
await browser.close();
console.log(failed ? '\nSOME CHECKS FAILED' : '\nALL CHECKS PASSED');
process.exit(failed ? 1 : 0);
