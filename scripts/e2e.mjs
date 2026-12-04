// End-to-end test in headless Chromium: node scripts/e2e.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] || 'http://localhost:8787';
const out = process.env.E2E_OUT || 'dist-server/e2e';
const stlFile = process.env.E2E_STL;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const step = (s) => console.log(`[e2e] ${s}`);
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

try {
  step('landing');
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('#hero-canvas.live', { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, 'landing.png') });
  check((await page.locator('.price-card').count()) === 4, 'landing pricing cards rendered');

  step('editor');
  await page.goto(base + '/app.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('#server-status.ok', { timeout: 15000 });
  check(true, 'server online');

  if (stlFile) {
    await page.setInputFiles('#file-input', stlFile);
  } else {
    await page.click('[data-sample="knot"]');
  }
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  const parts = Number(await page.textContent('#sum-parts'));
  check(parts > 1, `preview computed: ${parts} parts, ${await page.textContent('#sum-pins')} connectors`);
  check((await page.locator('#parts-body tr').count()) === parts, 'parts table rows');
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, 'editor-preview.png') });

  step('change printer to A1 mini → more parts');
  await page.selectOption('#printer', 'bambu-a1mini');
  await page.waitForFunction((p) => Number(document.querySelector('#sum-parts')?.textContent) > p && !document.querySelector('#summary')?.hidden, parts, { timeout: 120000 });
  const parts2 = Number(await page.textContent('#sum-parts'));
  check(parts2 > parts, `smaller printer gives more parts (${parts2})`);

  step('export (demo payment)');
  if (await page.isVisible('#waiver')) await page.check('#waiver');
  await page.click('#export-btn');
  await page.waitForSelector('#demo-dialog[open], #ready-box:not([hidden])', { timeout: 180000 });
  if (await page.isVisible('#demo-dialog[open]')) await page.click('#demo-pay-btn');
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 30000 });
  check(true, 'payment flow reached download');
  await page.screenshot({ path: join(out, 'editor-ready.png') });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#dl-zip')]);
  const zipPath = join(out, await dl.suggestedFilename());
  await dl.saveAs(zipPath);
  check(statSync(zipPath).size > 10000, `zip downloaded (${(statSync(zipPath).size / 1e6).toFixed(2)} MB) ${zipPath}`);
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#dl-3mf')]);
  const mfPath = join(out, await dl2.suggestedFilename());
  await dl2.saveAs(mfPath);
  check(statSync(mfPath).size > 10000, `3mf downloaded (${(statSync(mfPath).size / 1e6).toFixed(2)} MB)`);

  if (process.env.E2E_BROKEN) {
    step('GPU repair of a non-manifold file');
    await page.click('#new-export');
    await page.setInputFiles('#file-input', process.env.E2E_BROKEN);
    await page.waitForSelector('#repair-box:not([hidden])', { timeout: 60000 });
    check(true, `defective mesh detected (${await page.textContent('#check-status')}), GPU repair offered`);
    const t0 = Date.now();
    await page.click('#repair-btn');
    await page.waitForFunction(() => /GPU/.test(document.querySelector('#check-status')?.textContent || ''), null, { timeout: 300000 });
    check(true, `GPU repair round trip ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    check(((await page.textContent('#check-status')) || '').length > 0, `after repair: ${await page.textContent('#check-status')}`);
    await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
    check(Number(await page.textContent('#sum-parts')) >= 1, `repaired model previewed: ${await page.textContent('#sum-parts')} parts`);
    await page.screenshot({ path: join(out, 'editor-repaired.png') });
  }

  step('english + mobile layout');
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await mobile.goto(base + '/en/', { waitUntil: 'networkidle' });
  await mobile.screenshot({ path: join(out, 'mobile-landing.png'), fullPage: false });
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, 'no horizontal scroll on mobile landing');
  check((await mobile.textContent('h1'))?.includes('Print big'), 'english copy applied');
  await mobile.goto(base + '/app.html', { waitUntil: 'networkidle' });
  await mobile.screenshot({ path: join(out, 'mobile-editor.png') });
  const overflow2 = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow2, 'no horizontal scroll on mobile editor');
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
} finally {
  const relevant = errors.filter((e) => !/favicon|og\.png/.test(e));
  check(relevant.length === 0, `no console errors${relevant.length ? ': ' + relevant.slice(0, 5).join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
