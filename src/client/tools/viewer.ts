// STL viewer & analyser: size, volume, area, watertightness, weight, cost, time and which printers it fits.
import { $, baseName, fmt, initToolPage, money, notice, num, onFile, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { loadModelFile, LoadError } from '../loaders';
import { estimatePart, MATERIALS } from '../../shared/estimate';
import { fitsBox, PRINTERS } from '../../shared/plan';
import { measureSoup, meshHealth } from '../../shared/writers';
import type { Vec3 } from '../../shared/types';

const viewer = new MiniViewer($('stage'));
let soup: Float32Array | null = null;
let fileName = '';
let health: ReturnType<typeof meshHealth> | null = null;

($('printer') as HTMLSelectElement).innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name} — ${p.bed.join('×')} mm</option>`).join('');
($('printer') as HTMLSelectElement).value = 'bambu-p1s';
($('material') as HTMLSelectElement).innerHTML = MATERIALS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('');

function scaled(): Float32Array | null {
  if (!soup) return null;
  const k = num('units', 1);
  if (k === 1) return soup;
  const out = new Float32Array(soup.length);
  for (let i = 0; i < soup.length; i++) out[i] = soup[i] * k;
  return out;
}

function render(frame?: unknown) {
  const s = scaled();
  if (!s) return;
  const m = measureSoup(s);
  const mat = MATERIALS.find((x) => x.id === ($('material') as HTMLSelectElement).value) ?? MATERIALS[0];
  const est = estimatePart(m.volume, m.area, { material: mat.id, infill: num('infill', 15), pricePerKg: num('price-kg', 20) });
  const rows: [string, string][] = [
    [t('tv.dims'), m.size.map((v) => fmt(v, 1)).join(' × ') + ' mm'],
    [t('tv.volume'), fmt(m.volume / 1000, 1) + ' cm³'],
    [t('tv.area'), fmt(m.area / 100, 1) + ' cm²'],
    [t('tv.triangles'), fmt(m.triangles, 0)],
    [t('tv.watertight'), health ? (health.watertight ? '✓ ' + t('tv.yes') : '✗ ' + t('tv.holes', { n: health.openEdges + health.nonManifoldEdges })) : '–'],
    [t('tv.weight'), fmt(est.grams, 0) + ' g'],
    [t('tv.cost'), money((est.grams / 1000) * num('price-kg', 20))],
    ...(est.minutes ? [[t('tv.time'), '≈ ' + fmt(est.minutes / 60, 1) + ' h'] as [string, string]] : []),
  ];
  $('results').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  const size = m.size as Vec3;
  const fits = PRINTERS.map((p) => ({ p, ok: fitsBox(size, p.bed.map((b) => b - 5) as Vec3, true) }));
  $('fit-box').hidden = false;
  $('fit-list').innerHTML = fits.map((f) => `<span class="${f.ok ? '' : 'no'}">${f.p.name}</span>`).join('');
  const printer = PRINTERS.find((p) => p.id === ($('printer') as HTMLSelectElement).value) ?? PRINTERS[0];
  const ok = fitsBox(size, printer.bed.map((b) => b - 5) as Vec3, true);
  const cta = $('cta');
  cta.hidden = ok;
  cta.innerHTML = ok ? '' : `${t('tv.tooBig', { printer: printer.name })} <a href="/app.html">${t('tv.splitIt')}</a>`;
  viewer.setBed(printer.bed, ok);
  // Show the model standing on the bed origin corner, centred when it fits.
  const shifted = new Float32Array(s.length);
  const dx = (printer.bed[0] - m.size[0]) / 2 - m.min[0], dy = (printer.bed[1] - m.size[1]) / 2 - m.min[1], dz = -m.min[2];
  for (let i = 0; i < s.length; i += 3) {
    shifted[i] = s[i] + dx;
    shifted[i + 1] = s[i + 1] + dy;
    shifted[i + 2] = s[i + 2] + dz;
  }
  viewer.show([{ soup: shifted }], frame === true);
  $('badge').hidden = false;
  $('badge').textContent = `${fileName} · ${m.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
}

async function open(f: File) {
  notice($('msg'), null);
  try {
    soup = await loadModelFile(f);
    if (!soup.length) throw new LoadError('empty');
    fileName = baseName(f.name);
    $('file-name').textContent = f.name;
    $('empty').hidden = true;
    health = meshHealth(soup);
    trackUse('viewer');
    render(true);
  } catch (e) {
    notice($('msg'), t(e instanceof LoadError ? 'tools.badFile' : 'tools.error'));
  }
}

onFile($('file') as HTMLInputElement, $('drop'), open);
// New units change the size a lot: re-frame the camera.
$('units').addEventListener('change', () => render(true));
for (const id of ['printer', 'material', 'infill', 'price-kg']) $(id).addEventListener('change', render);
initToolPage('viewer', render);
