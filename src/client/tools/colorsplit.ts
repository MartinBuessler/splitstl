// Colour split: a textured or vertex-coloured model (GLB, glTF, OBJ + MTL, PLY) becomes a painted 3MF with 2–8
// filaments for AMS / MMU printers. Everything runs in the browser; the file is never uploaded. Free.
import * as THREE from 'three';
import { $, baseName, download, fmt, initToolPage, notice, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { COLOR_ACCEPT, ColorLoadError, loadColorModel, type LoadedModel } from './colorsplit-load';
import {
  areasOf, despeckle, distinctColors, hex, mergeColors, modelSize, paint, parseHex, place, prepare, previewSoup, quantize, sample, write3mf,
  type ColorModel, type Painting, type Placed, type Quantized, type Samples,
} from '../../shared/colorsplit';
import { cdnFetch } from '../cdn';

const viewer = new MiniViewer($('stage'));
const fileInput = $('file') as HTMLInputElement;
fileInput.accept = COLOR_ACCEPT;

let loaded: LoadedModel | null = null;
let model: ColorModel | null = null;
/** Largest side of the model in file units (the same whichever axis is up). */
let fileSize = 1;
let placed: Placed | null = null;
let samples: Samples | null = null;
let quant: Quantized | null = null;
let painting: Painting | null = null;
let up: 'y' | 'z' = 'y';
let view: 'paint' | 'orig' = 'paint';
let name = 'model';
let job = 0;
const warnings: { key: string; params?: Record<string, string | number> }[] = [];
let stepWarnings: { key: string; params?: Record<string, string | number> }[] = [];

const tick = () => new Promise((r) => setTimeout(r, 0));
const status = (key: string | null, params?: Record<string, string | number>) => {
  const el = $('status');
  el.hidden = !key;
  el.textContent = key ? t(key, params) : '';
};

function setSeg(id: string, value: string) {
  document.querySelectorAll(`#${id} button`).forEach((b) => b.setAttribute('aria-checked', String((b as HTMLElement).dataset.value === value)));
}

/** Initial print size: glTF is in metres, others in their own units; outside 5 mm – 2 m we start at 100 mm. */
function initialSize(l: LoadedModel, size: number) {
  let mm = l.format === 'gltf' && size < 10 ? size * 1000 : size;
  if (!(mm >= 5 && mm <= 2000)) mm = 100;
  return Math.round(mm);
}

async function open(files: File[]) {
  const my = ++job;
  notice($('msg'), null);
  status('cs.reading');
  ($('download') as HTMLButtonElement).disabled = true;
  await tick();
  try {
    const l = await loadColorModel(files);
    if (my !== job) return;
    loaded = l;
    model = prepare(l.parts);
    if (!model.tris.length) throw new ColorLoadError('empty');
    const s = modelSize(model);
    fileSize = Math.max(...s) || 1;
    name = baseName(l.name);
    up = l.format === 'ply' ? 'z' : 'y';
    setSeg('up', up);
    ($('size') as HTMLInputElement).value = String(initialSize(l, fileSize));
    $('file-name').textContent = files.map((f) => f.name).join(', ');
    $('empty').hidden = true;
    warnings.length = 0;
    if (l.missing.length) warnings.push({ key: 'cs.warnMissing', params: { files: l.missing.join(', ') } });
    await run('place', true);
  } catch (e) {
    if (my !== job) return;
    status(null);
    const r = e instanceof ColorLoadError ? e : new ColorLoadError('bad', String(e));
    notice($('msg'), t('cs.err.' + r.reason, { files: r.detail }));
    console.warn(e);
  }
}

/** Runs the pipeline from `from` on: place + sample → quantise → paint and show. */
async function run(from: 'place' | 'quant' | 'paint', frame = false) {
  if (!model || !loaded) return;
  const my = ++job;
  const k = Number(($('colors') as HTMLSelectElement).value) || 4;
  try {
    if (from === 'place' || !placed || !samples) {
      status('cs.sampling');
      await tick();
      if (my !== job) return;
      const size = Math.max(1, Number(($('size') as HTMLInputElement).value.replace(',', '.')) || 100);
      placed = place(model, { scale: size / fileSize, up });
      const cell = Number(($('detail') as HTMLSelectElement).value);
      samples = sample(placed, model.parts, { cellMm: cell, maxDepth: 5 });
      stepWarnings = [];
      if (cell > 0 && samples.cap < 5) stepWarnings.push({ key: 'cs.warnBudget' });
      if (distinctColors(samples.rgb) < 2) stepWarnings.push({ key: 'cs.warnNoColor' });
      if (placed.openEdges) stepWarnings.push({ key: 'cs.warnOpen', params: { n: placed.openEdges } });
      if (placed.nonManifoldEdges) stepWarnings.push({ key: 'cs.warnNonManifold', params: { n: placed.nonManifoldEdges } });
    }
    if (from !== 'paint' || !quant) {
      status('cs.quantizing', { n: k });
      await tick();
      if (my !== job) return;
      const q = quantize(samples.rgb, samples.area, k);
      const labels = ($('clean') as HTMLInputElement).checked ? despeckle(placed, samples, q.labels, q.palette.length) : q.labels;
      quant = { labels, palette: q.palette, areas: areasOf(labels, samples.area, q.palette.length) };
    }
    painting = paint(samples, quant.labels, quant.palette.length);
    if (my !== job) return;
    status(null);
    show(frame);
  } catch (e) {
    status(null);
    notice($('msg'), t('tools.error'));
    console.error(e);
  }
}

function show(frame = false) {
  if (!placed || !samples || !quant || !painting) return;
  renderPalette();
  renderResults();
  ($('download') as HTMLButtonElement).disabled = false;
  $('badge').hidden = false;
  $('badge').textContent = `${placed.size.map((v) => fmt(v, 0)).join(' × ')} mm · ${quant.palette.length}`;
  if (view === 'orig') showOriginal(frame);
  else showPaint(frame);
}

let previewNote = false;
function showPaint(frame: boolean) {
  if (!placed || !samples || !quant) return;
  const p = previewSoup(placed, samples, quant.labels);
  previewNote = !p.exact;
  const cols = quant.palette.map((c) => new THREE.Color().setStyle(hex(c)));
  const colour = new Float32Array(p.soup.length);
  for (let i = 0; i < p.label.length; i++) {
    const c = cols[p.label[i]];
    for (let k = 0; k < 3; k++) colour.set([c.r, c.g, c.b], i * 9 + k * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.soup, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  viewer.showObject(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true })), frame);
  renderWarnings();
}

/** The model as loaded, at the same size and place as the painted one. */
function showOriginal(frame: boolean) {
  if (!loaded || !placed) return;
  const size = Number(($('size') as HTMLInputElement).value) || 100;
  const wrap = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(loaded.root);
  if (up === 'y') inner.rotation.x = Math.PI / 2;
  inner.scale.setScalar(size / fileSize);
  wrap.add(inner);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrap);
  inner.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.min.z);
  viewer.showObject(wrap, frame);
  renderWarnings();
}

function renderWarnings() {
  const list = [...warnings, ...stepWarnings, ...(previewNote && view === 'paint' ? [{ key: 'cs.warnPreview' }] : [])];
  const ul = $('cs-warn');
  ul.hidden = !list.length;
  ul.innerHTML = '';
  for (const w of list) {
    const li = document.createElement('li');
    li.textContent = t(w.key, w.params);
    ul.appendChild(li);
  }
}

function renderResults() {
  if (!placed || !painting || !quant) return;
  const rows: [string, string][] = [
    ['cs.res.tris', fmt(placed.tris.length / 3, 0)],
    ['cs.res.size', `${placed.size.map((v) => fmt(v, 1)).join(' × ')} mm`],
    ['cs.res.closed', placed.openEdges ? t('cs.open', { n: placed.openEdges }) : t('cs.yes')],
    ['cs.res.areas', fmt(painting.nodes, 0)],
  ];
  const dl = $('results');
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = t(k);
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
}

function renderPalette() {
  const q = quant;
  if (!q) return;
  const box = $('palette');
  $('palette-box').hidden = false;
  box.innerHTML = '';
  const total = q.areas.reduce((a, b) => a + b, 0) || 1;
  q.palette.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'cs-row';
    const n = document.createElement('span');
    n.className = 'cs-n';
    n.textContent = String(i + 1);
    const pick = document.createElement('input');
    pick.type = 'color';
    pick.value = hex(c).toLowerCase();
    pick.setAttribute('aria-label', t('cs.filament', { n: i + 1 }));
    pick.addEventListener('input', () => {
      if (!quant) return;
      quant.palette[i] = parseHex(pick.value);
      code.textContent = hex(quant.palette[i]);
      if (view === 'paint') showPaint(false);
    });
    const code = document.createElement('code');
    code.textContent = hex(c);
    const share = document.createElement('span');
    share.className = 'cs-share';
    share.textContent = `${fmt((q.areas[i] / total) * 100, q.areas[i] / total < 0.01 ? 1 : 0)} %`;
    row.append(n, pick, code, share);
    if (q.palette.length > 1) {
      const merge = document.createElement('select');
      merge.className = 'cs-merge';
      merge.setAttribute('aria-label', t('cs.mergeInto'));
      merge.add(new Option(t('cs.mergeInto'), ''));
      q.palette.forEach((_, j) => j !== i && merge.add(new Option(t('cs.filament', { n: j + 1 }), String(j))));
      merge.addEventListener('change', () => {
        if (!quant || !samples || merge.value === '') return;
        quant = mergeColors(quant, i, Number(merge.value), samples.area);
        run('paint');
      });
      row.append(merge);
    }
    box.appendChild(row);
  });
}

/** A square PNG of the current view for the 3MF (file browsers and slicers show it). */
async function thumbnail(): Promise<Uint8Array | null> {
  const src = $('stage').querySelector('canvas');
  if (!src) return null;
  const s = Math.min(src.width, src.height), c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, 256, 256);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

async function exportFile() {
  if (!placed || !painting || !quant) return;
  trackUse('colorsplit');
  if (view !== 'paint') {
    view = 'paint';
    setSeg('view', 'paint');
    showPaint(false);
  }
  const button = $('download') as HTMLButtonElement;
  button.disabled = true;
  status('cs.writing');
  try {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const png = await thumbnail().catch(() => null);
    const bytes = write3mf(placed, painting, quant.palette, { title: name, thumbnail: png });
    download(bytes, `${name}_${quant.palette.length}-colors.3mf`, 'model/3mf');
  } finally {
    status(null);
    button.disabled = false;
  }
}

// ---------- wiring
fileInput.multiple = true;
fileInput.addEventListener('change', () => fileInput.files?.length && open([...fileInput.files]));
const zone = $('drop');
zone.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button, a, input')) return;
  fileInput.click();
});
zone.addEventListener('dragover', (e) => {
  e.preventDefault();
  zone.classList.add('drag');
});
zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
zone.addEventListener('drop', (e) => {
  e.preventDefault();
  zone.classList.remove('drag');
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) open(files);
});
$('sample').addEventListener('click', async () => {
  try {
    const r = await cdnFetch('/samples/amphora.glb');
    if (!r.ok) throw new Error(String(r.status));
    open([new File([await r.blob()], 'amphora.glb', { type: 'model/gltf-binary' })]);
  } catch {
    notice($('msg'), t('tools.error'));
  }
});
$('colors').addEventListener('change', () => run('quant'));
$('clean').addEventListener('change', () => run('quant'));
$('detail').addEventListener('change', () => run('place'));
$('size').addEventListener('change', () => run('place', true));
document.querySelectorAll<HTMLButtonElement>('#up button').forEach((b) =>
  b.addEventListener('click', () => {
    up = b.dataset.value as 'y' | 'z';
    setSeg('up', up);
    run('place', true);
  }),
);
document.querySelectorAll<HTMLButtonElement>('#view button').forEach((b) =>
  b.addEventListener('click', () => {
    view = b.dataset.value as 'paint' | 'orig';
    setSeg('view', view);
    show(false);
  }),
);
$('download').addEventListener('click', () => exportFile().catch((e) => (console.error(e), notice($('msg'), t('tools.error')))));
initToolPage('colorsplit', () => {
  if (quant) {
    renderPalette();
    renderResults();
    renderWarnings();
  }
});
