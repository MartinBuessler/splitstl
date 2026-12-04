// Renders public/og.png (1200x630 social preview) from the landing hero: node scripts/og-image.mjs [baseUrl]
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8787';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, locale: 'fr-FR' });
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('#hero-canvas.live', { timeout: 30000 });
await page.addStyleTag({ content: '.topnav,.lang-toggle,.hero .note,.hero-cta .btn:last-child,.hero-visual figcaption{display:none!important}.hero{padding-top:40px!important;gap:24px!important}' });
await page.waitForTimeout(2500);
await page.screenshot({ path: 'public/og.png' });
await browser.close();
console.log('public/og.png written');
