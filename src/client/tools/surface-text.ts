// Text or logo on a model: drop an STL/OBJ/3MF/GLB, click where a label goes, type a text or drop a logo, raised or
// engraved, flat or wrapped on the surface. Live ghost preview, then the model with its labels as STL or a two-colour
// 3MF. Everything runs in the browser (geometry in surface-text-worker.ts); the file never leaves the device.
import { $, baseName, download, fmt, initToolPage, notice, onFile, t, trackUse } from './common';
import { loadModelFile, LoadError } from '../loaders';
import { loadFont } from './text3d';
import { textGlyphs } from './label-glyphs';
import { preloadVectorizer, vectorizeImage, VectorizeError } from './vectorize';
import { SurfaceViewer, type Pick } from './surface-viewer';
import type { VectorLayer } from '../../shared/logo3d';
import { measureSoup, writeModel } from '../../shared/writers';
import type { Placement, Ring } from '../../shared/surface-text';
import type { LabelMsg } from './surface-text-worker';

interface Logo {
  key: string;
  name: string;
  layers: VectorLayer[];
  aspect: number;
  preview: string;
}

interface Label {
  kind: 'text' | 'logo';
  text: string;
  font: string;
  logo: Logo | null;
  mode: 'emboss' | 'engrave';
  wrap: boolean;
  size: number;
  depth: number;
  rotation: number;
  pick: Pick | null;
}

interface Applied {
  result: Float32Array;
  base: Float32Array | null;
  text: Float32Array | null;
  offModel: number[];
  volume: number;
  triangles: number;
  status: string;
}

class GeoError extends Error {}

/** Promise wrapper around the geometry worker (one call at a time is fine: the worker answers in order). */
class Geometry {
  private worker = new Worker(new URL('./surface-text-worker.ts', import.meta.url), { type: 'module', name: 'surface-text' });
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; progress?: (f: number) => void }>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      if (e.data.type === 'progress') return p.progress?.(e.data.fraction);
      this.pending.delete(e.data.id);
      if (e.data.type === 'error') p.reject(new GeoError(e.data.code));
      else p.resolve(e.data.result);
    };
    this.worker.onerror = () => {
      for (const p of this.pending.values()) p.reject(new GeoError('internal'));
      this.pending.clear();
    };
  }

  call<T>(msg: object, transfer: Transferable[] = [], progress?: (f: number) => void): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, progress });
      this.worker.postMessage({ id, ...msg }, transfer);
    });
  }
}

const STONE = '#b9ab8f', INK = '#3b5f8f', OCHRE = '#b0894f';
const viewer = new SurfaceViewer($('stage'));
const geo = new Geometry();
let soup: Float32Array | null = null;
let modelReady = false;
let fileName = 'model';
let labels: Label[] = [];
let current = 0;
let applied: Applied | null = null;
let sizeTouched = false;
let logoSeq = 0;

const label = () => labels[current];
const newLabel = (from?: Label): Label =>
  from ? { ...from, pick: null } : { kind: 'text', text: 'SplitSTL', font: 'ArchivoBlack-Regular.ttf', logo: null, mode: 'emboss', wrap: true, size: 10, depth: 1, rotation: 0, pick: null };
labels.push(newLabel());

// ---------- Content of a label

const glyphCache = new Map<string, Ring[][]>();
async function glyphsOf(l: Label): Promise<Ring[][]> {
  const k = `${l.font}|${l.text}`;
  let g = glyphCache.get(k);
  if (!g) {
    g = textGlyphs(await loadFont(l.font), l.text);
    glyphCache.set(k, g);
  }
  return g;
}

/** What the worker needs for one placed label (throws a GeoError when its content is missing). */
async function message(l: Label, i: number): Promise<LabelMsg> {
  const placement: Placement = { point: l.pick!.point, normal: l.pick!.normal, rotation: l.rotation, mode: l.mode, wrap: l.wrap, depth: l.depth };
  if (l.kind === 'logo') {
    if (!l.logo) throw new GeoError('noLogo:' + (i + 1));
    return { key: l.logo.key, layers: l.logo.layers, aspect: l.logo.aspect, size: l.size, placement };
  }
  if (!l.text.trim()) throw new GeoError('empty');
  return { key: `t|${l.font}|${l.text}`, glyphs: await glyphsOf(l), size: l.size, placement };
}

function errorText(code: string): string {
  const [c, n] = code.split(':');
  const known: Record<string, string> = {
    model_not_manifold: 'tse.err.model',
    empty_mesh: 'tools.badFile',
    off_model: 'tse.err.offModel',
    empty: 'tse.err.empty',
    empty_logo: 'lg.err.empty_logo',
    not_manifold: 'tse.err.result',
    noLogo: 'tse.err.noLogo',
    notPlaced: 'tse.err.notPlaced',
  };
  return t(known[c] ?? 'tools.error', { n: n ?? current + 1 });
}

// ---------- Panel

const segValue = (id: string, v: string) => document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === v)));

function labelName(l: Label): string {
  if (l.kind === 'logo') return l.logo?.name ?? t('tse.kindLogo');
  const s = l.text.replace(/\s+/g, ' ').trim();
  return s.length > 18 ? s.slice(0, 17) + '…' : s || '…';
}

function renderList() {
  const box = $('labels');
  box.innerHTML = '';
  labels.forEach((l, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'se-label';
    b.setAttribute('aria-pressed', String(i === current));
    b.innerHTML = `<b>${i + 1}</b><span></span><em></em>`;
    b.querySelector('span')!.textContent = labelName(l);
    b.querySelector('em')!.textContent = l.pick ? t(l.mode === 'emboss' ? 'tse.emboss' : 'tse.engrave') : t('tse.unplaced');
    b.addEventListener('click', () => select(i));
    box.appendChild(b);
  });
  $('remove-label').hidden = labels.length < 2;
}

/** Loads the selected label into the controls. */
function fillPanel() {
  const l = label();
  segValue('kind', l.kind);
  segValue('mode', l.mode);
  segValue('wrap', l.wrap ? 'wrap' : 'flat');
  ($('text') as HTMLTextAreaElement).value = l.text;
  ($('font') as HTMLSelectElement).value = l.font;
  ($('size') as HTMLInputElement).value = String(l.size);
  ($('depth') as HTMLInputElement).value = String(l.depth);
  ($('rotation') as HTMLInputElement).value = String(l.rotation);
  $('opt-text').hidden = l.kind !== 'text';
  $('opt-logo').hidden = l.kind !== 'logo';
  $('logo-name').textContent = l.logo?.name ?? '';
  const prev = $('logo-preview') as HTMLImageElement;
  prev.hidden = !l.logo;
  if (l.logo) prev.src = l.logo.preview;
  $('logo-status').hidden = true;
  texts();
}

/** Texts that depend on the state (also run when the language changes). */
function texts() {
  const l = label();
  const dl = $('depth-label');
  dl.dataset.i18n = l.mode === 'emboss' ? 'tse.height' : 'tse.depth';
  dl.textContent = t(dl.dataset.i18n);
  const wh = $('wrap-hint');
  wh.dataset.i18n = l.wrap ? 'tse.wrapHint' : 'tse.flatHint';
  wh.textContent = t(wh.dataset.i18n);
  const twoColours = labels.some((x) => x.pick && x.mode === 'emboss');
  const sel = $('format') as HTMLSelectElement;
  sel.options[1].textContent = twoColours ? t('tse.f3mf') : '3MF';
  const fh = $('format-hint');
  fh.dataset.i18n = twoColours ? 'tse.colorTip' : 'tse.colorTipOne';
  fh.textContent = t(fh.dataset.i18n);
  const hint = $('stage-hint');
  hint.hidden = !modelReady;
  hint.textContent = l.pick ? t('tse.move') : t('tse.click', { n: current + 1 });
  hint.classList.toggle('done', !!l.pick);
  renderList();
  if (applied) showResults();
}

function select(i: number) {
  current = i;
  fillPanel();
  void preview();
}

/** Something changed: the computed result is stale, the ghosts are redrawn. */
function changed(delay = 0) {
  if (applied) {
    applied = null;
    viewer.setResult(null);
    $('results').hidden = true;
    ($('download') as HTMLButtonElement).disabled = !labels.some((l) => l.pick);
    showBadge();
  }
  texts();
  clearTimeout(ghostTimer);
  ghostTimer = window.setTimeout(() => void preview(), delay);
}

// ---------- Live preview (ghost solids, no booleans)

let ghostTimer = 0;
let ghostSeq = 0;
async function preview() {
  if (!modelReady) return;
  const seq = ++ghostSeq;
  const placed = labels.map((l, i) => ({ l, i })).filter((x) => x.l.pick);
  ($('apply') as HTMLButtonElement).disabled = !placed.length;
  ($('download') as HTMLButtonElement).disabled = !placed.length;
  notice($('msg'), null);
  notice($('warn'), null);
  if (!placed.length) return viewer.setGhosts([]);
  const msgs: LabelMsg[] = [];
  const idx: number[] = [];
  for (const { l, i } of placed) {
    try {
      msgs.push(await message(l, i));
      idx.push(i);
    } catch (e) {
      if (i === current) notice($('msg'), errorText(e instanceof GeoError ? e.message : 'internal'));
    }
  }
  if (seq !== ghostSeq) return;
  try {
    const res = await geo.call<{ soup: Float32Array | null; offModel: number; error?: string }[]>({ type: 'ghost', labels: msgs });
    if (seq !== ghostSeq) return;
    const ghosts: { soup: Float32Array; color: string; opacity: number }[] = [];
    const warns: string[] = [];
    res.forEach((r, k) => {
      const i = idx[k];
      if (r.soup) ghosts.push({ soup: r.soup, color: labels[i].mode === 'emboss' ? INK : OCHRE, opacity: i === current ? 0.95 : 0.7 });
      if (r.error) {
        if (i === current || !$('msg').textContent) notice($('msg'), errorText(`${r.error}:${i + 1}`));
      } else if (r.offModel > 0.03) warns.push(t('tse.warn.overhang', { n: i + 1 }));
    });
    if (warns.length) notice($('warn'), warns.join(' '), 'info');
    viewer.setGhosts(ghosts);
  } catch (e) {
    if (seq === ghostSeq) notice($('msg'), errorText(e instanceof GeoError ? e.message : 'internal'));
  }
}

// ---------- Apply and download

function showBadge() {
  const s = applied ? applied.result : soup;
  if (!s) return;
  const m = measureSoup(s);
  $('badge').hidden = false;
  $('badge').textContent = `${fileName} · ${m.size.map((v) => fmt(v, 1)).join(' × ')} mm`;
}

function showResults() {
  if (!applied || !soup) return;
  const before = measureSoup(soup).volume, m = measureSoup(applied.result);
  const dv = applied.volume - before;
  const rows: [string, string][] = [
    [t('tse.r.labels'), String(applied.offModel.length)],
    [t('tse.r.size'), m.size.map((v) => fmt(v, 1)).join(' × ') + ' mm'],
    [t('tse.r.volume'), `${dv >= 0 ? '+' : '−'}${fmt(Math.abs(dv) / 1000, 2)} cm³`],
    [t('tse.r.tris'), fmt(applied.triangles, 0)],
    [t('tse.r.closed'), applied.status === 'NoError' ? '✓ ' + t('tse.yes') : '✗'],
  ];
  const dl = $('results');
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = v;
    dl.append(dt, dd);
  }
  dl.hidden = false;
}

let busy = false;
async function apply(): Promise<boolean> {
  if (applied) return true;
  if (busy || !modelReady) return false;
  const placed = labels.map((l, i) => ({ l, i })).filter((x) => x.l.pick);
  if (!placed.length) {
    notice($('msg'), t('tse.err.notPlaced'));
    return false;
  }
  busy = true;
  notice($('msg'), null);
  const btn = $('apply') as HTMLButtonElement;
  btn.disabled = true;
  $('progress').hidden = false;
  const bar = $('bar');
  const progress = (f: number) => {
    bar.style.width = `${Math.round(f * 100)}%`;
    $('progress-text').textContent = t('tse.computing', { pct: Math.round(f * 100) });
  };
  progress(0);
  try {
    const msgs: LabelMsg[] = [];
    for (const { l, i } of placed) msgs.push(await message(l, i));
    const r = await geo.call<Applied>({ type: 'apply', labels: msgs }, [], progress);
    applied = r;
    trackUse('surfacetext');
    viewer.setResult(r.text && r.base ? [{ soup: r.base, color: STONE }, { soup: r.text, color: INK }] : [{ soup: r.result, color: STONE }]);
    showBadge();
    showResults();
    document.documentElement.dataset.surfaceText = 'applied';
    return true;
  } catch (e) {
    console.warn(e);
    notice($('msg'), errorText(e instanceof GeoError ? e.message : 'internal'));
    return false;
  } finally {
    busy = false;
    btn.disabled = false;
    $('progress').hidden = true;
  }
}

$('apply').addEventListener('click', () => void apply());
$('download').addEventListener('click', async () => {
  if (!(await apply()) || !applied) return;
  const format = ($('format') as HTMLSelectElement).value as 'stl' | '3mf';
  const name = `${fileName}_text`;
  if (format === '3mf') {
    const bodies = applied.text && applied.base ? [{ name: fileName, soup: applied.base }, { name: 'text', soup: applied.text }] : [{ name: fileName, soup: applied.result }];
    download(writeModel('3mf', bodies, name), `${name}.3mf`, 'model/3mf');
  } else download(writeModel('stl', [{ name: fileName, soup: applied.result }], name), `${name}.stl`, 'model/stl');
});

// ---------- Model

async function openModel(f: File) {
  notice($('msg'), null);
  notice($('warn'), null);
  modelReady = false;
  applied = null;
  $('results').hidden = true;
  ($('apply') as HTMLButtonElement).disabled = true;
  ($('download') as HTMLButtonElement).disabled = true;
  document.documentElement.dataset.surfaceText = 'loading';
  try {
    soup = await loadModelFile(f);
    if (!soup.length) throw new LoadError('empty');
  } catch (e) {
    document.documentElement.dataset.surfaceText = 'error';
    return notice($('msg'), t(e instanceof LoadError ? 'tools.badFile' : 'tools.error'));
  }
  fileName = baseName(f.name);
  $('file-name').textContent = f.name;
  $('empty').hidden = true;
  viewer.setModel(soup);
  showBadge();
  $('badge').textContent += ` · ${t('tse.loading')}`;
  for (const l of labels) l.pick = null;
  try {
    const info = await geo.call<{ triangles: number; volume: number; repaired: boolean }>({ type: 'load', soup: soup.slice() });
    if (info.repaired) notice($('warn'), t('tse.repaired'), 'info');
  } catch (e) {
    document.documentElement.dataset.surfaceText = 'error';
    showBadge();
    return notice($('msg'), errorText(e instanceof GeoError ? e.message : 'internal'));
  }
  // A label size that suits the model: about 60 % of its middle dimension for "SplitSTL"-long words.
  if (!sizeTouched) {
    const dims = measureSoup(soup).size.slice().sort((a, b) => a - b);
    const size = Math.max(3, Math.min(30, Math.round((0.6 * dims[1]) / 5)));
    for (const l of labels) l.size = size;
    ($('size') as HTMLInputElement).value = String(size);
  }
  modelReady = true;
  document.documentElement.dataset.surfaceText = 'ready';
  showBadge();
  changed();
}

onFile($('file') as HTMLInputElement, $('drop'), (f) => void openModel(f));
$('empty').addEventListener('click', () => $('file').click());

viewer.onPick = (p) => {
  if (!modelReady) return;
  label().pick = p;
  // State and picked point for the browser tests and the thumbnail script.
  document.documentElement.dataset.surfaceText = 'placed';
  document.documentElement.dataset.surfacePick = [...p.point, ...p.normal].map((v) => v.toFixed(3)).join(',');
  changed();
};

// ---------- Logo

/** An SVG drawn on a canvas, 1200 px on its longest side (transparent where the SVG paints nothing). */
async function svgCanvas(text: string): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const vb = /viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(text);
    let w = vb ? Number(vb[1]) : img.naturalWidth, h = vb ? Number(vb[2]) : img.naturalHeight;
    if (!(w > 0 && h > 0)) w = h = 1;
    const k = 1200 / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openLogo(f: File) {
  const l = label();
  const status = $('logo-status');
  status.hidden = false;
  status.textContent = t('tse.tracing');
  notice($('msg'), null);
  try {
    // An SVG is drawn first, then traced like a picture: any SVG element counts, and its background drops out the same way.
    const source = /\.svg$/i.test(f.name) || f.type === 'image/svg+xml' ? await svgCanvas(await f.text()) : await createImageBitmap(f);
    const r = await vectorizeImage(source, { colors: 3, speckle: 4, smooth: 0.5, maxSide: 1200 });
    const layers: VectorLayer[] = r.layers, svg = r.svg;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const layer of layers)
      for (const ring of layer.polygons)
        for (const [x, y] of ring) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
    if (!(x1 > x0 && y1 > y0)) throw new GeoError('empty_logo');
    l.logo = { key: `logo${++logoSeq}`, name: f.name, layers, aspect: (x1 - x0) / (y1 - y0), preview: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) };
    fillPanel();
    status.hidden = false;
    status.textContent = t('tse.traced');
    changed();
  } catch (e) {
    console.warn(e);
    status.hidden = true;
    const code = e instanceof VectorizeError || e instanceof GeoError ? e.message : 'trace';
    const key = 'lg.err.' + code;
    notice($('msg'), t(key) === key ? t('lg.err.trace') : t(key));
  }
}
onFile($('logo-file') as HTMLInputElement, $('logo-drop'), (f) => void openLogo(f));

// ---------- Controls

const numberOf = (id: string, lo: number, hi: number, fallback: number) => {
  const v = parseFloat(($(id) as HTMLInputElement).value.replace(',', '.'));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};
for (const [id, set] of [
  ['kind', (v: string) => (label().kind = v as Label['kind'])],
  ['mode', (v: string) => (label().mode = v as Label['mode'])],
  ['wrap', (v: string) => (label().wrap = v === 'wrap')],
] as const)
  document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      set(b.dataset.value!);
      segValue(id, b.dataset.value!);
      if (label().kind === 'logo') preloadVectorizer().catch(() => {});
      $('opt-text').hidden = label().kind !== 'text';
      $('opt-logo').hidden = label().kind !== 'logo';
      changed();
    }),
  );
$('text').addEventListener('input', () => {
  label().text = ($('text') as HTMLTextAreaElement).value;
  changed(250);
});
$('font').addEventListener('change', () => {
  label().font = ($('font') as HTMLSelectElement).value;
  changed();
});
$('size').addEventListener('change', () => {
  sizeTouched = true;
  label().size = numberOf('size', 2, 400, label().size);
  changed();
});
$('depth').addEventListener('change', () => {
  label().depth = numberOf('depth', 0.2, 20, label().depth);
  changed();
});
$('rotation').addEventListener('change', () => {
  label().rotation = numberOf('rotation', -360, 360, 0);
  changed();
});
$('add-label').addEventListener('click', () => {
  labels.push(newLabel(label()));
  current = labels.length - 1;
  fillPanel();
  changed();
});
$('remove-label').addEventListener('click', () => {
  if (labels.length < 2) return;
  labels.splice(current, 1);
  current = Math.min(current, labels.length - 1);
  fillPanel();
  changed();
});

fillPanel();
initToolPage('surfacetext', texts);
