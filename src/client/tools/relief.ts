// Photo relief: a depth map estimated in the browser (Depth Anything V2 Small, Apache 2.0) becomes a printable bas-relief
// (frame, medallion or plaque). Everything that runs in the browser is free. Nothing is uploaded, and no third party is
// contacted: the model (27 MB, 50 MB for WebGPU) and the ONNX runtime are served by our own site
// (scripts/fetch-browser-models.mjs) and cached by the browser.
// Paid option: "HD depth" runs Depth Anything 3 Mono Large on our GPU (server/depth.ts, gpu/depth3.py) and sends back a
// 16-bit depth PNG, from which the same code builds the relief (first try free per account, then a Standard / HD
// switch to compare). The depth map can be downloaded as a 16-bit PNG. Once the relief is built, a card offers the
// same photo as a 3D figurine (image to 3D page; the photo goes along in session storage, see handoff.ts).
// The ONNX runtime of transformers.js 4 (onnxruntime-web WebGPU bundle = the "asyncify" build): its factory (.mjs)
// and binary (.wasm) are emitted by Vite (hashed, under /assets/) and used instead of jsDelivr's copies. Both must
// be set and come from the same build, or the runtime goes to the CDN or hangs.
import ortMjsUrl from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasmUrl from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url';
import { cdnBase } from '../cdn';
import { api, ApiError, type Health, type Me, type ToolJobView } from '../api';
import { buyCredits, isSignedIn, loadMe, onAuthChange, openProDialog, requireSignIn } from '../account';
import { locale } from '../i18n';
import { $, baseName, currentPricing, download, fmt, initToolPage, notice, num, onFile, onHealth, t, trackStep, trackUse } from './common';
import { jobLine, runJob } from './jobs';
import { initUpscale } from './upscale-option';
import { stashPhoto } from './handoff';
import { manifold, toManifold, toSoup } from './manifold';
import { MiniViewer, type Body } from './mini-viewer';
import { lithophaneMesh } from '../../shared/lithophane';
import { decodePng16, encodePng16 } from '../../shared/png16';
import { formatPrice } from '../../shared/pricing';
import { writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
let name = 'relief';
let shape: 'rect' | 'oval' | 'round' = 'rect';
/** Normalised depth (0 far … 1 near), row 0 = top of the image. */
type Depth = { w: number; h: number; d: Float32Array };
let depth: Depth | null = null;
/** Where the depth came from: the browser's model, or the HD model on our GPU. */
let source: 'browser' | 'hd' = 'browser';
/** Both depths of the current photo, so the visitor can switch between them and see what HD changes. */
let browserDepth: Depth | null = null;
let hdDepth: Depth | null = null;
let bodies: Body[] = [];
let photo: File | null = null;
const MAX_SAMPLES = 450_000;

// ---------------------------------------------------------------- depth model (self-hosted)
/** Folder in public/models/ (the revision is part of the name, see scripts/fetch-browser-models.mjs). */
const MODEL = 'depth-anything-v2-small-4472b73';
type DepthPipe = (input: unknown) => Promise<{ predicted_depth: { dims: number[]; data: Float32Array } }>;
let pipe: Promise<DepthPipe> | null = null;

/** Our own copy only: never huggingface.co, never a third-party CDN. `base` = '' (the site) or our backend's /cdn prefix. */
async function buildPipe(base: string, onProgress: (f: number) => void): Promise<DepthPipe> {
  const tf = await import('@huggingface/transformers');
  tf.env.allowRemoteModels = false;
  tf.env.allowLocalModels = true;
  // The model path stays /models/ (transformers.js only checks which files exist for paths, not URLs); downloads are
  // sent to the backend and come back from the site if it fails. The browser cache keys stay on the site's paths.
  tf.env.localModelPath = '/models/';
  tf.env.fetch = base
    ? async (input: string | URL, init?: RequestInit) => {
        const u = new URL(String(input), location.href);
        if (u.origin === location.origin && u.pathname.startsWith('/models/')) {
          try {
            const r = await fetch(base + u.pathname, init);
            if (r.ok || r.status === 206) return r;
          } catch {
            /* backend gone */
          }
        }
        return fetch(input, init);
      }
    : (input: string | URL, init?: RequestInit) => fetch(input, init);
  const at = (u: string) => (base ? base + new URL(u, location.href).pathname : new URL(u, location.href).href);
  const wasm = tf.env.backends.onnx.wasm;
  if (wasm) wasm.wasmPaths = { mjs: at(ortMjsUrl), wasm: at(ortWasmUrl) };
  const progress = (p: { status: string; progress?: number }) => {
    if (p.status === 'progress' && typeof p.progress === 'number') onProgress(p.progress / 100);
  };
  if ('gpu' in navigator) {
    try {
      const p = (await tf.pipeline('depth-estimation', MODEL, { device: 'webgpu', dtype: 'fp16', progress_callback: progress })) as unknown as DepthPipe;
      document.documentElement.dataset.depthDevice = 'webgpu'; // read by scripts/e2e-relief.mjs
      return p;
    } catch {
      /* no usable WebGPU adapter: fall back to WebAssembly */
    }
  }
  const p = (await tf.pipeline('depth-estimation', MODEL, { device: 'wasm', dtype: 'q8', progress_callback: progress })) as unknown as DepthPipe;
  document.documentElement.dataset.depthDevice = 'wasm';
  return p;
}

function loadModel(onProgress: (f: number) => void): Promise<DepthPipe> {
  pipe ??= (async () => {
    // The model and the runtime come from the backend PC when it answers (src/client/cdn.ts), else from the site.
    const cdn = await cdnBase();
    try {
      return await buildPipe(cdn, onProgress);
    } catch (e) {
      if (!cdn) throw e;
      return buildPipe('', onProgress);
    }
  })();
  pipe.catch(() => (pipe = null));
  return pipe;
}

/** Stretches raw depth between its 2nd and 98th percentiles to 0…1. */
function normalise(src: ArrayLike<number>, w: number, h: number) {
  const sorted = Float32Array.from(src).sort();
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = Math.min(1, Math.max(0, (src[i] - lo) / Math.max(1e-6, hi - lo)));
  return { w, h, d };
}

/** Depth of the photo in the browser. */
async function estimate(file: File) {
  const status = $('model-status');
  status.hidden = false;
  status.textContent = t('tr.loading', { pct: 0 });
  const p = await loadModel((f) => (status.textContent = t('tr.loading', { pct: Math.round(f * 100) })));
  status.textContent = t('tr.thinking');
  const url = URL.createObjectURL(file);
  try {
    const out = await p(url);
    const pd = out.predicted_depth;
    const [h, w] = pd.dims.slice(-2);
    depth = browserDepth = normalise(pd.data, w, h);
    hdDepth = null;
    source = 'browser';
  } finally {
    URL.revokeObjectURL(url);
    status.hidden = true;
  }
}

// ---------------------------------------------------------------- geometry
function sample(x: number, y: number): number {
  const { w, h, d } = depth!;
  const fx = Math.min(w - 1, Math.max(0, x * (w - 1))), fy = Math.min(h - 1, Math.max(0, y * (h - 1)));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  return (d[y0 * w + x0] * (1 - tx) + d[y0 * w + x1] * tx) * (1 - ty) + (d[y1 * w + x0] * (1 - tx) + d[y1 * w + x1] * tx) * ty;
}

/** The mesh's sample grid and the depth on it (0 far … 1 near, inverted when asked), row 0 at the top. */
function depthGrid() {
  const W = Math.max(30, num('width', 120));
  const aspect = shape === 'round' ? 1 : depth!.h / depth!.w;
  const res = num('detail', 0.4);
  let cols = Math.max(16, Math.round(W / res));
  let rows = Math.max(16, Math.round(cols * aspect));
  const k = Math.sqrt(Math.min(1, MAX_SAMPLES / (cols * rows)));
  cols = Math.round(cols * k);
  rows = Math.round(rows * k);
  const invert = ($('invert') as HTMLInputElement).checked;
  // Round medallion: the central square of the photo.
  const crop = shape === 'round' ? Math.min(depth!.w, depth!.h) : 0;
  const ox = shape === 'round' ? (depth!.w - crop) / 2 / depth!.w : 0, oy = shape === 'round' ? (depth!.h - crop) / 2 / depth!.h : 0;
  const sx = shape === 'round' ? crop / depth!.w : 1, sy = shape === 'round' ? crop / depth!.h : 1;
  const values = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      const v = sample(ox + (q / (cols - 1)) * sx, oy + (r / (rows - 1)) * sy);
      values[r * cols + q] = invert ? 1 - v : v;
    }
  return { cols, rows, W, H: W * aspect, values };
}

/** Thickness per sample: base + relief × shaped depth, with a flat background and a light smoothing. */
function heightmap() {
  const { cols, rows, W, H, values } = depthGrid();
  const base = Math.max(0.6, num('base', 3));
  const relief = Math.max(0.5, num('relief', 6));
  const flat = num('flat', 15) / 100;
  const frame = shape === 'rect' ? Math.max(0, num('frame', 4)) : 0;
  const raw = new Float32Array(cols * rows);
  for (let i = 0; i < raw.length; i++) raw[i] = Math.max(0, (values[i] - flat) / (1 - flat));
  // Bas-relief look: keep part of the global depth, add back the local detail (depth minus its blur).
  // The global shape is blurred hard (cliffs at the subject's outline become gentle slopes), the detail stays sharp.
  const fine = boxBlur(raw, cols, rows, Math.max(2, Math.round(cols / 45)));
  const wide = Math.max(3, Math.round(cols / 20));
  const global = boxBlur(boxBlur(raw, cols, rows, wide), cols, rows, wide);
  let peak = 1e-6;
  for (let i = 0; i < raw.length; i++) {
    // Detail is clipped so the outline's big jump does not come back as a cliff.
    raw[i] = Math.max(0, global[i] + 1.5 * Math.max(-0.1, Math.min(0.1, raw[i] - fine[i])));
    peak = Math.max(peak, raw[i]);
  }
  for (let i = 0; i < raw.length; i++) raw[i] = Math.min(1, raw[i] / peak);
  // 3 × 3 smoothing: the depth map is noisy at print resolution.
  const thick = new Float32Array(cols * rows);
  const dx = W / (cols - 1), dy = H / (rows - 1);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      let s = 0, n = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const rr = r + j, qq = q + i;
          if (rr < 0 || qq < 0 || rr >= rows || qq >= cols) continue;
          s += raw[rr * cols + qq];
          n++;
        }
      const edge = Math.min(q * dx, W - q * dx, r * dy, H - r * dy);
      thick[r * cols + q] = edge < frame ? base + relief : base + relief * (s / n);
    }
  return { cols, rows, W, H, thick, base, relief };
}

/** Separable box blur of a cols × rows grid (radius r, edges clamped). */
function boxBlur(src: Float32Array, cols: number, rows: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[y * cols + Math.min(cols - 1, Math.max(0, x + k))];
      tmp[y * cols + x] = s / (2 * r + 1);
    }
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[Math.min(rows - 1, Math.max(0, y + k)) * cols + x];
      out[y * cols + x] = s / (2 * r + 1);
    }
  return out;
}

async function build(frameView = false) {
  if (!depth) return;
  notice($('msg'), null);
  const hm = heightmap();
  let soup = lithophaneMesh(hm, 'flat');
  const twoColour = ($('format') as HTMLSelectElement).value === '3mf';
  if (shape !== 'rect' || twoColour) {
    const w = await manifold();
    let m = toManifold(w, soup);
    if (shape !== 'rect') {
      // Cut the oval or the disc out of the panel, then add a raised rim.
      const rx = hm.W / 2, ry = hm.H / 2, top = hm.base + hm.relief;
      const disc = (a: number, b: number, h: number) => w.CrossSection.circle(1, 128).scale([a, b]).translate([rx, ry]).extrude(h);
      const outline = disc(rx, ry, top + 1);
      const cut = m.intersect(outline);
      m.delete();
      m = cut;
      const rim = Math.max(0, num('frame', 4));
      if (rim > 0 && rx > rim + 2) {
        const ring = disc(rx, ry, top).subtract(disc(rx - rim, ry - rim, top + 1));
        const joined = m.add(ring);
        m.delete();
        ring.delete();
        m = joined;
      }
      outline.delete();
    }
    if (twoColour) {
      // Base plate in one colour, relief in the other: two bodies for the AMS.
      const [above, below] = m.splitByPlane([0, 0, 1], hm.base);
      bodies = [{ soup: toSoup(below), color: '#3d4450' }, { soup: toSoup(above), color: '#b0894f' }];
      above.delete();
      below.delete();
    } else bodies = [{ soup: toSoup(m), color: '#d9d4c7' }];
    m.delete();
  } else bodies = [{ soup, color: '#d9d4c7' }];
  const tris = bodies.reduce((n, b) => n + b.soup.length / 9, 0);
  $('out-size').textContent =
    t('tr.result', { size: `${fmt(hm.W, 0)} × ${fmt(hm.H, 0)} × ${fmt(hm.base + hm.relief, 1)}`, tris: fmt(tris, 0) }) +
    (source === 'hd' ? ` · ${t('tr.hd.used')}` : '');
  viewer.show(bodies, frameView);
  $('empty').hidden = true;
  ($('download') as HTMLButtonElement).disabled = false;
  ($('dl-depth') as HTMLButtonElement).disabled = false;
}

let timer = 0;
const later = (frameView = false) => {
  clearTimeout(timer);
  timer = window.setTimeout(() => build(frameView).catch(() => notice($('msg'), t('tr.failed'))), 250);
};

const upscaler = initUpscale({ feature: 'relief', faceSafe: false, onUpscaled: (f) => openPhoto(f) });

onFile($('file') as HTMLInputElement, $('drop'), (file) => void openPhoto(file));

async function openPhoto(file: File) {
  if (!/^image\//.test(file.type)) return notice($('msg'), t('tr.notImage'));
  try {
    const bmp = await createImageBitmap(file);
    upscaler.offer(file, bmp.width, bmp.height);
    bmp.close();
  } catch {
    /* the depth model reports unreadable images */
  }
  name = baseName(file.name);
  photo = file;
  hdDepth = null;
  $('file-name').textContent = file.name;
  const thumb = $('thumb') as HTMLImageElement;
  thumb.src = URL.createObjectURL(file);
  thumb.hidden = false;
  $('progress').hidden = true;
  try {
    await estimate(file);
    await build(true);
    trackUse('relief');
  } catch (e) {
    console.warn(e);
    notice($('msg'), t('tr.failed'));
  }
  renderHd();
}

document.querySelectorAll<HTMLButtonElement>('#shape button').forEach((b) =>
  b.addEventListener('click', () => {
    shape = b.dataset.value as typeof shape;
    document.querySelectorAll('#shape button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    later(true);
  }),
);
for (const id of ['width', 'relief', 'base', 'frame', 'flat', 'invert', 'detail', 'format']) $(id).addEventListener('change', () => later(id === 'width'));
$('flat').addEventListener('input', () => later());
$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  const format = ($('format') as HTMLSelectElement).value as 'stl' | '3mf';
  trackUse('relief');
  trackStep('relief-download');
  const named = bodies.map((b, i) => ({ name: bodies.length > 1 ? (i === 0 ? 'base' : 'relief') : 'relief', soup: b.soup }));
  download(writeModel(format, named, name), `${name}_relief.${format}`, format === 'stl' ? 'model/stl' : 'model/3mf');
});
// The depth map on the mesh's own grid, as a 16-bit greyscale PNG (white = near): for CNC, Blender or a displacement map.
$('dl-depth').addEventListener('click', () => {
  if (!depth) return;
  const g = depthGrid();
  trackUse('relief');
  download(encodePng16(g.cols, g.rows, g.values), `${name}_depth16_${g.cols}x${g.rows}.png`, 'image/png');
});

// ---------------------------------------------------------------- HD depth on our GPU (paid with credits)
let health: Health | null = null;
let me: Me | null = null;
let hdBusy = false;

const selling = () => health?.paymentMode === 'stripe';
const cost = () => currentPricing().reliefHdCredits ?? 1;
const signedOut = () => !!health?.authEnabled && !isSignedIn();
/** The account's first HD depth is free (the server says so in /api/me; signed out, the prices say whether it's on). */
const firstFree = () => selling() && (me ? !!me.freeHdAvailable : signedOut() && !!currentPricing().reliefHdFirstFree);
const canPay = () => !selling() || !!me?.freeHdAvailable || (me?.credits?.total ?? 0) >= cost();
const money = (c: number) => formatPrice(c, locale(), currentPricing().currency);
/** Message for an error code: the relief's own text, else the shared one, else a generic failure. */
function errText(code: string) {
  for (const k of ['tr.err.' + code, 'err.' + code]) {
    const s = t(k);
    if (s !== k) return s;
  }
  return t('err.tool_failed');
}

function renderHd() {
  // Same photo as a 3D figurine on our GPU (image to 3D page), once the relief is there.
  $('fig-box').hidden = !photo || !depth || health?.image3d?.available !== true;
  const box = $('hd-box');
  box.hidden = !photo || !depth || !health || health.reliefHd?.available !== true;
  if (box.hidden) return;
  trackStep('relief-offer');
  const left = me?.credits?.total ?? 0;
  $('price-line').textContent = !selling()
    ? t('tr.hd.priceFree')
    : signedOut()
      ? t(firstFree() ? 'tr.hd.priceFirstSignIn' : 'tr.hd.priceSignIn', { n: cost() })
      : firstFree()
        ? t('tr.hd.priceFirst', { n: cost() })
        : canPay()
          ? t('tr.hd.priceCredits', { n: cost(), left })
          : t('tr.hd.priceNeed', { n: cost(), left });
  // Standard / HD switch once the HD depth of this photo is there.
  $('compare').hidden = !hdDepth;
  document.querySelectorAll('#depth-src button').forEach((b) => b.setAttribute('aria-checked', String((b as HTMLElement).dataset.value === source)));
  const needCredits = selling() && !signedOut() && !!me && !canPay();
  $('credits-box').hidden = !needCredits;
  $('waiver-row').hidden = !needCredits;
  document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) => {
    const pack = currentPricing().packs.find((x) => x.credits === Number(b.dataset.credits));
    b.hidden = !pack;
    if (pack) b.textContent = t('plan.pack', { n: pack.credits, price: money(pack.cents) });
  });
  $('go-pro').hidden = !!me?.pro;
  const btn = $('hd-go') as HTMLButtonElement;
  btn.disabled = hdBusy || !!hdDepth;
  btn.textContent = hdDepth
    ? t('tr.hd.done')
    : signedOut()
      ? t(firstFree() ? 'tr.hd.signInFirst' : 'tr.hd.signIn')
      : !selling()
        ? t('tr.hd.run')
        : firstFree()
          ? t('tr.hd.runFirst')
          : canPay()
            ? t('tr.hd.runCredits', { n: cost() })
            : t('tr.hd.needCredits');
}

async function refreshMe() {
  me = isSignedIn() ? await loadMe(true).catch(() => null) : null;
  renderHd();
}

function hdProgress(f: number, text: string) {
  $('progress').hidden = false;
  ($('bar') as HTMLElement).style.width = `${Math.round(Math.max(0.02, Math.min(1, f)) * 100)}%`;
  $('progress-text').textContent = text;
}

/** The photo as sent to our server: upright, at most 2048 px, JPEG, without EXIF (no GPS or camera data). */
async function uploadCopy(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * s));
  c.height = Math.max(1, Math.round(bmp.height * s));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; // transparent PNGs: white, as the page shows them
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.92));
}

async function runHd() {
  notice($('msg'), null);
  if (!photo || hdBusy) return;
  if (!health) return notice($('msg'), t('err.network'));
  if (signedOut() && !(await requireSignIn())) return notice($('msg'), t('tr.hd.signIn'));
  await refreshMe();
  if (selling() && !canPay()) return notice($('msg'), t('tr.hd.priceNeed', { n: cost(), left: me?.credits?.total ?? 0 }));
  hdBusy = true;
  renderHd();
  const forPhoto = photo;
  try {
    hdProgress(0.02, t('tr.hd.sending'));
    const body = await uploadCopy(forPhoto);
    const v: ToolJobView = await runJob('depth', body, {}, (x) => hdProgress(x.status === 'queued' ? 0.02 : x.fraction, jobLine(x)), `${name}.jpg`);
    if (v.status !== 'done' || !v.files.includes('depth.png')) throw new ApiError(v.error || 'tool_failed');
    const png = decodePng16(new Uint8Array(await api.toolJobFile(v.id, 'depth.png')));
    if (photo !== forPhoto) return; // another photo was opened meanwhile
    const d = new Float32Array(png.w * png.h);
    for (let i = 0; i < d.length; i++) d[i] = png.data[i] / 65535;
    depth = hdDepth = { w: png.w, h: png.h, d };
    source = 'hd';
    hdProgress(1, t('tr.hd.ready', { w: png.w, h: png.h }));
    await build();
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network';
    $('progress').hidden = true;
    notice($('msg'), errText(code));
  } finally {
    hdBusy = false;
    if (selling()) void refreshMe();
    else renderHd();
  }
}

$('hd-go').addEventListener('click', () => {
  trackStep('relief-hd-click');
  void runHd();
});
// Standard ↔ HD: the same settings on either depth, to see what the GPU adds.
document.querySelectorAll<HTMLButtonElement>('#depth-src button').forEach((b) =>
  b.addEventListener('click', () => {
    const want = b.dataset.value === 'hd' ? 'hd' : 'browser';
    const d = want === 'hd' ? hdDepth : browserDepth;
    if (!d || want === source) return;
    depth = d;
    source = want;
    renderHd();
    later();
  }),
);
// "Make a figurine from this photo": the photo goes along inside the browser (handoff.ts), nothing is uploaded here.
$('to-figure').addEventListener('click', async (e) => {
  if (!photo) return;
  e.preventDefault();
  trackStep('relief-fig-click');
  const href = ($('to-figure') as HTMLAnchorElement).href;
  await stashPhoto(photo, name);
  location.assign(href);
});
document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) =>
  b.addEventListener('click', async () => {
    const err = await buyCredits(Number(b.dataset.credits), ($('waiver') as HTMLInputElement).checked);
    if (err) notice($('msg'), err);
  }),
);
$('go-pro').addEventListener('click', () => openProDialog(t('pro.why.relief')));

function labels() {
  const fmtSel = $('format') as HTMLSelectElement;
  fmtSel.options[0].textContent = 'STL';
  fmtSel.options[1].textContent = t('tr.f3mf');
  const det = $('detail') as HTMLSelectElement;
  det.options[0].textContent = t('tr.standard');
  det.options[1].textContent = t('tr.fine');
  renderHd();
}
onAuthChange(() => void refreshMe());
onHealth((h) => {
  health = h;
  void refreshMe();
});
initToolPage('relief', labels);
labels();
