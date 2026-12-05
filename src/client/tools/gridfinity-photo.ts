// Gridfinity insert from a photo, in the page: the photo never leaves the device. Finds the sheet of paper (its four
// corners can be dragged), shows the top view of the sheet with the outlines found on it, and lets the visitor keep or
// drop each outline and add a finger notch. Also takes a plain silhouette image or an SVG at a given real width.
import { $, fmt, notice, num, onFile, t } from './common';
import { manifold } from './manifold';
import { detectSheet, findOutlines, rectify, rectifyScale, ringAxes, sheetSize, type Img, type Outline, type Paper, type Pt, type Quad } from '../../shared/cutout';

export interface PickedOutline {
  /** mm, y up (the sheet's bottom edge becomes the bin's front). */
  ring: Pt[];
  notch: boolean;
}

type Mode = 'photo' | 'silhouette';

let mode: Mode = 'photo';
let paper: Paper = 'a4';
let name = 'insert';
/** Working copy of the picture (long side at most 2000 px). */
let img: Img | null = null;
let picture: HTMLCanvasElement | null = null;
let quad: Quad | null = null;
/** The corners are a default frame (no sheet found): ask the visitor to place them. */
let guessed = false;
/** Top view: the rectified sheet, or the silhouette at its scale. */
let sheet: { img: Img; canvas: HTMLCanvasElement; s: number; size: Pt } | null = null;
let outlines: Outline[] = [];
/** Outlines grown by the clearance, for the drawing (same order). */
let grown: Pt[][] = [];
/** Centroids (mm) of the outlines the visitor dropped, or whose notch they turned off: kept across re-detections. */
const dropped: Pt[] = [];
const noNotch: Pt[] = [];
let onChange: () => void = () => {};

const photoCanvas = () => $('photo-canvas') as HTMLCanvasElement;
const sheetCanvas = () => $('sheet-canvas') as HTMLCanvasElement;
const near = (list: Pt[], p: Pt) => list.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 4);
const isKept = (o: Outline) => near(dropped, o.centroid) < 0;
const hasNotch = (o: Outline) => near(noNotch, o.centroid) < 0;
const toggle = (list: Pt[], p: Pt) => {
  const i = near(list, p);
  if (i >= 0) list.splice(i, 1);
  else list.push(p);
};

/** Outlines the visitor kept, ready for buildInsert. */
export function pickedOutlines(): PickedOutline[] {
  return outlines.filter(isKept).map((o) => ({ ring: o.ring.map(([x, y]) => [x, -y] as Pt), notch: hasNotch(o) }));
}

export const insertName = () => name;
export const hasPicture = () => !!img;

function imageData(c: HTMLCanvasElement): Img {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}

function canvasOf(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff'; // transparent silhouettes: white background
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  return c;
}

/** SVG → white canvas, about 1400 px on its long side, and its real width when the file gives it in mm, cm or in. */
async function svgCanvas(text: string): Promise<{ canvas: HTMLCanvasElement; widthMm: number | null }> {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName.toLowerCase() !== 'svg') throw new Error('svg');
  const len = (v: string | null) => {
    const m = /^\s*([\d.]+)\s*(mm|cm|in|pt|px)?\s*$/.exec(v ?? '');
    return m ? { v: parseFloat(m[1]), u: m[2] ?? 'px' } : null;
  };
  const W = len(svg.getAttribute('width')), H = len(svg.getAttribute('height'));
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const aspect = vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb[2] / vb[3] : W && H && H.v > 0 ? W.v / H.v : 1;
  const per: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72 };
  const widthMm = W && per[W.u] ? W.v * per[W.u] : null;
  if (!svg.getAttribute('viewBox') && W && H) svg.setAttribute('viewBox', `0 0 ${W.v} ${H.v}`);
  const cw = aspect >= 1 ? 1400 : Math.max(50, Math.round(1400 * aspect)), ch = aspect >= 1 ? Math.max(50, Math.round(1400 / aspect)) : 1400;
  svg.setAttribute('width', String(cw));
  svg.setAttribute('height', String(ch));
  // Loaded as an image: no script runs and nothing outside the file is fetched.
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const im = new Image();
    im.src = url;
    await im.decode();
    return { canvas: canvasOf(im, cw, ch), widthMm };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A sheet "found" on the whole picture is the picture's own background: a silhouette, not a photo of a sheet. */
function fillsPicture(q: Quad, w: number, h: number) {
  const corners: Pt[] = [[0, 0], [w, 0], [w, h], [0, h]];
  return q.every((p, i) => Math.hypot(p[0] - corners[i][0], p[1] - corners[i][1]) < 0.03 * Math.hypot(w, h));
}

async function load(f: File) {
  notice($('msg'), null);
  $('file-name').textContent = f.name;
  name = f.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_').slice(0, 40) || 'insert';
  quad = null;
  guessed = false;
  $('gf-photo').hidden = false;
  status(t('gf.reading'));
  await frame();
  try {
    if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') {
      const { canvas, widthMm } = await svgCanvas(await f.text());
      picture = canvas;
      if (widthMm) ($('sil-w') as HTMLInputElement).value = String(Math.round(widthMm * 10) / 10);
      img = imageData(canvas);
      setMode('silhouette');
    } else {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      picture = canvasOf(bmp, Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
      bmp.close();
      img = imageData(picture);
      const q = detectSheet(img);
      if (q && !fillsPicture(q, img.width, img.height)) {
        quad = q;
        setMode('photo');
      } else if (q) setMode('silhouette');
      else {
        // No sheet found: start from a frame inset by 10 % for the visitor to drag.
        const w = img.width, h = img.height;
        quad = [[0.1 * w, 0.1 * h], [0.9 * w, 0.1 * h], [0.9 * w, 0.9 * h], [0.1 * w, 0.9 * h]];
        guessed = true;
        setMode('photo');
      }
    }
  } catch (e) {
    console.warn(e);
    img = null;
    status(null);
    $('gf-photo').hidden = true;
    onChange();
    return notice($('msg'), t('gf.err.image'));
  }
  dropped.length = 0;
  noNotch.length = 0;
  $('gf-photo').hidden = false;
  await process();
}

function setMode(m: Mode) {
  mode = m;
  document.querySelectorAll('#src-mode button').forEach((b) => b.setAttribute('aria-checked', String((b as HTMLElement).dataset.value === m)));
  $('sheet-opts').hidden = m !== 'photo';
  $('sil-opts').hidden = m !== 'silhouette';
  $('photo-fig').hidden = m !== 'photo';
  if (m === 'photo' && !quad && img) {
    const q = detectSheet(img);
    quad = q ?? [[0.1 * img.width, 0.1 * img.height], [0.9 * img.width, 0.1 * img.height], [0.9 * img.width, 0.9 * img.height], [0.1 * img.width, 0.9 * img.height]];
    guessed = !q;
  }
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function status(text: string | null) {
  $('photo-status').hidden = !text;
  $('photo-status').textContent = text ?? '';
}

/** Rectifies (or scales) the picture, finds the outlines and redraws both views. */
async function process() {
  if (!img || !picture) return;
  status(t('gf.reading'));
  await frame();
  const sensitivity = num('sens', 25) / 100;
  if (mode === 'photo' && quad) {
    const size = sheetSize(quad, paper);
    const s = rectifyScale(size);
    const top = rectify(img, quad, size, s);
    sheet = { img: top, canvas: toCanvas(top), s, size };
    outlines = findOutlines(top, { pxPerMm: s, sensitivity });
  } else {
    const widthMm = Math.min(2000, Math.max(5, num('sil-w', 100)));
    // Work at no more than 6 px/mm and 1600 px.
    const k = Math.min(1, 1600 / Math.max(img.width, img.height), (6 * widthMm) / img.width);
    const w = Math.max(8, Math.round(img.width * k)), h = Math.max(8, Math.round(img.height * k));
    const c = canvasOf(picture, w, h);
    const small = imageData(c);
    const s = w / widthMm;
    sheet = { img: small, canvas: c, s, size: [widthMm, h / s] };
    outlines = findOutlines(small, { pxPerMm: s, sensitivity, border: 0 });
  }
  status(null);
  await grow();
  drawPhoto();
  drawSheet();
  list();
  if (mode === 'photo' && guessed) notice($('msg'), t('gf.noSheet'), 'info');
  else if (!outlines.length) notice($('msg'), t('gf.noOutline'), 'info');
  else notice($('msg'), null);
  onChange();
}

function toCanvas(m: Img): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = m.width;
  c.height = m.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(m.data), m.width, m.height), 0, 0);
  return c;
}

/** Outlines grown by the clearance (as the pockets will be), for the drawing. */
async function grow() {
  const c = Math.min(5, Math.max(0, num('clearance', 1)));
  if (!outlines.length || c <= 0) {
    grown = outlines.map((o) => o.ring);
    return;
  }
  const wasm = await manifold();
  grown = outlines.map((o) => {
    const cs = new wasm.CrossSection([o.ring], 'EvenOdd');
    const big = cs.offset(c, 'Round', 2, 32);
    const polys = big.toPolygons() as Pt[][];
    cs.delete();
    big.delete();
    return polys.reduce((a, b) => (b.length > a.length ? b : a), o.ring);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing

function drawPhoto() {
  const c = photoCanvas();
  if (!picture || mode !== 'photo' || !quad) return;
  c.width = picture.width;
  c.height = picture.height;
  const g = c.getContext('2d')!;
  g.drawImage(picture, 0, 0);
  const px = picture.width / Math.max(1, c.getBoundingClientRect().width || picture.width);
  g.lineWidth = 2.5 * px;
  g.strokeStyle = '#1d3f72';
  g.fillStyle = 'rgba(29, 63, 114, 0.10)';
  g.beginPath();
  quad.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
  g.stroke();
  for (const [x, y] of quad) {
    g.beginPath();
    g.arc(x, y, 9 * px, 0, 2 * Math.PI);
    g.fillStyle = '#fff';
    g.fill();
    g.lineWidth = 3 * px;
    g.stroke();
  }
}

function drawSheet() {
  const c = sheetCanvas();
  if (!sheet) return;
  c.width = sheet.canvas.width;
  c.height = sheet.canvas.height;
  const g = c.getContext('2d')!;
  g.drawImage(sheet.canvas, 0, 0);
  const s = sheet.s;
  const px = c.width / Math.max(1, c.getBoundingClientRect().width || c.width);
  const notchW = Math.min(40, Math.max(8, num('notch-w', 20)));
  outlines.forEach((o, i) => {
    const ring = grown[i] ?? o.ring;
    const kept = isKept(o);
    g.beginPath();
    ring.forEach(([x, y], k) => (k ? g.lineTo(x * s, y * s) : g.moveTo(x * s, y * s)));
    g.closePath();
    g.setLineDash(kept ? [] : [6 * px, 5 * px]);
    g.lineWidth = 2 * px;
    g.strokeStyle = kept ? '#1d3f72' : '#8a8f99';
    g.fillStyle = kept ? 'rgba(29, 63, 114, 0.28)' : 'rgba(138, 143, 153, 0.12)';
    g.fill();
    g.stroke();
    g.setLineDash([]);
    if (kept && hasNotch(o)) {
      // Finger notch: a band across the outline, through its middle.
      const ax = ringAxes(ring);
      const ext = Math.min(notchW / 2, 12);
      const a = ax.ang, ux = Math.cos(a), uy = Math.sin(a);
      const t0 = ax.across[0] - ext, t1 = ax.across[1] + ext, h = notchW / 2;
      const pts: Pt[] = [[-h, t0], [h, t0], [h, t1], [-h, t1]].map(([u, v]) => [ax.cx + u * ux - v * uy, ax.cy + u * uy + v * ux]);
      g.beginPath();
      pts.forEach(([x, y], k) => (k ? g.lineTo(x * s, y * s) : g.moveTo(x * s, y * s)));
      g.closePath();
      g.fillStyle = 'rgba(176, 137, 79, 0.35)';
      g.fill();
    }
    g.font = `600 ${Math.round(15 * px)}px Inter, system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    g.strokeStyle = kept ? '#1d3f72' : '#8a8f99';
    g.lineWidth = 4 * px;
    g.strokeText(String(i + 1), o.centroid[0] * s, o.centroid[1] * s);
    g.fillText(String(i + 1), o.centroid[0] * s, o.centroid[1] * s);
  });
}

function list() {
  const box = $('outlines');
  box.hidden = !outlines.length;
  box.innerHTML = '';
  const head = document.createElement('p');
  head.className = 'gf-outlines-head';
  head.textContent = t('gf.outlines', { n: outlines.length });
  box.appendChild(head);
  outlines.forEach((o, i) => {
    const row = document.createElement('div');
    row.className = 'gf-outline';
    const keep = document.createElement('label');
    keep.className = 'check';
    keep.innerHTML = `<input type="checkbox" data-keep="${i}" ${isKept(o) ? 'checked' : ''} /><span></span>`;
    keep.querySelector('span')!.textContent = t('gf.outline', { i: i + 1, l: fmt(o.length, 0), w: fmt(o.width, 0) });
    const notch = document.createElement('label');
    notch.className = 'check small';
    notch.innerHTML = `<input type="checkbox" data-notch="${i}" ${hasNotch(o) ? 'checked' : ''} ${isKept(o) ? '' : 'disabled'} /><span></span>`;
    notch.querySelector('span')!.textContent = t('gf.notch');
    row.append(keep, notch);
    box.appendChild(row);
  });
}

function changed() {
  drawSheet();
  list();
  onChange();
}

// ---------------------------------------------------------------------------------------------------------------------
// Interaction

function wire() {
  onFile($('file') as HTMLInputElement, $('drop'), (f) => void load(f));
  $('outlines').addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    const k = el.dataset.keep ?? el.dataset.notch;
    if (k === undefined) return;
    const o = outlines[Number(k)];
    if (!o) return;
    toggle(el.dataset.keep !== undefined ? dropped : noNotch, o.centroid);
    changed();
  });
  // Tap an outline on the top view to keep or drop it.
  sheetCanvas().addEventListener('click', (e) => {
    if (!sheet) return;
    const r = sheetCanvas().getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * sheet.canvas.width / sheet.s, y = ((e.clientY - r.top) / r.height) * sheet.canvas.height / sheet.s;
    const hit = outlines.findIndex((o, i) => inside(grown[i] ?? o.ring, x, y));
    if (hit < 0) return;
    toggle(dropped, outlines[hit].centroid);
    changed();
  });
  // Drag the sheet's corners.
  const c = photoCanvas();
  let drag = -1;
  const pos = (e: PointerEvent): Pt => {
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };
  c.addEventListener('pointerdown', (e) => {
    if (!quad || mode !== 'photo') return;
    const p = pos(e);
    const px = c.width / Math.max(1, c.getBoundingClientRect().width);
    let best = -1, bd = 28 * px;
    quad.forEach((q, i) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    if (best < 0) return;
    drag = best;
    c.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  c.addEventListener('pointermove', (e) => {
    if (drag < 0 || !quad) return;
    const [x, y] = pos(e);
    quad[drag] = [Math.min(c.width, Math.max(0, x)), Math.min(c.height, Math.max(0, y))];
    drawPhoto();
  });
  const up = () => {
    if (drag < 0) return;
    drag = -1;
    guessed = false;
    void process();
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', up);
  $('redetect').addEventListener('click', () => {
    if (!img) return;
    const q = detectSheet(img);
    if (q) {
      quad = q;
      guessed = false;
    }
    void process();
  });
  document.querySelectorAll<HTMLButtonElement>('#paper button').forEach((b) =>
    b.addEventListener('click', () => {
      paper = b.dataset.value as Paper;
      document.querySelectorAll('#paper button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      void process();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>('#src-mode button').forEach((b) =>
    b.addEventListener('click', () => {
      setMode(b.dataset.value as Mode);
      void process();
    }),
  );
  for (const id of ['sens', 'sil-w']) $(id).addEventListener('change', () => void process());
  $('clearance').addEventListener('change', async () => {
    await grow();
    drawSheet();
    onChange();
  });
  $('notch-w').addEventListener('change', () => drawSheet());
}

function inside(ring: Pt[], x: number, y: number) {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** Call once; `change` runs whenever the kept outlines or their notches change. */
export function initPhoto(change: () => void) {
  onChange = change;
  wire();
}

/** Redraws the texts of the list (language change). */
export function relabel() {
  if (outlines.length) list();
}
