// Free tools in a real browser: every page (FR + EN) loads without errors, each tool produces a file.
//   PORT=8791 DATA_DIR=data-test2 PAYMENT_MODE=free AUTH_ENABLED=false node dist-server/server/index.mjs   (serves dist/)
//   node scripts/e2e-tools.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync, statSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8791';
const out = 'dist-server/e2e-tools';
mkdirSync(out, { recursive: true });
const STL = 'dist-server/zipcheck/sample-knot_P01.stl';
const IMG = 'public/hero/poster.jpg';
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
const errors = [];
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`${page.url()}: ${e}`));

async function dl(click, name) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]);
  const file = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(file);
  const size = statSync(file).size;
  check(size > 200, `${name}: downloaded ${d.suggestedFilename()} (${(size / 1024).toFixed(0)} KB)`);
}

try {
  // Every page, both languages, has its translated title and h1.
  for (const p of ['index', 'stl-viewer', 'stl-converter', 'lithophane-maker', '3d-text-generator', 'tolerance-test', '3d-print-calculators']) {
    for (const lang of ['', '/en']) {
      await page.goto(`${base}${lang}/tools/${p === 'index' ? '' : p + '.html'}`, { waitUntil: 'networkidle' });
      const h1 = (await page.textContent('h1'))?.trim();
      const title = await page.title();
      const prices = await page.textContent('.pro-prices');
      check(!!h1 && title.includes('SplitSTL') && /4,99|4\.99/.test(prices || ''), `${lang || '/fr'} ${p}: "${h1}" · ${prices?.replace(/\s+/g, ' ').trim()}`);
    }
  }
  await page.goto(`${base}/tools/`, { waitUntil: 'networkidle' });
  check((await page.locator('.tool-card').count()) >= 10, `hub lists ${await page.locator('.tool-card').count()} tools`);

  // Viewer.
  await page.goto(`${base}/tools/stl-viewer.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', STL);
  await page.waitForFunction(() => document.querySelector('#results')?.textContent?.includes('mm'), null, { timeout: 30000 });
  const res = await page.textContent('#results');
  check(/cm³/.test(res) && /g/.test(res), `viewer: ${res.replace(/\s+/g, ' ').slice(0, 160)}`);
  check((await page.locator('#fit-list span').count()) > 10, `viewer lists printers (${await page.locator('#fit-list span:not(.no)').count()} fit)`);
  await page.screenshot({ path: `${out}/viewer.png` });

  // Converter: target size 120 mm, OBJ and 3MF.
  await page.goto(`${base}/tools/stl-converter.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', STL);
  await page.click('#size-mode button[data-value="target"]');
  await page.fill('#target', '120');
  await page.dispatchEvent('#target', 'change');
  await page.waitForFunction(() => /120/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 10000 });
  check(true, `converter: ${await page.textContent('#out-size')}`);
  for (const f of ['obj', '3mf', 'glb', 'stl-ascii']) {
    await page.selectOption('#format', f);
    await dl(() => page.click('#download'), `converter ${f}`);
  }

  // Lithophane: flat then cylinder.
  await page.goto(`${base}/tools/lithophane-maker.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', IMG);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  check(!(await page.isHidden('#light')), `lithophane flat: ${await page.textContent('#out-size')} · backlit preview shown`);
  await page.click('#shape button[data-value="cylinder"]');
  await page.waitForFunction(() => /Ø/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await page.screenshot({ path: `${out}/lithophane.png` });
  await dl(() => page.click('#download'), 'lithophane cylinder STL');
  await page.selectOption('#lamp-base', 'recess');
  await page.waitForSelector('#out-size[data-shape="lamp"]', { timeout: 60000 });
  await dl(() => page.click('#download'), `lithophane lamp with base: ${await page.textContent('#out-size')}`);
  for (const outline of ['circle', 'heart', 'star']) {
    await page.click('#shape button[data-value="ornament"]');
    await page.click(`#outline button[data-value="${outline}"]`);
    await page.waitForSelector(`#out-size[data-shape="ornament-${outline}"]`, { timeout: 60000 });
    await dl(() => page.click('#download'), `lithophane ornament ${outline}: ${await page.textContent('#out-size')}`);
  }
  await page.click('#shape button[data-value="ball"]');
  await page.waitForSelector('#out-size[data-shape="ball"]', { timeout: 60000 });
  await page.screenshot({ path: `${out}/lithophane-ball.png` });
  await dl(() => page.click('#download'), `lithophane ball: ${await page.textContent('#out-size')}`);

  // 3D text: keychain 3MF.
  await page.goto(`${base}/tools/3d-text-generator.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 30000 });
  await page.fill('#text', 'Martin');
  await page.click('#style button[data-value="keychain"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/text.png` });
  await dl(() => page.click('#download'), `3D text keychain (${await page.textContent('#out-size')})`);

  // Tolerance test.
  await page.goto(`${base}/tools/tolerance-test.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('#results dt').length > 3, null, { timeout: 30000 });
  check(true, `tolerance: ${await page.locator('#results dt').count()} holes · ${await page.textContent('#badge')}`);
  await page.screenshot({ path: `${out}/tolerance.png` });
  await dl(() => page.click('#download'), 'tolerance 3MF');

  // Calculators.
  await page.goto(`${base}/tools/3d-print-calculators.html`, { waitUntil: 'networkidle' });
  await page.fill('#e-meas', '95');
  await page.dispatchEvent('#e-meas', 'input');
  check(/97[,.]89/.test(await page.textContent('#e-out')), `e-steps: ${await page.textContent('#e-out')}`);
  check(/€/.test(await page.textContent('#cost-out')), `cost: ${(await page.textContent('#cost-out')).replace(/\s+/g, ' ')}`);
  check(/298|g/.test(await page.textContent('#fil-out')), `filament: ${(await page.textContent('#fil-out')).replace(/\s+/g, ' ')}`);
  await page.screenshot({ path: `${out}/calculators.png`, fullPage: true });

  // Mobile layout: no horizontal scroll.
  const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
  for (const p of ['tools/', 'tools/lithophane-maker.html', 'tools/3d-print-calculators.html']) {
    await m.goto(`${base}/${p}`, { waitUntil: 'networkidle' });
    const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(over <= 1, `mobile ${p}: no horizontal scroll (${over}px)`);
  }
  await m.close();
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
