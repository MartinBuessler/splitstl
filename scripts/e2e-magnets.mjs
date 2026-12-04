// Magnet pockets and ready-to-print plates, end to end on a local free-mode backend:
//   PORT=8791 DATA_DIR=data-test2 PAYMENT_MODE=free AUTH_ENABLED=false node dist-server/server/index.mjs
//   node scripts/e2e-magnets.mjs [baseUrl]
import { chromium } from 'playwright';
import { strFromU8, unzipSync } from 'fflate';
import { mkdirSync, readFileSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8791';
const out = 'dist-server/e2e-magnets';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
try {
  await page.goto(`${base}/app.html`, { waitUntil: 'networkidle' });
  await page.selectOption('#printer', 'bambu-p1s');
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  await page.click('#conn-type button[data-value="magnets"]');
  await page.waitForFunction(() => document.querySelector('#sum-pins-label')?.textContent === 'aimants', null, { timeout: 120000 });
  const labels = [await page.textContent('#conn-d-label'), await page.textContent('#conn-depth-label')];
  check(labels[0] === 'Ø aimant' && labels[1] === 'Épaisseur', `magnet fields: ${labels.join(' / ')}`);
  check((await page.inputValue('#conn-depth')) === '3', `magnet thickness defaults to 3 mm (${await page.inputValue('#conn-depth')})`);
  const magnets = Number(await page.textContent('#sum-pins'));
  check(magnets > 0 && magnets % 2 === 0, `summary counts ${magnets} magnets · ${await page.textContent('#conn-help')}`);
  await page.screenshot({ path: `${out}/magnets.png` });

  // Back to dowels: their own sizes come back.
  await page.click('#conn-type button[data-value="pins"]');
  await page.waitForFunction(() => document.querySelector('#sum-pins-label')?.textContent === 'chevilles', null, { timeout: 120000 });
  check((await page.inputValue('#conn-depth')) === '10', `dowels keep their depth (${await page.inputValue('#conn-depth')} mm)`);
  await page.click('#conn-type button[data-value="magnets"]');
  await page.waitForFunction(() => document.querySelector('#sum-pins-label')?.textContent === 'aimants', null, { timeout: 120000 });

  // Export (free mode) and inspect the ZIP.
  await page.click('#export-btn');
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 300000 });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#dl-zip')]);
  const zipPath = `${out}/${dl.suggestedFilename()}`;
  await dl.saveAs(zipPath);
  const zip = unzipSync(readFileSync(zipPath));
  const names = Object.keys(zip);
  const plates = names.filter((n) => /\/plates\/.+\.3mf$/.test(n));
  const readme = strFromU8(zip[names.find((n) => n.endsWith('README.txt'))]);
  const html = strFromU8(zip[names.find((n) => n.endsWith('assembly.html'))]);
  check(plates.length > 0, `ZIP has ${plates.length} ready-to-print plates`);
  check(!names.some((n) => /connectors\/pins_/.test(n)) && names.some((n) => n.endsWith('fit_test_1-2-3.stl')), 'no pins to print, magnet fit coupon included');
  check(new RegExp(`${magnets} x magnet / aimant Ø6 × 3 mm`).test(readme), `README lists the magnets: ${readme.split('\r\n').find((l) => l.includes('x magnet'))?.trim()}`);
  check(readme.includes('ASSEMBLY ORDER') && readme.includes('Polarity'), 'README has the assembly order and the polarity rule');
  check(html.includes('Aimants / Magnets') && html.includes('Plateaux prêts à imprimer'), 'assembly.html shows magnets and plates');
  console.log(readme.slice(readme.indexOf('PLATES'), readme.indexOf('PARTS')).trim());
  console.log(readme.slice(readme.indexOf('ASSEMBLY ORDER'), readme.indexOf('Open assembly.html')).trim());
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
