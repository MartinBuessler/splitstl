// 3D print cost and time: slices the STL in the browser with Kiri:Moto (no upload) and prices it with your rates.
// The same engine powers the SplitSTL Business quote widget for print shops.
import { $, baseName, fmt, initToolPage, notice, num, onFile, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { cancel, estimatePrint, QuoteCancelled, warmUp, type PrintEstimate } from '../quote/slicer';
import { MACHINES, MATERIALS, machineById, materialById, priceQuote } from '../quote/profiles';
import { parseSTL } from '../../shared/stl';
import { locale } from '../i18n';

const viewer = new MiniViewer($('stage'));
let stl: ArrayBuffer | null = null;
let name = 'model';
let last: PrintEstimate | null = null;
let quality = 0.2;
let strength: 'light' | 'standard' | 'strong' = 'standard';

const STRENGTH = { light: { infill: 10, walls: 2 }, standard: { infill: 15, walls: 2 }, strong: { infill: 35, walls: 4 } };
const money = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(v);
const duration = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? t('tq.hm', { h, m }) : t('tq.m', { m: Math.max(1, m) });
};

function fillSelects() {
  ($('machine') as HTMLSelectElement).innerHTML = MACHINES.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');
  ($('material') as HTMLSelectElement).innerHTML = MATERIALS.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');
  ($('machine') as HTMLSelectElement).value = 'bambu-p1s';
  ($('price-kg') as HTMLInputElement).value = String(MATERIALS[0].pricePerKg);
}

let run = 0;
async function estimate() {
  if (!stl) return;
  const id = ++run;
  cancel();
  notice($('msg'), null);
  $('result').hidden = true;
  const bar = $('bar'), text = $('progress-text');
  $('progress').hidden = false;
  const machine = machineById(($('machine') as HTMLSelectElement).value)!;
  const material = materialById(($('material') as HTMLSelectElement).value)!;
  const scale = Number(($('units') as HTMLSelectElement).value);
  const s = STRENGTH[strength];
  try {
    const est = await estimatePrint(stl.slice(0), machine, material, { layerHeight: quality, infill: s.infill, walls: s.walls, supports: ($('supports') as HTMLInputElement).checked, scale }, (p) => {
      if (id !== run) return;
      bar.style.width = `${p.pct}%`;
      text.textContent = t(`tq.phase.${p.phase}`, { pct: Math.round(p.pct) });
    });
    if (id !== run) return;
    last = est;
    show();
    trackUse('quote');
  } catch (e) {
    if (e instanceof QuoteCancelled || id !== run) return;
    console.warn(e);
    notice($('msg'), t('tq.failed'));
  } finally {
    if (id === run) $('progress').hidden = true;
  }
}

/** Price lines from the last estimate and the current rates (no new slicing needed). */
function show() {
  if (!last) return;
  const qty = Math.max(1, Math.round(num('qty', 1)));
  const price = priceQuote(last, { pricePerKg: num('price-kg', 20), hourlyRate: num('hourly', 0), setupFee: num('setup', 0), minPrice: 0, marginPct: num('margin', 0) }, qty);
  const rows: [string, string][] = [
    [t('tq.time'), duration(last.timeSec * qty)],
    [t('tq.weight'), `${fmt(last.grams * qty, 1)} g · ${fmt((last.filamentMm * qty) / 1000, 2)} m`],
    [t('tq.layers'), String(last.layers)],
    [t('tq.size'), `${last.sizeMm.map((v) => fmt(v, 0)).join(' × ')} mm`],
    [t('tq.material'), money(price.material)],
  ];
  if (price.machine) rows.push([t('tq.machine'), money(price.machine)]);
  if (price.setup) rows.push([t('tq.setup'), money(price.setup)]);
  if (price.margin) rows.push([t('tq.margin'), money(price.margin)]);
  $('results').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('') + `<dt class="total">${t('tq.total')}</dt><dd class="total">${money(price.total)}</dd>`;
  $('warnings').innerHTML = last.warnings.map((w) => `<li>${t('tq.warn.' + w)}</li>`).join('');
  $('warnings').hidden = !last.warnings.length;
  $('split-it').hidden = last.fits;
  $('result').hidden = false;
  if (last.warnings.includes('needs_supports') && !($('supports') as HTMLInputElement).checked) $('supports-hint').hidden = false;
}

onFile($('file') as HTMLInputElement, $('drop'), async (f) => {
  if (!/\.stl$/i.test(f.name)) return notice($('msg'), t('tq.onlyStl'));
  if (f.size > 200 * 1024 * 1024) return notice($('msg'), t('tq.tooLarge'));
  name = baseName(f.name);
  $('file-name').textContent = f.name;
  stl = await f.arrayBuffer();
  try {
    viewer.show([{ soup: parseSTL(stl.slice(0)), color: '#3b5f8f' }], true);
    $('empty').hidden = true;
  } catch {
    return notice($('msg'), t('tq.failed'));
  }
  void estimate();
});

const seg = (id: string, set: (v: string) => void) =>
  document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      set(b.dataset.value!);
      document.querySelectorAll(`#${id} button`).forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      void estimate();
    }),
  );
seg('quality', (v) => (quality = Number(v)));
seg('strength', (v) => (strength = v as typeof strength));
for (const id of ['machine', 'units', 'supports']) $(id).addEventListener('change', () => void estimate());
$('material').addEventListener('change', () => {
  ($('price-kg') as HTMLInputElement).value = String(materialById(($('material') as HTMLSelectElement).value)?.pricePerKg ?? 20);
  void estimate();
});
for (const id of ['qty', 'price-kg', 'hourly', 'setup', 'margin']) $(id).addEventListener('input', show);
void name;

fillSelects();
// Load the slicing engine while the visitor picks a file.
warmUp();
initToolPage('quote', show);
