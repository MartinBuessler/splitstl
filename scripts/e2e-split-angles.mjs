// Editor: tilted cut planes, dovetails and anti-rotation (hexagonal / D) pins, in a real browser, in French, English
// and German, on the built site served without an API (the preview runs in the browser's engine worker):
//   npm run pages && npx vite build
//   node <scratchpad>/static-serve.mjs dist 8801        (answers /api/* with 404, so nothing reaches production)
//   node scripts/e2e-split-angles.mjs http://127.0.0.1:8801
// The export of the same options (ZIP, every STL closed) is covered at engine level by scripts/test-engine.ts.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:8801';
const host = new URL(base).hostname;
const out = 'dist-server/e2e-split-angles';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const TEXT = {
  fr: { tilt: 'Inclinaison des coupes', dovetail: 'Queue d’aronde', dovetails: /queues? d’aronde/, pins: 'chevilles', hexD: 'Sur plats', shape: 'Forme' },
  en: { tilt: 'Cut angle', dovetail: 'Dovetail', dovetails: /dovetails?/, pins: 'dowels', hexD: 'Across flats', shape: 'Shape' },
  de: { tilt: 'Schnittwinkel', dovetail: 'Schwalben­schwanz', dovetails: /Schwalbenschw(a|ä)nze?/, pins: 'Passstifte', hexD: 'Schlüsselweite', shape: 'Form' },
};

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM || undefined,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const foreign = new Set();

/** Waits until the preview matches the current settings (the button reads "up to date"). */
async function waitPreview(page) {
  await page.waitForFunction(() => !document.querySelector('#progress') || document.querySelector('#progress').hidden, null, { timeout: 180000 });
  await page.waitForFunction(() => document.querySelector('#preview-btn') && !document.querySelector('#preview-btn').classList.contains('btn-primary'), null, { timeout: 180000 });
  await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
}

async function setTilt(page, x, y) {
  await page.evaluate(([x, y]) => {
    for (const [id, v] of [['tilt-x', x], ['tilt-y', y]]) {
      const el = document.getElementById(id);
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, [x, y]);
}

try {
  for (const lang of ['fr', 'en', 'de']) {
    const T = TEXT[lang];
    for (const phone of lang === 'fr' ? [false, true] : [false]) {
      const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: 1 });
      page.on('pageerror', (e) => errors.push(`${lang}: ${e}`));
      page.on('request', (r) => {
        const h = new URL(r.url()).hostname;
        if (h !== host && h !== 'localhost' && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) foreign.add(h);
      });
      const tag = `${lang}${phone ? '-phone' : ''}`;
      await page.goto(`${base}/app.html?lang=${lang}&printer=bambu-a1mini`, { waitUntil: 'load' });
      await page.click('[data-sample="knot"]');
      await waitPreview(page);
      const before = Number(await page.textContent('#sum-parts'));

      // 1. Tilted cut planes: labelled, live outputs, a reset button, a fresh preview that fits the printer.
      const tiltLabel = (await page.textContent('.tilt-field [data-i18n="cut.tilt"]')).trim();
      check(tiltLabel === T.tilt, `${tag}: tilt control labelled "${tiltLabel}"`);
      await setTilt(page, 15, -10);
      await waitPreview(page);
      const outs = [await page.textContent('#tilt-x-out'), await page.textContent('#tilt-y-out')];
      check(/15\s*°/.test(outs[0]) && /−?-?10\s*°/.test(outs[1]) && (await page.isVisible('#tilt-reset')), `${tag}: tilt shown as ${outs.join(' / ')}, reset offered`);
      const tilted = Number(await page.textContent('#sum-parts'));
      const fit = await page.getAttribute('#sum-fit', 'class');
      check(tilted > 0 && /ok/.test(fit), `${tag}: tilted preview, ${before} → ${tilted} parts, all on the plate (${(await page.textContent('#sum-fit')).trim()})`);
      if (!phone) {
        // Assembled view: the model stands as it is, the tilted planes cross it.
        await page.$eval('#explode', (el) => {
          el.value = '0';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.waitForTimeout(300);
        await page.locator('.tilt-field').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${out}/${tag}-tilted-planes.png` });
        await page.$eval('#explode', (el) => {
          el.value = '0.35';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }

      // 2. Dovetails: only the clearance is asked, the summary counts dovetails.
      const doveBtn = page.locator('#conn-type button[data-value="dovetail"]');
      check((await doveBtn.textContent()) === T.dovetail, `${tag}: connector "${(await doveBtn.textContent()).replace('­', '')}"`);
      await doveBtn.click();
      await waitPreview(page);
      const label = (await page.textContent('#sum-pins-label')).trim();
      const count = Number(await page.textContent('#sum-pins'));
      check(T.dovetails.test(label) && count > 0, `${tag}: ${count} ${label} in the preview`);
      check(
        (await page.isHidden('#conn-d-field')) && (await page.isHidden('#conn-depth-field')) && (await page.isHidden('#conn-shape-row')) && (await page.isVisible('#conn-clear')),
        `${tag}: dovetail asks only for the clearance`,
      );
      const help = (await page.textContent('#conn-help')).trim();
      check(help.length > 40 && !/conn\.|\{/.test(help), `${tag}: dovetail help "${help.slice(0, 70)}…"`);
      const warnings = (await page.textContent('#warnings')).trim();
      check(!/warn\.|\{\w+\}/.test(warnings), `${tag}: warnings translated (${warnings.slice(0, 90) || 'none'})`);
      await page.waitForTimeout(400);
      if (!phone) await page.screenshot({ path: `${out}/${tag}-tilt-dovetail.png` });
      else {
        await page.locator('#step-cut').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${out}/${tag}-cut-step.png` });
        await page.evaluate(() => document.getElementById('step-conn').scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: `${out}/${tag}-connectors.png` });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${out}/${tag}-viewer.png` });
      }

      // 3. Hexagonal pins: the shape row comes back, the size reads "across flats".
      await page.click('#conn-type button[data-value="pins"]');
      await waitPreview(page);
      check(await page.isVisible('#conn-shape-row'), `${tag}: shape choice shown for dowels ("${(await page.textContent('#conn-shape-row .label')).trim()}")`);
      check((await page.textContent('#conn-shape-row .label')).trim() === T.shape, `${tag}: shape label translated`);
      await page.click('#conn-shape button[data-value="hex"]');
      await waitPreview(page);
      const dLabel = (await page.textContent('#conn-d-label')).trim();
      const pins = Number(await page.textContent('#sum-pins'));
      check(dLabel === T.hexD && pins > 0 && (await page.textContent('#sum-pins-label')).trim() === T.pins, `${tag}: hexagonal dowels: ${pins} ${await page.textContent('#sum-pins-label')}, size "${dLabel}"`);
      check(await page.isVisible('#conn-shape-help'), `${tag}: shape help shown`);
      if (!phone) {
        await page.locator('#step-conn').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${out}/${tag}-hex-pins.png` });
      }

      // 4. Back to the defaults: round pins, no tilt; the setting is kept in localStorage for the next visit.
      await page.click('#conn-shape button[data-value="round"]');
      await page.click('#tilt-reset');
      await waitPreview(page);
      check(Number(await page.textContent('#sum-parts')) === before && (await page.isHidden('#tilt-reset')), `${tag}: reset to 0° gives the untilted split again (${before} parts)`);
      await page.close();
    }
  }
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  check(foreign.size === 0, `no request to another host${foreign.size ? ': ' + [...foreign].join(', ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
