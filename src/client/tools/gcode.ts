// G-code viewer: drop a .gcode, .gcode.3mf or .bgcode file; it is read in a worker in the browser (never uploaded),
// drawn layer by layer with three.js, coloured by feature, speed, height or tool, with print statistics and a check
// against the build volume of a printer preset.
import { $, fmt, initToolPage, notice, onFile, t, trackUse } from './common';
import { locale } from '../i18n';
import { MiniViewer } from './mini-viewer';
import { FEATURE_COLORS, GcodeView, RAMP_CSS, type ColorMode } from './gcode-view';
import { FEATURES, filamentGrams, type ParsedFile } from '../../shared/gcode';
import { sampleGcode } from '../../shared/gcode-sample';
import { PRINTERS } from '../../shared/plan';

const viewer = new MiniViewer($('stage'));
const view = new GcodeView();
let attached = false;
let data: ParsedFile | null = null;
let source: { file: Blob; name: string } | null = null;
let worker: Worker | null = null;
let playing = 0;
/** ?nobed: no printer volume drawn (used to render the tool's picture). */
const NO_BED = new URLSearchParams(location.search).has('nobed');

const lo = $('lo') as HTMLInputElement, hi = $('hi') as HTMLInputElement, scrub = $('scrub') as HTMLInputElement;
const printerSel = $('printer') as HTMLSelectElement;
printerSel.innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name} · ${p.bed.slice(0, 2).join(' × ')} mm</option>`).join('');
printerSel.value = 'bambu-p1s';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** 11 h 37 min, 45 min 12 s. */
function duration(sec: number): string {
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

/** Printer preset named in the file (printer_model), the longest matching name wins. */
function presetFor(model: string | null): string | null {
  if (!model) return null;
  const m = model.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best: string | null = null, len = 0;
  for (const p of PRINTERS)
    for (const alias of p.name.split('/').map((a) => a.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '')))
      if (alias.length >= 3 && m.includes(alias) && alias.length > len) {
        best = p.id;
        len = alias.length;
      }
  return best;
}

function bed() {
  return (PRINTERS.find((p) => p.id === printerSel.value) ?? PRINTERS[0]).bed;
}

/** Where to draw the toolpath over a bed drawn from 0: as is, centred-origin printers moved by half a bed, else centred. */
function offsetFor(d: ParsedFile, b: number[]): [number, number] {
  const s = d.stats;
  const inside = (o: number) => s.min[0] + o >= -5 && s.max[0] + o <= b[0] + 5 && s.min[1] + o >= -5 && s.max[1] + o <= b[1] + 5;
  if (inside(0)) return [0, 0];
  if (s.min[0] >= -b[0] / 2 - 5 && s.max[0] <= b[0] / 2 + 5 && s.min[1] >= -b[1] / 2 - 5 && s.max[1] <= b[1] / 2 + 5) return [b[0] / 2, b[1] / 2];
  return [b[0] / 2 - (s.min[0] + s.max[0]) / 2, b[1] / 2 - (s.min[1] + s.max[1]) / 2];
}

function showFit() {
  if (!data) return;
  const b = bed(), s = data.stats;
  const size = [0, 1, 2].map((i) => s.max[i] - s.min[i]);
  const over = [0, 1, 2].filter((i) => size[i] > b[i] + 0.5);
  const name = PRINTERS.find((p) => p.id === printerSel.value)?.name ?? '';
  const el = $('fit');
  el.hidden = false;
  el.className = 'notice ' + (over.length ? '' : 'ok');
  el.textContent = over.length
    ? t('gc.tooBig', { printer: name, axes: over.map((i) => `${'XYZ'[i]} ${fmt(size[i], 1)} > ${b[i]} mm`).join(', ') })
    : t('gc.fits', { printer: name, size: size.map((v) => fmt(v, 1)).join(' × ') });
  const off = offsetFor(data, b);
  view.group.position.set(off[0], off[1], 0);
  if (!NO_BED) viewer.setBed(b as [number, number, number], !over.length);
}

function renderStats() {
  if (!data) return;
  const s = data.stats;
  const grams = s.filamentGComment ?? filamentGrams(Math.max(0, s.filamentMm), s.diameter, s.density);
  const metres = (s.filamentMmComment ?? Math.max(0, s.filamentMm)) / 1000;
  const rows: [string, string, string][] = [
    ['slicer', t('gc.r.slicer'), s.slicer ? esc(s.slicer) : '—'],
    ['layers', t('gc.r.layers'), fmt(s.layers, 0)],
    ['height', t('gc.r.height'), `${fmt(s.min[2], 2)} – ${fmt(s.max[2], 2)} mm`],
    ['size', t('gc.r.size'), `${[0, 1, 2].map((i) => fmt(s.max[i] - s.min[i], 1)).join(' × ')} mm`],
    ['time', t('gc.r.time'), s.timeComment != null ? `${duration(s.timeComment)} <span class="hint">${t('gc.fromSlicer')}</span>` : `≈ ${duration(s.timeFeed)} <span class="hint">${t('gc.estimated')}</span>`],
    ['filament', t('gc.r.filament'), `${fmt(metres, 2)} m · ${fmt(grams, 1)} g${s.filamentGComment == null ? ` <span class="hint">${t('gc.density', { rho: fmt(s.density, 2) })}</span>` : ''}`],
  ];
  if (s.tools.length > 1) rows.push(['tools', t('gc.r.tools'), s.tools.map((i) => `T${i}`).join(', ')]);
  rows.push(['moves', t('gc.r.moves'), `${fmt(s.segments, 0)} · ${t('gc.retractions', { n: s.retractions, count: fmt(s.retractions, 0) })}`]);
  $('results').innerHTML = rows.map(([k, a, b]) => `<dt>${a}</dt><dd id="r-${k}">${b}</dd>`).join('');
  if (s.declaredLayers && s.declaredLayers !== s.layers) $('results').insertAdjacentHTML('beforeend', `<dt></dt><dd class="hint">${t('gc.declared', { n: s.declaredLayers })}</dd>`);
}

function renderLegend() {
  if (!data) return;
  const s = data.stats;
  const chip = (color: string, label: string, extra = '') => `<span class="gc-chip"><i style="background:${color}"></i>${label}${extra ? ` <em>${extra}</em>` : ''}</span>`;
  let html = '';
  if (view.mode === 'type') {
    const total = s.extrudeMm || 1;
    html = FEATURES.map((f, i) => [f, i] as const)
      .filter(([, i]) => i > 0 && s.featureMm[i] > 0)
      .sort((a, b) => s.featureMm[b[1]] - s.featureMm[a[1]])
      .map(([f, i]) => chip(FEATURE_COLORS[f], t('gc.f.' + f), `${fmt((100 * s.featureMm[i]) / total, s.featureMm[i] / total < 0.01 ? 1 : 0)} %`))
      .join('');
  } else if (view.mode === 'tool') html = s.tools.map((i) => chip(view.toolColor(i), `T${i}`)).join('');
  else {
    const [a, b, unit] = view.mode === 'speed' ? [s.feedMin, s.feedMax, 'mm/s'] : [s.min[2], s.max[2], 'mm'];
    html = `<div class="gc-ramp"><span style="background:${RAMP_CSS}"></span><small>${fmt(a, 1)} ${unit}</small><small>${fmt(b, 1)} ${unit}</small></div>`;
  }
  if (view.showTravel) html += chip(FEATURE_COLORS.travel, t('gc.f.travel'));
  $('legend').innerHTML = html;
}

function renderLayers() {
  if (!data) return;
  const n = view.layers;
  const z = data.layerZ[view.hi];
  const zText = (Number.isFinite(z) ? z : 0).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('layer-out').textContent = t('gc.layerOut', { lo: view.lo + 1, hi: view.hi + 1, total: n, z: zText });
  const pi = view.playInfo();
  $('move-out').textContent = t('gc.moveOut', { at: fmt(pi.at, 0), total: fmt(pi.total, 0) });
  const span = Math.max(1, n - 1);
  $('dual').style.setProperty('--a', String(view.lo / span));
  $('dual').style.setProperty('--b', String(view.hi / span));
  // Both thumbs at the top end: the lower one must stay reachable.
  lo.style.zIndex = view.lo > span / 2 ? '2' : '';
}

function setLayers(a: number, b: number, beads = true) {
  view.lo = Math.max(0, Math.min(a, b));
  view.hi = Math.max(view.lo, b);
  lo.value = String(view.lo + 1);
  hi.value = String(view.hi + 1);
  stop();
  scrub.value = '1000';
  view.setPlay(1);
  view.update(beads);
  renderLayers();
  viewer.requestRender();
}

function stop() {
  if (playing) cancelAnimationFrame(playing);
  playing = 0;
  $('play').textContent = '▶';
  $('play').setAttribute('aria-pressed', 'false');
}

function play() {
  if (playing) return stop();
  const total = view.playInfo().total;
  const seconds = Math.min(12, Math.max(2, total / 150));
  let f = Number(scrub.value) >= 1000 ? 0 : Number(scrub.value) / 1000;
  let last = performance.now();
  $('play').textContent = '❚❚';
  $('play').setAttribute('aria-pressed', 'true');
  const step = (now: number) => {
    f = Math.min(1, f + (now - last) / 1000 / seconds);
    last = now;
    scrub.value = String(Math.round(f * 1000));
    view.setPlay(f);
    renderLayers();
    viewer.requestRender();
    if (f >= 1) return stop();
    playing = requestAnimationFrame(step);
  };
  playing = requestAnimationFrame(step);
}

function showResult(d: ParsedFile) {
  data = d;
  if (!d.stats.segments || !d.stats.extrudeMm) {
    $('gc-bar').hidden = true;
    return notice($('msg'), t('gc.err.empty'));
  }
  const auto = presetFor(d.stats.printerModel);
  if (auto) printerSel.value = auto;
  view.setData(d, offsetFor(d, bed()));
  if (!attached) {
    viewer.showObject(view.group, true);
    attached = true;
  } else viewer.frameAll();
  showFit();
  viewer.frameAll();
  const n = view.layers;
  for (const r of [lo, hi]) {
    r.min = '1';
    r.max = String(n);
  }
  $('gc-bar').hidden = false;
  $('empty').hidden = true;
  $('badge').hidden = false;
  $('badge').textContent = t('gc.badge', { n: d.stats.layers, count: fmt(d.stats.layers, 0) });
  // Plates of a .gcode.3mf
  const plates = d.plates;
  $('plate-row').hidden = plates.length < 2;
  ($('plate') as HTMLSelectElement).innerHTML = plates.map((p) => `<option value="${p}"${p === d.plate ? ' selected' : ''}>${t('gc.plateN', { n: p })}</option>`).join('');
  renderStats();
  renderLegend();
  setLayers(0, n - 1);
  trackUse('gcode');
}

function load(file: Blob, name: string, plate?: number) {
  stop();
  worker?.terminate();
  source = { file, name };
  notice($('msg'), null);
  $('file-name').textContent = name;
  $('progress').hidden = false;
  $('bar').style.width = '0%';
  $('progress-text').textContent = t('gc.reading', { pct: 0 });
  worker = new Worker(new URL('./gcode-worker.ts', import.meta.url), { type: 'module', name: 'gcode' });
  worker.onmessage = (ev: MessageEvent) => {
    const m = ev.data;
    if (m.type === 'progress') {
      $('bar').style.width = `${Math.round(m.f * 100)}%`;
      $('progress-text').textContent = t('gc.reading', { pct: Math.round(m.f * 100) });
    } else if (m.type === 'done') {
      $('progress').hidden = true;
      worker?.terminate();
      worker = null;
      showResult(m.result as ParsedFile);
    } else {
      $('progress').hidden = true;
      worker?.terminate();
      worker = null;
      console.warn('G-code', m.detail);
      const key = String(m.code).startsWith('bgcode') ? 'gc.err.bgcode' : `gc.err.${m.code}`;
      notice($('msg'), t(key) === key ? t('gc.err.read_failed') : t(key));
    }
  };
  worker.onerror = () => {
    $('progress').hidden = true;
    notice($('msg'), t('gc.err.read_failed'));
  };
  worker.postMessage({ file, plate });
}

onFile($('file') as HTMLInputElement, $('drop'), (f) => {
  if (/\.(stl|obj|step|stp|glb)$/i.test(f.name)) return notice($('msg'), t('gc.err.notGcode'));
  load(f, f.name);
});
$('sample').addEventListener('click', () => {
  const s = sampleGcode();
  load(new Blob([s.text], { type: 'text/plain' }), 'amphora-example.gcode');
});
$('plate').addEventListener('change', () => source && load(source.file, source.name, Number(($('plate') as HTMLSelectElement).value)));
lo.addEventListener('input', () => {
  const a = Number(lo.value) - 1;
  setLayers(a, Math.max(a, view.hi), false);
});
hi.addEventListener('input', () => {
  const b = Number(hi.value) - 1;
  setLayers(Math.min(view.lo, b), b, false);
});
for (const r of [lo, hi]) r.addEventListener('change', () => setLayers(view.lo, view.hi, true));
scrub.addEventListener('input', () => {
  stop();
  view.setPlay(Number(scrub.value) / 1000);
  renderLayers();
  viewer.requestRender();
});
$('play').addEventListener('click', play);
$('prev').addEventListener('click', () => view.hi > 0 && setLayers(Math.min(view.lo, view.hi - 1), view.hi - 1));
$('next').addEventListener('click', () => view.hi < view.layers - 1 && setLayers(view.lo, view.hi + 1));
document.querySelectorAll<HTMLButtonElement>('#color-by button').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('#color-by button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    view.mode = b.dataset.value as ColorMode;
    view.update(true);
    renderLegend();
    viewer.requestRender();
  }),
);
$('travel').addEventListener('change', () => {
  view.showTravel = ($('travel') as HTMLInputElement).checked;
  view.update();
  renderLegend();
  viewer.requestRender();
});
$('beads').addEventListener('change', () => {
  view.showBeads = ($('beads') as HTMLInputElement).checked;
  view.update();
  viewer.requestRender();
});
$('dim').addEventListener('change', () => {
  view.dim = ($('dim') as HTMLInputElement).checked;
  view.update();
  viewer.requestRender();
});
printerSel.addEventListener('change', () => {
  showFit();
  viewer.requestRender();
});

initToolPage('gcode', () => {
  renderStats();
  renderLegend();
  renderLayers();
  showFit();
  if (data) $('badge').textContent = t('gc.badge', { n: data.stats.layers, count: fmt(data.stats.layers, 0) });
});
