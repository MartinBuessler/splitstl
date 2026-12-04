// New tools on the free-mode test server (no account, no payment): photo relief, gift base on your own STL,
// natural-joint split in the editor, German pages, guides, printer pages and the contact form.
//   PORT=8791 DATA_DIR=data-test2 AUTH_ENABLED=false PAYMENT_MODE=free ALLOWED_ORIGINS=http://localhost:8791 node dist-server/server/index.mjs
//   node scripts/e2e-new-tools.mjs
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://localhost:8791';
const out = 'dist-server/e2e-new-tools';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const save = async (click, name, min = 500) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), click()]);
  const f = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(f);
  check(statSync(f).size > min, `${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
  return f;
};

try {
  // 1. Photo relief: depth estimated in the browser, then a plaque, an oval and a two-colour 3MF.
  await page.goto(`${base}/tools/photo-relief.html`, { waitUntil: 'networkidle' });
  check((await page.title()).includes('Relief photo'), `relief page title: ${await page.title()}`);
  await page.setInputFiles('#file', 'public/hero/poster.jpg');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 240000 });
  check(true, `relief computed: ${await page.textContent('#out-size')}`);
  await save(() => page.click('#download'), 'relief plaque STL', 100_000);
  await page.click('#shape button[data-value="oval"]');
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await page.selectOption('#format', '3mf');
  await page.waitForTimeout(2500);
  const f3 = await save(() => page.click('#download'), 'relief oval two-colour 3MF', 50_000);
  const model = strFromU8(unzipSync(new Uint8Array(readFileSync(f3)))['3D/3dmodel.model']);
  check((model.match(/<object /g) || []).length === 2, `relief 3MF has two bodies (base + relief)`);
  await page.screenshot({ path: `${out}/relief.png` });

  // 2. Gift figurine page: the example on a base, then your own STL with a name, STL and 3-colour 3MF.
  await page.goto(`${base}/tools/gift-figurine.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#gift-size')?.textContent || ''), null, { timeout: 60000 });
  check(true, `gift example on a base: ${await page.textContent('#gift-size')}`);
  await page.setInputFiles('#own-stl', 'examples-src/converted/figurine-clay-explorer.stl');
  await page.fill('#gift-name', 'Léo');
  await page.waitForTimeout(800);
  await page.waitForFunction(() => !document.querySelector('#gift-stl')?.disabled, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await save(() => page.click('#gift-stl'), 'gift STL (one solid)', 100_000);
  const g3 = await save(() => page.click('#gift-3mf'), 'gift 3MF (base, figure, name)', 50_000);
  const gm = strFromU8(unzipSync(new Uint8Array(readFileSync(g3)))['3D/3dmodel.model']);
  check((gm.match(/<object /g) || []).length === 3, 'gift 3MF has three bodies');
  await page.screenshot({ path: `${out}/gift.png` });

  // 3. Editor: natural-joint split from a toolbox link, exported in free mode.
  await page.goto(`${base}/app.html?mode=natural&printer=bambu-a1mini`, { waitUntil: 'networkidle' });
  check((await page.getAttribute('#cut-mode button[data-value="natural"]', 'aria-checked')) === 'true', 'editor opens in natural-joint mode');
  check((await page.inputValue('#printer')) === 'bambu-a1mini', 'printer preset from the URL');
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  const parts = Number(await page.textContent('#sum-parts'));
  check(parts > 1, `natural split preview: ${parts} parts`);
  check(await page.isHidden('#grid-controls'), 'grid controls hidden in natural mode');
  await page.screenshot({ path: `${out}/natural.png` });
  await page.click('#export-btn');
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 180000 });
  const zip = await save(() => page.click('#dl-zip'), 'natural split ZIP', 100_000);
  const files = unzipSync(new Uint8Array(readFileSync(zip)));
  const entry = (name) => files[Object.keys(files).find((k) => k.endsWith('/' + name))];
  const readme = strFromU8(entry('README.txt'));
  const assembly = JSON.parse(strFromU8(entry('assembly.json')));
  check(/Natural-joint split/.test(readme) && assembly.mode === 'natural' && assembly.joints?.length >= 1, `README and assembly.json describe ${assembly.joints?.length} joints`);
  check(/Assemblez P\d+ \+ P\d+/.test(strFromU8(entry('assembly.html'))), 'assembly guide lists the joints');

  // 4. German pages, guides and printer pages.
  await page.goto(`${base}/de/`, { waitUntil: 'networkidle' });
  check((await page.getAttribute('html', 'lang')) === 'de' && (await page.locator('.lang-toggle button').count()) === 3, 'German home page with FR/EN/DE toggle');
  const body = await page.textContent('body');
  check(!/\{[a-zA-Z]+\}/.test(body), 'no raw placeholders on the German home page');
  await page.goto(`${base}/de/tools/`, { waitUntil: 'networkidle' });
  check((await page.locator('.tool-card').count()) >= 13 && !(await page.locator('.tool-card.soon').count()), 'German tool hub: every card is a real tool');
  await page.goto(`${base}/printers/bambu-lab-a1-mini.html`, { waitUntil: 'networkidle' });
  await page.fill('.printer-calc input[data-dim="2"]', '900');
  await page.dispatchEvent('.printer-calc input[data-dim="2"]', 'input');
  check(/pièce/.test(await page.textContent('.printer-calc [data-result]')), `printer page calculator: ${await page.textContent('.printer-calc [data-result]')}`);
  check((await page.getAttribute('.content-page a.btn-primary', 'href')) === '/app.html?printer=bambu-a1mini', 'printer page opens the editor with its preset');
  await page.goto(`${base}/de/guides/split-stl-bambu-studio.html`, { waitUntil: 'networkidle' });
  check((await page.getAttribute('html', 'lang')) === 'de' && (await page.locator('.content-page section').count()) >= 4, 'German guide renders');
  await page.click('.lang-toggle button[data-lang="en"]');
  await page.waitForURL(/\/en\/guides\/split-stl-bambu-studio\.html/);
  check(true, 'language toggle keeps the same guide');

  // 5. Contact form.
  await page.goto(`${base}/about.html`, { waitUntil: 'networkidle' });
  await page.fill('#contact-form input[name="email"]', 'maker@example.com');
  await page.fill('#contact-form textarea[name="message"]', 'Bonjour, est-ce que la découpe aux articulations marche pour un casque ?');
  await page.click('#contact-form button[type="submit"]');
  await page.waitForSelector('#contact-status:not([hidden])', { timeout: 15000 });
  check(/Merci/.test(await page.textContent('#contact-status')), `contact form: ${await page.textContent('#contact-status')}`);
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
