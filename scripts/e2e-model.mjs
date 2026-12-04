// Loads one model file through the real editor, previews, exports and downloads:
//   node scripts/e2e-model.mjs model.stl [baseUrl] [printerId] [widestMm]
import { chromium } from 'playwright';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [file, base = 'http://localhost:8787', printer = 'bambu-a1mini', widest] = process.argv.slice(2);
const out = 'dist-server/e2e-model';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const t = () => (performance.now() / 1000).toFixed(1) + ' s';
const t0 = performance.now();
await page.goto(base + '/app.html', { waitUntil: 'networkidle' });
await page.selectOption('#printer', printer);
await page.setInputFiles('#file-input', file);
await page.waitForSelector('#check-status.ok, #check-status.err', { timeout: 300000 });
console.log(`loaded + checked: ${await page.textContent('#check-status')} · ${await page.textContent('#model-tris')} triangles · ${await page.textContent('#model-size')} — ${t()}`);
if (widest) {
  const dims = await Promise.all(['#size-x', '#size-y', '#size-z'].map((s) => page.inputValue(s)));
  const axis = dims.map(Number).indexOf(Math.max(...dims.map(Number)));
  await page.fill(['#size-x', '#size-y', '#size-z'][axis], widest);
  await page.press(['#size-x', '#size-y', '#size-z'][axis], 'Enter');
}
const tp = performance.now();
if (!(await page.isChecked('#auto-preview'))) await page.click('#preview-btn');
await page.waitForSelector('#summary:not([hidden])', { timeout: 900000 });
console.log(`preview in the browser: ${await page.textContent('#sum-parts')} parts, ${await page.textContent('#sum-pins')} connectors, ${((performance.now() - tp) / 1000).toFixed(1)} s`);
console.log('warnings:', (await page.locator('#warnings li').allTextContents()).join(' | ') || '–');
await page.screenshot({ path: join(out, 'preview.png') });
const te = performance.now();
if (await page.isVisible('#waiver')) await page.check('#waiver');
await page.click('#export-btn');
await page.waitForSelector('#demo-dialog[open], #ready-box:not([hidden])', { timeout: 900000 });
if (await page.isVisible('#demo-dialog[open]')) await page.click('#demo-pay-btn');
await page.waitForSelector('#ready-box:not([hidden])', { timeout: 60000 });
console.log(`export (upload + server split + package): ${((performance.now() - te) / 1000).toFixed(1)} s`);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.click('#dl-zip')]);
const zip = join(out, await dl.suggestedFilename());
await dl.saveAs(zip);
console.log(`ZIP ${(statSync(zip).size / 1e6).toFixed(1)} MB → ${zip}`);
console.log(errors.length ? 'page errors: ' + errors.slice(0, 5).join(' | ') : 'no page errors', '— total', ((performance.now() - t0) / 1000).toFixed(1), 's');
await browser.close();
