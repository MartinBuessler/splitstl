// Renders the home page images (public/home/*.webp) from real tool output, on a local free-mode server (port 8791).
// Needs data/image3d-test/text-dragon-colour/figure.stl (gpu/image3d.py --from-glb on the saved GLB) and the robot arm
// from scripts/home-models.ts, then: node scripts/render-home-images.mjs [names…] && <venv python> scripts/crop-home-images.py [names…]
// See docs/OPERATIONS.md.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = 'http://localhost:8791';
const dragon = 'data/image3d-test/text-dragon-colour/figure.stl';
const robot = 'node_modules/.cache/home-models/robot-arm.stl';
const drawn = 'data/image3d-test/text-dragon-colour/input.png';
const out = 'node_modules/.cache/home-renders';
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const want = (n) => !only.length || only.includes(n);
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2, locale: 'fr-FR' });
page.on('pageerror', (e) => console.log('pageerror', String(e)));
const hide = (sel) => page.addStyleTag({ content: `${sel}{visibility:hidden!important}` });
// Explode, then recenter the camera so every part is in frame (the slider leaves the camera alone).
const explode = (v) => page.evaluate((v) => { const e = document.querySelector('#explode'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#recenter').click(); }, v);
const info = {};

/** A model split for an A1 mini, grid then natural joints, exploded. */
async function splitPair(name, file, scalePct) {
  if (!want(`${name}-grid`) && !want(`${name}-natural`)) return;
  await page.goto(`${base}/app.html?printer=bambu-a1mini`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file-input', file);
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  if (scalePct) {
    await page.fill('#scale-pct', String(scalePct));
    await page.dispatchEvent('#scale-pct', 'change');
  }
  await page.waitForTimeout(500);
  await page.waitForFunction(() => !document.querySelector('#progress:not([hidden])'), null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(6000);
  for (const id of ['show-planes', 'show-bed']) if (await page.isChecked('#' + id)) await page.click('#' + id);
  await explode('0.5');
  await hide('#stage-toolbar, #summary, #parts-drawer, .tooltip');
  await page.waitForTimeout(1500);
  info[`${name}-grid`] = await page.textContent('#sum-parts');
  await page.locator('#stage').screenshot({ path: `${out}/${name}-grid.png` });
  await page.click('#cut-mode button[data-value="natural"]');
  await page.waitForTimeout(1500);
  await page.waitForFunction((g) => document.querySelector('#sum-parts')?.textContent !== g, info[`${name}-grid`], { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(6000);
  await explode('0.5');
  await page.waitForTimeout(1500);
  info[`${name}-natural`] = await page.textContent('#sum-parts');
  await page.locator('#stage').screenshot({ path: `${out}/${name}-natural.png` });
}

// 1-4. The AI dragon at 36 cm and the robot arm, each split as a grid and at its joints.
await splitPair('dragon', dragon, 300);
await splitPair('robot', robot, 0);

// 5. The dragon as one piece (text -> 3D result).
if (want('text-3d')) {
  await page.goto(`${base}/app.html?printer=prusa-xl`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file-input', dragon);
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  await page.waitForTimeout(3000);
  for (const id of ['show-planes', 'show-bed']) if (await page.isChecked('#' + id)) await page.click('#' + id);
  await hide('#stage-toolbar, #summary, #parts-drawer, .tooltip');
  await page.waitForTimeout(1500);
  await page.locator('#stage').screenshot({ path: `${out}/text-3d.png` });
}

// 6. Gift figurine: the dragon on an oval base with a name.
if (want('gift')) {
  await page.goto(`${base}/tools/gift-figurine.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#gift-size')?.textContent || ''), null, { timeout: 60000 });
  await page.setInputFiles('#own-stl', dragon);
  await page.click('#base-shape button[data-value="oval"]');
  await page.fill('#base-margin', '3');
  await page.dispatchEvent('#base-margin', 'change');
  await page.fill('#gift-text', '13');
  await page.dispatchEvent('#gift-text', 'change');
  await page.fill('#gift-name', 'Lina');
  await page.dispatchEvent('#gift-name', 'input');
  await page.waitForTimeout(6000);
  await hide('.stage-badge, .i3d-example');
  await page.locator('#stage').screenshot({ path: `${out}/gift.png` });
}

// 7. Photo relief of the drawn dragon, as a medallion.
if (want('relief')) {
  await page.goto(`${base}/tools/photo-relief.html`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', drawn);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 240000 });
  await page.click('#shape button[data-value="round"]');
  await page.fill('#relief', '12');
  await page.dispatchEvent('#relief', 'change');
  await page.evaluate(() => { const e = document.querySelector('#flat'); e.value = '30'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(4000);
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await hide('.stage-badge');
  await page.locator('#stage').screenshot({ path: `${out}/relief.png` });
}
console.log(JSON.stringify(info));
await browser.close();
