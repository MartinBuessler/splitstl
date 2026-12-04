// Prints computed spacing of a few gallery elements: node scripts/css-probe.mjs [baseUrl]
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8787';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.goto(base + '/gallery.html', { waitUntil: 'networkidle' });
console.log(await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const cs = (s) => getComputedStyle(q(s));
  return {
    heroPadBottom: cs('.g-hero').paddingBottom,
    sectionPadTop: cs('.g-section').paddingTop,
    filtersBottom: Math.round(q('#gallery-filters').getBoundingClientRect().bottom),
    gridTop: Math.round(q('#gallery-grid').getBoundingClientRect().top),
    heroBottom: Math.round(q('.g-hero').getBoundingClientRect().bottom),
    gSectionTop: Math.round(q('.g-section').getBoundingClientRect().top),
  };
}));
await browser.close();
