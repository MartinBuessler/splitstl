// Logo or drawing → vector layers, in the browser. The image is quantised here (k-means, background from the border or
// the transparency), traced by VTracer (official WebAssembly build, MIT OR Apache-2.0) in a worker, then the stacked
// VTracer paths become the visible region of each colour (src/shared/logo3d.ts, manifold-3d).
// The npm package is a Node build (it reads its .wasm with require('fs')): its unmodified glue runs in a blob worker
// with a tiny require() shim, so nothing is evaluated on the page and a long trace never blocks the UI.
import vtracerGlue from '@visioncortex/vtracer/pkg/vtracer_wasm.js?raw';
import vtracerWasmUrl from '@visioncortex/vtracer/pkg/vtracer_wasm_bg.wasm?url';
import { normColor, parseSvgShapes, resolveStack, type Ring, type VectorLayer } from '../../shared/logo3d';
import { manifold } from './manifold';

export type { VectorLayer } from '../../shared/logo3d';

export interface VectorizeOptions {
  /** 1 = black & white silhouette; 2..8 = number of colour layers (the background is not counted). */
  colors: number;
  /** Speckle filter: patches smaller than about speckle × speckle source pixels are dropped (VTracer filterSpeckle). */
  speckle: number;
  /** 0 = crisp corners and detail, 1 = smooth flowing curves. */
  smooth: number;
  /** Longest side the image is traced at: larger images are reduced, small ones enlarged to 600 px. Default 1000, max 2000. */
  maxSide?: number;
  /** 'auto' (default): colour of the border or transparency; 'none': keep every colour; or a '#rrggbb' to remove. */
  background?: string;
}

export interface VectorizeResult {
  /** Foreground colours in paint order (underlying shapes first), polygons in source image px (y down). */
  layers: VectorLayer[];
  /** Background colour (suggested plate colour); null with background 'none'. */
  background: string | null;
  /** The background was transparent. */
  transparent: boolean;
  /** Source image size (the coordinate space of the polygons). */
  width: number;
  height: number;
  /** VTracer's SVG of the quantised image, at the traced size (`traceWidth` × `traceHeight`). */
  svg: string;
  traceWidth: number;
  traceHeight: number;
  ms: { prepare: number; trace: number; stack: number; total: number };
}

export class VectorizeError extends Error {}

/** Largest source accepted (pixels); bigger images should be reduced before. */
export const MAX_SOURCE_PIXELS = 40e6;
export const MAX_COLORS = 8;

// ---------------------------------------------------------------------------------------------------------------
// VTracer worker

const WORKER_MAIN = `
let api = null;
self.onmessage = (e) => {
  const d = e.data;
  try {
    if (d.type === 'init') {
      const bytes = new Uint8Array(d.wasm);
      api = __vtracer({}, (name) => {
        if (name === 'fs') return { readFileSync: () => bytes };
        throw new Error('vtracer requires ' + name);
      }, '.');
      self.postMessage({ id: d.id, ok: true });
      return;
    }
    const t = performance.now();
    const svg = api.vectorize_rgba(new Uint8Array(d.rgba), d.width, d.height, d.options);
    self.postMessage({ id: d.id, ok: true, svg, ms: performance.now() - t });
  } catch (err) {
    self.postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) });
  }
};
`;

interface Reply {
  id: number;
  ok: boolean;
  svg?: string;
  ms?: number;
  error?: string;
}

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();

function call(msg: Record<string, unknown>, transfer: Transferable[] = [], timeoutMs = 30000): Promise<Reply> {
  const w = worker;
  if (!w) return Promise.reject(new VectorizeError('vtracer_unavailable'));
  const id = nextId++;
  return new Promise<Reply>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      disposeVectorizer();
      reject(new VectorizeError('vectorize_timeout'));
    }, timeoutMs);
    pending.set(id, {
      resolve: (r) => {
        clearTimeout(timer);
        if (r.ok) resolve(r);
        else reject(new VectorizeError(r.error || 'vectorize_failed'));
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    w.postMessage({ ...msg, id }, transfer);
  });
}

function startWorker(): Promise<void> {
  if (ready) return ready;
  const p = (ready = (async () => {
    const res = await fetch(vtracerWasmUrl);
    if (!res.ok) throw new VectorizeError('vtracer_wasm');
    const wasm = await res.arrayBuffer();
    // The package's own glue, wrapped in a function that receives exports / require / __dirname.
    const src = `function __vtracer(exports, require, __dirname) {\n${vtracerGlue}\nreturn exports;\n}\n${WORKER_MAIN}`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = (e: MessageEvent<Reply>) => {
      const p = pending.get(e.data.id);
      if (p) {
        pending.delete(e.data.id);
        p.resolve(e.data);
      }
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new VectorizeError(e.message || 'vtracer_worker'));
      pending.clear();
      disposeVectorizer();
    };
    await call({ type: 'init', wasm }, [wasm], 20000);
  })());
  p.catch(() => {
    if (ready === p) disposeVectorizer();
  });
  return p;
}

/** Starts the VTracer worker and manifold-3d ahead of time (e.g. when the page opens or a file is chosen). */
export async function preloadVectorizer(): Promise<void> {
  await Promise.all([startWorker(), manifold()]);
}

/** Stops the VTracer worker (it restarts on the next call). */
export function disposeVectorizer() {
  worker?.terminate();
  worker = null;
  ready = null;
  for (const p of pending.values()) p.reject(new VectorizeError('vectorize_cancelled'));
  pending.clear();
}

/** Raw VTracer call (RGBA8 pixels → SVG string) in the worker. Options: see @visioncortex/vtracer index.d.ts. */
export async function traceRGBA(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, options: Record<string, unknown>): Promise<{ svg: string; ms: number }> {
  await startWorker();
  const copy = new Uint8Array(rgba); // transferred to the worker
  const r = await call({ type: 'trace', rgba: copy.buffer, width, height, options }, [copy.buffer]);
  return { svg: r.svg ?? '', ms: r.ms ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Image → quantised pixels

type Source = ImageData | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | HTMLImageElement;

function canvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function ctx2d(c: HTMLCanvasElement | OffscreenCanvas) {
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) throw new VectorizeError('no_canvas');
  return g;
}

function sourceSize(src: Source): [number, number] {
  if (src instanceof ImageData) return [src.width, src.height];
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  return [src.width, src.height];
}

/** Draws the source at w × h (smoothed) and returns its RGBA pixels. */
function pixelsAt(src: Source, w: number, h: number): Uint8ClampedArray {
  let img: CanvasImageSource;
  const [sw, sh] = sourceSize(src);
  if (src instanceof ImageData) {
    if (sw === w && sh === h) return src.data;
    const c = canvas(sw, sh);
    ctx2d(c).putImageData(src, 0, 0);
    img = c;
  } else img = src;
  const c = canvas(w, h);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.clearRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

// Perceptual-ish weights on sRGB (cheap "redmean"-like distance).
const WR = 2, WG = 4, WB = 3;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
const parseHex = (s: string): [number, number, number] => {
  const h = normColor(s);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
};

interface Quantised {
  /** RGBA of the quantised image (exact palette colours). */
  rgba: Uint8ClampedArray;
  /** Palette as '#rrggbb'; `bg` is its background index, or -1. */
  palette: string[];
  bg: number;
  transparent: boolean;
  /** Real background colour of the image (null when transparent or kept). */
  background: string | null;
}

/** Most common colour of the image border (4-bit buckets), or null when the border is mostly transparent. */
function borderColour(px: Uint8ClampedArray, w: number, h: number): { rgb: [number, number, number] | null; transparent: boolean } {
  const sums = new Map<number, [number, number, number, number]>();
  let total = 0, clear = 0;
  const visit = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    total++;
    if (px[i + 3] < 128) {
      clear++;
      return;
    }
    const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    const s = sums.get(key) ?? [0, 0, 0, 0];
    s[0] += px[i];
    s[1] += px[i + 1];
    s[2] += px[i + 2];
    s[3]++;
    sums.set(key, s);
  };
  for (let x = 0; x < w; x++) {
    visit(x, 0);
    visit(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    visit(0, y);
    visit(w - 1, y);
  }
  if (clear > 0.25 * total) return { rgb: null, transparent: true };
  let best: [number, number, number, number] | null = null;
  for (const s of sums.values()) if (!best || s[3] > best[3]) best = s;
  return { rgb: best ? [best[0] / best[3], best[1] / best[3], best[2] / best[3]] : [255, 255, 255], transparent: false };
}

function quantise(px: Uint8ClampedArray, w: number, h: number, colors: number, background: string): Quantised {
  const n = w * h;
  const border = borderColour(px, w, h);
  const keepAll = background === 'none';
  const transparent = !keepAll && border.transparent && !/^#/.test(background);
  let bgRgb: [number, number, number] | null = keepAll ? null : /^#/.test(background) ? parseHex(background) : border.rgb;
  if (transparent) bgRgb = null;

  // Samples of opaque pixels for the clustering.
  const stride = Math.max(1, Math.floor(n / 60000));
  const samples: number[] = [];
  for (let p = 0; p < n; p += stride) if (px[p * 4 + 3] >= 128) samples.push(px[p * 4], px[p * 4 + 1], px[p * 4 + 2]);
  const ns = samples.length / 3;
  if (!ns) throw new VectorizeError('empty_image');
  const label = new Uint8Array(n);

  if (colors === 1) {
    // Silhouette: foreground = opaque (transparent background) or far enough from the background colour (Otsu).
    let thr = 0;
    const ref = bgRgb ?? [255, 255, 255];
    const dist = (r: number, g: number, b: number) => Math.sqrt((WR * (r - ref[0]) ** 2 + WG * (g - ref[1]) ** 2 + WB * (b - ref[2]) ** 2) / (WR + WG + WB));
    if (!transparent) {
      const hist = new Float64Array(256);
      for (let s = 0; s < ns; s++) hist[Math.min(255, Math.floor(dist(samples[s * 3], samples[s * 3 + 1], samples[s * 3 + 2])))]++;
      let sum = 0, sumB = 0, wB = 0, best = -1;
      for (let i = 0; i < 256; i++) sum += i * hist[i];
      for (let i = 0; i < 256; i++) {
        wB += hist[i];
        if (!wB) continue;
        const wF = ns - wB;
        if (!wF) break;
        sumB += i * hist[i];
        const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
        if (between > best) {
          best = between;
          thr = i;
        }
      }
      thr = Math.max(thr, 24);
    }
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      label[p] = px[i + 3] >= 128 && (transparent || dist(px[i], px[i + 1], px[i + 2]) > thr) ? 1 : 0;
    }
    const out = new Uint8ClampedArray(n * 4);
    for (let p = 0; p < n; p++) {
      const v = label[p] ? 0 : 255;
      out[p * 4] = out[p * 4 + 1] = out[p * 4 + 2] = v;
      out[p * 4 + 3] = 255;
    }
    return { rgba: out, palette: ['#ffffff', '#000000'], bg: 0, transparent, background: bgRgb ? hex(...bgRgb) : null };
  }

  // k-means (k-means++ seeding, seeded so results are repeatable); the background is a fixed seed.
  const k = Math.min(colors + (bgRgb ? 1 : 0), 9);
  const cent: number[][] = [];
  if (bgRgb) cent.push([...bgRgb]);
  const rnd = mulberry32(12345);
  const d2 = (s: number, c: number[]) => {
    const dr = samples[s * 3] - c[0], dg = samples[s * 3 + 1] - c[1], db = samples[s * 3 + 2] - c[2];
    return WR * dr * dr + WG * dg * dg + WB * db * db;
  };
  const md = new Float64Array(ns).fill(Infinity);
  if (!cent.length) cent.push([samples[0], samples[1], samples[2]].map(Number));
  while (cent.length < k) {
    let tot = 0;
    const c = cent[cent.length - 1];
    for (let s = 0; s < ns; s++) {
      md[s] = Math.min(md[s], d2(s, c));
      tot += md[s];
    }
    if (tot <= 0) break;
    let r = rnd() * tot, pick = ns - 1;
    for (let s = 0; s < ns; s++) {
      r -= md[s];
      if (r <= 0) {
        pick = s;
        break;
      }
    }
    cent.push([samples[pick * 3], samples[pick * 3 + 1], samples[pick * 3 + 2]]);
  }
  const assign = new Uint8Array(ns);
  const lloyd = (iters: number) => {
    for (let it = 0; it < iters; it++) {
      const acc = cent.map(() => [0, 0, 0, 0]);
      let moved = 0;
      for (let s = 0; s < ns; s++) {
        let b = 0, bd = Infinity;
        for (let c = 0; c < cent.length; c++) {
          const d = d2(s, cent[c]);
          if (d < bd) {
            bd = d;
            b = c;
          }
        }
        if (assign[s] !== b) moved++;
        assign[s] = b;
        const a = acc[b];
        a[0] += samples[s * 3];
        a[1] += samples[s * 3 + 1];
        a[2] += samples[s * 3 + 2];
        a[3]++;
      }
      acc.forEach((a, c) => {
        if (a[3]) cent[c] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
      });
      if (!moved && it > 0) break;
    }
    const counts = new Array(cent.length).fill(0);
    for (let s = 0; s < ns; s++) counts[assign[s]]++;
    return counts;
  };
  let counts = lloyd(16);
  // Fewer colours than asked when the image has fewer: drop near-empty clusters, merge near-identical ones.
  // The background stays at index 0 (b > a, so it is never the one removed).
  const isBg = (i: number) => bgRgb !== null && i === 0;
  for (let changed = true; changed && cent.length > 1; ) {
    changed = false;
    for (let i = cent.length - 1; i >= 0 && cent.length > 1; i--)
      if (!isBg(i) && counts[i] < 0.002 * ns) {
        cent.splice(i, 1);
        counts.splice(i, 1);
        changed = true;
      }
    pairs: for (let a = 0; a < cent.length; a++)
      for (let b = a + 1; b < cent.length; b++) {
        const dr = cent[a][0] - cent[b][0], dg = cent[a][1] - cent[b][1], db = cent[a][2] - cent[b][2];
        if (WR * dr * dr + WG * dg * dg + WB * db * db < (WR + WG + WB) * 20 * 20) {
          cent.splice(b, 1);
          changed = true;
          break pairs;
        }
      }
    if (changed) counts = lloyd(4);
  }
  // Every pixel → nearest centroid (transparent pixels → background).
  const bgLabel = bgRgb ? 0 : cent.length; // transparent: an extra background label after the colours
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (px[i + 3] < 128 && !keepAll) {
      label[p] = bgLabel;
      continue;
    }
    let b = 0, bd = Infinity;
    for (let c = 0; c < cent.length; c++) {
      const dr = px[i] - cent[c][0], dg = px[i + 1] - cent[c][1], db = px[i + 2] - cent[c][2];
      const d = WR * dr * dr + WG * dg * dg + WB * db * db;
      if (d < bd) {
        bd = d;
        b = c;
      }
    }
    label[p] = b;
  }
  modeFilter(label, w, h, cent.length + 1);
  const palette = cent.map((c) => hex(c[0], c[1], c[2]));
  let bg = bgRgb ? 0 : -1;
  if (!bgRgb && !keepAll) {
    // Transparent background: a key colour far from every logo colour.
    const keys = ['#ffffff', '#000000', '#ff00ff', '#00ff00', '#00ffff', '#808080'];
    let best = keys[0], bestD = -1;
    for (const kc of keys) {
      const [r, g, b2] = parseHex(kc);
      const d = Math.min(...cent.map((c) => WR * (r - c[0]) ** 2 + WG * (g - c[1]) ** 2 + WB * (b2 - c[2]) ** 2));
      if (d > bestD) {
        bestD = d;
        best = kc;
      }
    }
    palette.push(best);
    bg = palette.length - 1;
  }
  // Duplicate hex strings after rounding would merge two layers in VTracer: nudge them apart.
  for (let i = 1; i < palette.length; i++)
    while (palette.slice(0, i).includes(palette[i])) {
      const [r, g, b2] = parseHex(palette[i]);
      palette[i] = hex(r ^ 1, g, b2);
    }
  const rgbs = palette.map(parseHex);
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < n; p++) {
    const c = rgbs[label[p]] ?? rgbs[bg >= 0 ? bg : 0];
    out[p * 4] = c[0];
    out[p * 4 + 1] = c[1];
    out[p * 4 + 2] = c[2];
    out[p * 4 + 3] = 255;
  }
  return { rgba: out, palette, bg, transparent, background: bgRgb ? palette[0] : null };
}

/** Removes 1-px fringes (anti-aliasing between two colours read as a third) and isolated pixels: 3×3 majority. */
function modeFilter(label: Uint8Array, w: number, h: number, k: number) {
  const src = label.slice();
  const cnt = new Uint16Array(k + 1);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, c = src[i];
      if (src[i - 1] === c && src[i + 1] === c && src[i - w] === c && src[i + w] === c) continue;
      cnt.fill(0);
      for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx++) cnt[src[i + dy + dx]]++;
      if (cnt[c] > 3) continue;
      let b = c;
      for (let j = 0; j < cnt.length; j++) if (cnt[j] > cnt[b]) b = j;
      label[i] = b;
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Public API

/** Vectorizes an image into colour layers (see VectorizeResult). */
export async function vectorizeImage(image: Source, opts: VectorizeOptions): Promise<VectorizeResult> {
  const t0 = performance.now();
  const [sw, sh] = sourceSize(image);
  if (!(sw > 0 && sh > 0)) throw new VectorizeError('empty_image');
  if (sw * sh > MAX_SOURCE_PIXELS) throw new VectorizeError('image_too_large');
  const colors = Math.round(Math.min(MAX_COLORS, Math.max(1, opts.colors || 1)));
  const smooth = Math.min(1, Math.max(0, Number.isFinite(opts.smooth) ? opts.smooth : 0.5));
  const maxSide = Math.min(2000, Math.max(200, opts.maxSide ?? 1000));
  const longest = Math.max(sw, sh);
  const scale = longest > maxSide ? maxSide / longest : longest < 600 ? Math.min(4, 600 / longest) : 1;
  const tw = Math.max(1, Math.round(sw * scale)), th = Math.max(1, Math.round(sh * scale));
  const sx = sw / tw, sy = sh / th;

  const px = pixelsAt(image, tw, th);
  const q = quantise(px, tw, th, colors, (opts.background ?? 'auto').trim().toLowerCase());
  const t1 = performance.now();

  const speckle = Math.max(0, Math.min(64, Math.round((Number.isFinite(opts.speckle) ? opts.speckle : 4) / Math.sqrt(sx * sy))));
  const vtOptions: Record<string, unknown> = {
    clustering: colors === 1 ? 'bw' : 'color-cluster',
    hierarchical: 'stacked',
    mode: 'spline',
    filterSpeckle: speckle,
    colorPrecision: 8,
    cornerThreshold: Math.round(30 + 90 * smooth),
    lengthThreshold: 3 + 6 * smooth,
    spliceThreshold: 45,
    maxIterations: 10,
    pathPrecision: 2,
  };
  if (smooth > 0.5) vtOptions.simplify = (smooth - 0.5) * 3;
  if (colors > 1) vtOptions.palette = q.palette;
  const traced = await traceRGBA(q.rgba, tw, th, vtOptions);
  const t2 = performance.now();

  // Paths → rings in source pixels → visible region per colour.
  const shapes = parseSvgShapes(traced.svg, 0.3);
  for (const s of shapes) s.rings = s.rings.map((r) => r.map(([x, y]) => [x * sx, y * sy]) as Ring);
  const wasm = await manifold();
  const background = colors === 1 ? null : q.bg >= 0 ? q.palette[q.bg] : null;
  const layers = resolveStack(wasm, shapes, { background, minAreaPx: Math.max(2, speckle * speckle * sx * sy) });
  const t3 = performance.now();
  return {
    layers,
    background: q.background,
    transparent: q.transparent,
    width: sw,
    height: sh,
    svg: traced.svg,
    traceWidth: tw,
    traceHeight: th,
    ms: { prepare: t1 - t0, trace: t2 - t1, stack: t3 - t2, total: t3 - t0 },
  };
}

/** Vectorizes an image: one layer per colour (merged VTracer paths), polygons = outer rings and holes in px, y down. */
export async function vectorize(image: ImageData | HTMLCanvasElement, opts: VectorizeOptions): Promise<VectorLayer[]> {
  return (await vectorizeImage(image, opts)).layers;
}
