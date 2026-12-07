// Browser check of the logo → 3D page's AI tracing against the stub route (no GPU):
//   node scripts/run-ts.mjs scripts/test-svgtrace-route.ts --serve      (free mode, dist/ + route on 8895)
//   node scripts/e2e-svgtrace.mjs [http://localhost:8895]
// The box appears for a raster image, the run goes through the tool job, the AI SVG is rendered and traced, the
// Standard / AI switch works, the SVG download is the AI's own drawing, and an uploaded SVG hides the box.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8895';
const out = 'dist-server/e2e-svgtrace';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
const hosts = new Set();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('request', (r) => /^https?:/.test(r.url()) && hosts.add(new URL(r.url()).host));
try {
  await page.goto(`${base}/tools/logo-to-3d.html`, { waitUntil: 'networkidle' });
  check(await page.isHidden('#ai-box'), 'no image yet: AI box hidden');
  await page.setInputFiles('#file', 'public/showcase/david.webp');
  await page.waitForSelector('#ai-box:not([hidden])', { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('#download')?.hasAttribute('disabled'), null, { timeout: 60000 });
  check((await page.textContent('#price-line'))?.includes('Offert'), `price line: "${await page.textContent('#price-line')}"`);
  check(await page.isHidden('#compare'), 'no compare switch before the AI run');
  const before = await page.textContent('#trace-status');
  await page.selectOption('#ai-kind', 'drawing');
  await page.click('#ai-go');
  await page.waitForSelector('#compare:not([hidden])', { timeout: 60000 });
  await page.waitForFunction(() => /IA/.test(document.querySelector('#trace-status')?.textContent || ''), null, { timeout: 60000 });
  const after = await page.textContent('#trace-status');
  check(after !== before && /tracé par IA/.test(after || ''), `traced from the AI SVG: "${after}"`);
  check(await page.isDisabled('#ai-go'), `AI button now says "${await page.textContent('#ai-go')}"`);
  check((await page.getAttribute('#trace-src button[data-value="ai"]', 'aria-checked')) === 'true', 'switch on AI');
  await page.screenshot({ path: `${out}/ai.png`, fullPage: false });

  await page.selectOption('#format', 'svg');
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const f = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(f);
  const svg = readFileSync(f, 'utf8');
  check(svg.includes('STUB') && svg.includes('<text'), `SVG download is the AI's drawing (${svg.length} bytes, text kept)`);

  await page.click('#trace-src button[data-value="browser"]');
  await page.waitForFunction(() => { const s = document.querySelector('#trace-status')?.textContent || ''; return !/IA/.test(s) && /:/.test(s); }, null, { timeout: 60000 });
  check((await page.getAttribute('#trace-src button[data-value="browser"]', 'aria-checked')) === 'true', `switch back to standard: "${await page.textContent('#trace-status')}"`);
  const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  await d2.saveAs(`${out}/std.svg`);
  check(!readFileSync(`${out}/std.svg`, 'utf8').includes('STUB'), 'standard SVG download is VTracer\'s again');

  // An SVG upload is already vector: no AI box, and the previous AI result is gone.
  const svgFile = `${out}/upload.svg`;
  writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 10H90V90H10Z" fill="#123456"/></svg>');
  await page.setInputFiles('#file', svgFile);
  await page.waitForTimeout(1500);
  check(await page.isHidden('#ai-box'), 'SVG upload: AI box hidden');
  await page.setInputFiles('#file', 'public/showcase/david.webp');
  await page.waitForSelector('#ai-box:not([hidden])');
  check(await page.isHidden('#compare') && !(await page.isDisabled('#ai-go')), 'new image: AI result cleared, button ready again');
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  check([...hosts].every((h) => h === new URL(base).host), `only the local host contacted (${[...hosts].join(', ')})`);
} catch (e) {
  check(false, `exception: ${e}`);
  await page.screenshot({ path: `${out}/error.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(failed ? '\nFAILED' : '\nall AI tracing browser checks passed');
process.exit(failed ? 1 : 0);
