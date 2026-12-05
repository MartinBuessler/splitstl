// Surface texture: gives a model a tactile surface (knurling, hexagons, bricks, wood grain, leather, carbon fibre,
// ribs, dots, stones, or the visitor's own greyscale picture), like BumpMesh. The mesh is subdivided and displaced in a
// Web Worker (texture-worker.ts, geometry in src/shared/texture.ts): a light live preview, then the full model for the
// download (STL or 3MF). Everything runs in the browser and is free; the file never leaves the visitor's device.
import * as THREE from 'three';
import { $, baseName, download, fmt, initToolPage, notice, num, onFile, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { loadModelFile, LoadError } from '../loaders';
import { MAX_TRIANGLES, swatch, type Detail, type HeightImage, type Pattern, type Projection, type TextureParams } from '../../shared/texture';
import type { LoadedInfo, RunStats, TextureReply, TextureRequest } from './texture-worker';

type Reply<K extends TextureReply['type']> = Extract<TextureReply, { type: K }>;
type Failure = { code: string; count?: number };

const viewer = new MiniViewer($('stage'));
const STONE = '#b9ab8f';
let worker: Worker | null = null;
/** The loaded triangles, kept to start a new worker after a cancel. */
let source: Float32Array | null = null;
let info: LoadedInfo | null = null;
let name = 'model';
let pattern: Pattern = 'knurl';
let image: HeightImage | null = null;
let imageVersion = 0;
let imageName = '';
let seq = 0;
let loadId = 0;
let previewBusy = false;
let previewAgain = false;
let framed = false;
/** Settings of the finished full model (its file can be written again without computing). */
let fullKey = '';
let preview: RunStats | null = null;
let full: RunStats | null = null;
let timer = 0;
const waiting = new Map<number, { ok: (r: TextureReply) => void; ko: (e: Failure) => void; progress?: (r: Reply<'progress'>) => void }>();

const checked = (id: string) => ($(id) as HTMLInputElement).checked;
const value = (id: string) => ($(id) as HTMLSelectElement).value;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sizeText = (s: number[]) => s.map((v) => fmt(v, 1)).join(' × ');

// ---------------------------------------------------------------- worker

function startWorker() {
  worker?.terminate();
  for (const w of waiting.values()) w.ko({ code: 'cancelled' });
  waiting.clear();
  previewBusy = false;
  fullKey = '';
  const w = new Worker(new URL('./texture-worker.ts', import.meta.url), { type: 'module', name: 'texture' });
  w.onmessage = (ev: MessageEvent<TextureReply>) => {
    const m = ev.data;
    const job = waiting.get(m.id);
    if (!job) return;
    if (m.type === 'progress') return job.progress?.(m);
    waiting.delete(m.id);
    if (m.type === 'error') job.ko({ code: m.code, count: m.count });
    else job.ok(m);
  };
  w.onerror = (e) => {
    e.preventDefault();
    for (const j of waiting.values()) j.ko({ code: 'failed' });
    waiting.clear();
  };
  worker = w;
}

function ask<K extends TextureReply['type']>(msg: TextureRequest, progress?: (r: Reply<'progress'>) => void, transfer: Transferable[] = []): Promise<Reply<K>> {
  return new Promise((ok, ko) => {
    waiting.set(msg.id, { ok: ok as (r: TextureReply) => void, ko, progress });
    worker!.postMessage(msg, transfer);
  });
}

/** Sends the model to a fresh worker, which checks it and keeps it. */
async function load() {
  if (!source) return;
  startWorker();
  const id = (loadId = ++seq);
  info = null;
  preview = null;
  texts();
  setReady(false);
  try {
    const copy = source.slice();
    const r = await ask<'loaded'>({ type: 'load', id, soup: copy }, undefined, [copy.buffer]);
    if (id !== loadId) return;
    info = r.info;
    texts();
    setReady(true);
    schedule(0);
  } catch (e) {
    if (id === loadId) showFailure(e as Failure);
  }
}

// ---------------------------------------------------------------- settings

function params(): TextureParams | null {
  if (pattern === 'image' && !image) return null;
  return {
    pattern,
    image: pattern === 'image' ? image : null,
    projection: value('projection') as Projection,
    axis: Number(value('axis')) as 0 | 1 | 2,
    scale: clamp(num('scale', 5), 0.5, 200),
    depth: clamp(num('depth', 0.6), -10, 10),
    rotation: num('rotation', 0),
    flatBottom: checked('flat-bottom') ? clamp(num('bottom-angle', 30), 1, 89) : 0,
    flatTop: checked('flat-top') ? clamp(num('top-angle', 30), 1, 89) : 0,
  };
}

const detail = () => value('detail') as Detail;
const keyOf = (p: TextureParams) => JSON.stringify({ ...p, image: p.image ? imageVersion : 0, detail: detail() });

// ---------------------------------------------------------------- preview

function schedule(ms = 200) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void runPreview(), ms);
}

async function runPreview() {
  if (!info) return;
  const p = params();
  if (!p) return texts();
  if (previewBusy) {
    previewAgain = true;
    return;
  }
  previewBusy = true;
  const id = ++seq;
  $('badge').hidden = false;
  $('badge').textContent = t('tsx.computing');
  try {
    const r = await ask<'result'>({ type: 'run', id, params: p, detail: detail(), full: false });
    preview = r.stats;
    showMesh(r.positions!, r.indices!);
    if (fullKey && fullKey !== keyOf(p)) clearFull();
    texts();
  } catch (e) {
    if ((e as Failure).code !== 'cancelled') showFailure(e as Failure);
  } finally {
    previewBusy = false;
    if (previewAgain) {
      previewAgain = false;
      void runPreview();
    }
  }
}

function showMesh(positions: Float32Array, indices: Uint32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: STONE, flatShading: true }));
  void viewer.showObject(mesh, !framed);
  framed = true;
}

// ---------------------------------------------------------------- texts

function texts() {
  const parts: string[] = [];
  if (info) {
    parts.push(t('tsx.modelInfo', { tris: fmt(info.triangles, 0), size: sizeText(info.size) }));
    const r = info.repaired;
    if (r.holes) parts.push(t('tsx.fixed.holes', { holes: r.holes }));
    if (r.sheets) parts.push(t('tsx.fixed.sheets', { n: r.sheets }));
    if (r.flipped) parts.push(t('tsx.fixed.flipped'));
  }
  $('model-info').textContent = parts.join(' ');
  $('image-row').hidden = pattern !== 'image';
  $('image-name').textContent = image ? imageName : t('tsx.noImage');
  const proj = value('projection');
  ($('axis') as HTMLSelectElement).disabled = proj === 'triplanar';
  $('proj-hint').textContent = t('tsx.projHint.' + proj);
  ($('bottom-angle') as HTMLInputElement).disabled = !checked('flat-bottom');
  ($('top-angle') as HTMLInputElement).disabled = !checked('flat-top');
  const out = $('out-info');
  const cap = $('cap-note');
  if (preview && info) {
    const est = full ? full.triangles : preview.fullEstimate;
    const edge = full ? full.edge : preview.fullEdge;
    const exact = !!full || preview.fullExact;
    out.textContent = t(full ? 'tsx.outDone' : exact ? 'tsx.outExact' : 'tsx.outInfo', { tris: fmt(exact ? est : Math.round(est / 1000) * 1000, 0), edge: fmt(edge, 2), mb: fmt((84 + 50 * est) / 1e6, 0) });
    const capped = full ? full.capped : preview.fullCapped;
    const notes: string[] = [];
    if (capped) notes.push(t('tsx.capped', { edge: fmt(edge, 2), want: fmt(preview.wanted, 2), max: fmt(MAX_TRIANGLES, 0) }));
    if (preview.edge > preview.fullEdge * 1.01) notes.push(t('tsx.previewCoarse', { edge: fmt(preview.edge, 2) }));
    notice(cap, notes.join(' ') || null, 'info');
    $('badge').hidden = false;
    $('badge').textContent = t('tsx.previewBadge', { tris: fmt(preview.triangles, 0), size: sizeText(preview.size) });
  } else {
    out.textContent = '';
    cap.hidden = true;
  }
  if (full) {
    $('results').innerHTML = [
      [t('tsx.r.tris'), fmt(full.triangles, 0)],
      [t('tsx.r.size'), `${sizeText(full.size)} mm`],
      [t('tsx.r.relief'), `${fmt(full.maxDisp, 2)} mm`],
      [t('tsx.r.edge'), `${fmt(full.edge, 2)} mm`],
    ]
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
      .join('');
  }
  $('results').hidden = !full;
  $('split-it').hidden = !full;
}

function clearFull() {
  fullKey = '';
  full = null;
}

function showFailure(e: Failure) {
  const own = t(`tsx.err.${e.code}`, { n: fmt(e.count ?? 0, 0), max: fmt(MAX_TRIANGLES, 0) });
  notice($('msg'), own.startsWith('tsx.err.') ? t('tools.error') : own);
  $('badge').hidden = true;
}

function setReady(ok: boolean) {
  ($('download') as HTMLButtonElement).disabled = !ok;
}

// ---------------------------------------------------------------- download

async function downloadFile() {
  const p = params();
  if (!info || !p) return notice($('msg'), t('tsx.noImage'));
  notice($('msg'), null);
  const format = value('format') as 'stl' | '3mf';
  const btn = $('download') as HTMLButtonElement;
  const box = $('progress'), bar = $('bar'), line = $('progress-text');
  btn.disabled = true;
  box.hidden = false;
  bar.style.width = '2%';
  line.textContent = t('tsx.stage.subdivide');
  const progress = (m: Reply<'progress'>) => {
    bar.style.width = `${Math.max(2, Math.round(m.f * 100))}%`;
    line.textContent = t('tsx.stage.' + m.stage);
  };
  try {
    const key = keyOf(p);
    if (key !== fullKey) {
      const r = await ask<'result'>({ type: 'run', id: ++seq, params: p, detail: detail(), full: true }, progress);
      full = r.stats;
      fullKey = key;
    }
    const f = await ask<'file'>({ type: 'file', id: ++seq, format, name }, progress);
    bar.style.width = '100%';
    download(f.data, `${name}_${pattern}.${format}`, format === '3mf' ? 'model/3mf' : 'model/stl');
    trackUse('texture');
  } catch (e) {
    if ((e as Failure).code === 'cancelled') notice($('msg'), t('tsx.cancelled'), 'info');
    else showFailure(e as Failure);
  } finally {
    box.hidden = true;
    btn.disabled = !info;
    texts();
  }
}

/** Stops a long computation: a new worker gets the model again. */
function cancel() {
  void load();
}

// ---------------------------------------------------------------- inputs

async function open(f: File) {
  notice($('msg'), null);
  name = baseName(f.name);
  $('file-name').textContent = f.name;
  try {
    const soup = await loadModelFile(f);
    if (!soup.length) throw new LoadError('empty');
    source = soup;
  } catch (e) {
    notice($('msg'), t(e instanceof LoadError ? 'tools.badFile' : 'tools.error'));
    return;
  }
  preview = null;
  clearFull();
  framed = false;
  $('empty').hidden = true;
  viewer.show([{ soup: source, color: STONE }], true);
  framed = true;
  texts();
  void load();
}

/** A picture as heights: brightness 0…1, at most 512 px on its long side. */
async function openImage(f: File) {
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
    const w = Math.max(2, Math.round(bmp.width * k)), h = Math.max(2, Math.round(bmp.height * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const px = g.getImageData(0, 0, w, h).data;
    const data = new Float32Array(w * h);
    for (let i = 0; i < data.length; i++) data[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
    image = { w, h, data };
    imageVersion++;
    imageName = f.name;
    drawSwatch(document.querySelector<HTMLCanvasElement>('.tsx-pat[data-pattern="image"] canvas')!, 'image');
    pick('image');
  } catch {
    notice($('msg'), t('tsx.badImage'));
  }
}

function pick(p: Pattern) {
  pattern = p;
  document.querySelectorAll<HTMLButtonElement>('.tsx-pat').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pattern === p)));
  changed(0);
}

/** A setting changed: redraw the texts and the preview; an earlier note ("cancelled", a failed run) no longer applies. */
function changed(ms = 200) {
  if (info) notice($('msg'), null);
  texts();
  schedule(ms);
}

/** Pattern button picture: the heights lit from the top left, in stone colours. */
function drawSwatch(c: HTMLCanvasElement, p: Pattern) {
  const S = c.width;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  let h: Float32Array;
  if (p === 'image') {
    if (!image) {
      h = new Float32Array(S * S);
      for (let r = 0; r < S; r++) for (let q = 0; q < S; q++) h[r * S + q] = Math.max(0, 1 - Math.hypot(q - S / 2, r - S / 2) / (S * 0.42));
    } else h = swatch({ pattern: 'image', image, projection: 'planar', axis: 2, scale: 1, depth: 1, rotation: 0, flatBottom: 0, flatTop: 0 }, S, 1);
  } else h = swatch({ pattern: p, projection: 'planar', axis: 2, scale: 1, depth: 1, rotation: 0, flatBottom: 0, flatTop: 0 }, S, 2);
  for (let r = 0; r < S; r++)
    for (let q = 0; q < S; q++) {
      const i = r * S + q;
      const dx = (h[r * S + Math.min(S - 1, q + 1)] - h[r * S + Math.max(0, q - 1)]) * S * 0.12;
      const dy = (h[Math.min(S - 1, r + 1) * S + q] - h[Math.max(0, r - 1) * S + q]) * S * 0.12;
      const l = clamp(0.62 + (0.4 * (-dx - dy)) / Math.hypot(dx, dy, 1.2) + 0.18 * h[i], 0, 1.05);
      img.data[i * 4] = Math.min(255, 196 * l + 30);
      img.data[i * 4 + 1] = Math.min(255, 184 * l + 28);
      img.data[i * 4 + 2] = Math.min(255, 158 * l + 26);
      img.data[i * 4 + 3] = 255;
    }
  g.putImageData(img, 0, 0);
}

onFile($('file') as HTMLInputElement, $('drop'), (f) => void open(f));
document.querySelectorAll<HTMLButtonElement>('.tsx-pat').forEach((b) => {
  const p = b.dataset.pattern as Pattern;
  drawSwatch(b.querySelector('canvas')!, p);
  b.addEventListener('click', () => (p === 'image' && !image ? $('image').click() : pick(p)));
});
$('pick-image').addEventListener('click', () => $('image').click());
$('image').addEventListener('change', () => {
  const f = ($('image') as HTMLInputElement).files?.[0];
  if (f) void openImage(f);
});
for (const id of ['projection', 'axis', 'scale', 'depth', 'rotation', 'flat-bottom', 'bottom-angle', 'flat-top', 'top-angle', 'detail'])
  $(id).addEventListener('change', () => changed());
for (const id of ['scale', 'depth', 'rotation']) $(id).addEventListener('input', () => schedule(450));
$('download').addEventListener('click', () => void downloadFile());
$('cancel').addEventListener('click', cancel);
texts();
initToolPage('texture', texts);
