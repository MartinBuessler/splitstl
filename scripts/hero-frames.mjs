// Captures the landing hero at several moments to check the explode animation.
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8787';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: 'light' });
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('#hero-canvas.live', { timeout: 60000 });
const t0 = Date.now();
for (const ms of [300, 1500, 3000, 4500]) {
  await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0)));
  await page.locator('#hero-canvas').screenshot({ path: `dist-server/e2e/hero-${ms}.png` });
}
const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
console.log('frames per second in headless software GL:', fps);
await browser.close();
