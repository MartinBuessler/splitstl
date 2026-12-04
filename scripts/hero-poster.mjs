// Renders public/hero/poster.jpg from the live landing hero: node scripts/hero-poster.mjs [baseUrl]
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8787';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, colorScheme: 'light', locale: 'fr-FR' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(base + '/?still=0.55', { waitUntil: 'networkidle' });
await page.waitForSelector('#hero-canvas.live', { timeout: 60000 });
await page.waitForTimeout(2500);
await page.locator('#hero-canvas').screenshot({ path: 'public/hero/poster.jpg', type: 'jpeg', quality: 80 });
await page.screenshot({ path: 'dist-server/e2e/landing-minas.png' });
console.log('caption:', await page.textContent('.hero-visual figcaption'));
console.log(errors.length ? 'errors: ' + errors.join(' | ') : 'no errors');
await browser.close();
