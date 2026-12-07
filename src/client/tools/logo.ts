// Logo or drawing → 3D: colour relief / sign, cookie cutter or stamp. The image is traced in the browser (VTracer),
// nothing is uploaded, and every option is free: up to 8 colours, HD tracing, STL, multicolour 3MF, SVG, embossing.
// Paid option: "AI tracing" sends the image to our GPU, where Unlimited SVG (Baidu, MIT; server/svgtrace.ts,
// gpu/svgtrace.py) redraws it as SVG (text as text, straight lines straight, no scan noise). The page renders that SVG
// and traces the clean picture with the same VTracer code, so every product and setting works unchanged; the AI's own
// SVG is what the SVG download gives then. First try free per account, then credits; a Standard / AI switch compares.
import { api, ApiError, type Health, type Me, type ToolJobView } from '../api';
import { buyCredits, isSignedIn, loadMe, onAuthChange, openProDialog, requireSignIn } from '../account';
import { locale } from '../i18n';
import { $, baseName, currentPricing, download, fmt, initToolPage, notice, num, onFile, onHealth, t, trackUse } from './common';
import { jobLine, runJob } from './jobs';
import { formatPrice } from '../../shared/pricing';
import { manifold } from './manifold';
import { MiniViewer } from './mini-viewer';
import { preloadVectorizer, vectorizeImage, VectorizeError } from './vectorize';
import { buildCookieCutter, buildRelief, buildStamp, Logo3DError, parseSvgShapes, resolveStack, type VectorLayer } from '../../shared/logo3d';
import { writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
let product: 'relief' | 'cutter' | 'stamp' = 'relief';
let source: ImageBitmap | null = null;
let svgSource: string | null = null;
let layers: VectorLayer[] = [];
let background: string | null = null;
let tracedSvg = '';
let name = 'logo';
let bodies: { name: string; soup: Float32Array; color: string }[] = [];
/** AI tracing of the current image: the sanitised SVG from our GPU and its rendering, traced like a photo. */
let aiSvg: string | null = null;
let aiBitmap: ImageBitmap | null = null;
let traceSrc: 'browser' | 'ai' = 'browser';

const checked = (id: string) => ($(id) as HTMLInputElement).checked;

async function trace() {
  notice($('msg'), null);
  const colors = Number(($('colors') as HTMLSelectElement).value);
  const hd = checked('hd');
  $('trace-status').hidden = false;
  $('trace-status').textContent = t('lg.tracing');
  try {
    if (svgSource) {
      const wasm = await manifold();
      layers = resolveStack(wasm, parseSvgShapes(svgSource), { background: null });
      background = null;
      tracedSvg = svgSource;
    } else if (source) {
      const img = traceSrc === 'ai' && aiBitmap ? aiBitmap : source;
      const r = await vectorizeImage(img, { colors, speckle: num('speckle', 4), smooth: num('smooth', 50) / 100, maxSide: hd ? 2000 : 1000 });
      layers = r.layers;
      background = r.background;
      // With AI tracing, the SVG download is the AI's own drawing (text kept as text, editable).
      tracedSvg = img === aiBitmap && aiSvg ? aiSvg : r.svg;
    } else return;
    const preview = $('trace-preview') as HTMLImageElement;
    preview.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tracedSvg);
    preview.hidden = false;
    $('trace-status').textContent = t('lg.traced', { n: layers.length }) + (traceSrc === 'ai' && aiBitmap && !svgSource ? ` · ${t('lg.ai.used')}` : '');
    await build(true);
  } catch (e) {
    console.warn(e);
    $('trace-status').hidden = true;
    const key = e instanceof VectorizeError || e instanceof Logo3DError ? 'lg.err.' + e.message : 'lg.err.trace';
    const text = t(key);
    notice($('msg'), text === key ? t('lg.err.trace') : text);
  }
}

async function build(frame = false) {
  if (!layers.length) return;
  notice($('msg'), null);
  const wasm = await manifold();
  try {
    if (product === 'relief') {
      const r = buildRelief(wasm, layers, { widthMm: num('width', 100), baseMm: num('base', 3), layerMm: num('layer', 1), border: checked('border'), plate: ($('plate') as HTMLSelectElement).value as 'rect' | 'outline', plateColor: background ?? undefined });
      bodies = r.bodies.map((b) => ({ name: b.name, soup: b.mesh, color: b.color }));
    } else if (product === 'cutter') {
      const r = buildCookieCutter(wasm, layers, { widthMm: num('width', 80), heightMm: num('height', 15), bladeMm: num('blade', 0.8), flangeMm: num('flange', 4), inner: checked('inner') });
      bodies = [{ name: 'cookie_cutter', soup: r.mesh, color: '#b0894f' }];
    } else {
      const r = buildStamp(wasm, layers, { widthMm: num('width', 50), reliefMm: num('relief', 2), baseMm: num('stamp-base', 4), handle: checked('handle') });
      bodies = [{ name: 'stamp', soup: r.mesh, color: '#3b5f8f' }];
    }
  } catch (e) {
    console.warn(e);
    return notice($('msg'), t('lg.err.build'));
  }
  const all = bodies.reduce((m, b) => {
    for (let i = 0; i < b.soup.length; i += 3) for (let a = 0; a < 3; a++) (m.min[a] = Math.min(m.min[a], b.soup[i + a])), (m.max[a] = Math.max(m.max[a], b.soup[i + a]));
    return m;
  }, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
  viewer.show(bodies, frame);
  $('empty').hidden = true;
  $('badge').hidden = false;
  $('badge').textContent = `${all.max.map((v, i) => fmt(v - all.min[i], 0)).join(' × ')} mm`;
  ($('download') as HTMLButtonElement).disabled = false;
}

function showProduct() {
  for (const p of ['relief', 'cutter', 'stamp']) $(`opt-${p}`).hidden = p !== product;
  // Sensible width per product.
  ($('width') as HTMLInputElement).value = String(product === 'relief' ? 100 : product === 'cutter' ? 80 : 50);
}

onFile($('file') as HTMLInputElement, $('drop'), async (f) => {
  notice($('msg'), null);
  name = baseName(f.name);
  $('file-name').textContent = f.name;
  svgSource = null;
  source = null;
  aiSvg = null;
  aiBitmap?.close();
  aiBitmap = null;
  traceSrc = 'browser';
  $('progress').hidden = true;
  if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') svgSource = await f.text();
  else {
    try {
      source = await createImageBitmap(f);
    } catch {
      return notice($('msg'), t('lg.err.image'));
    }
  }
  renderAi();
  await trace();
  trackUse('logo');
});

document.querySelectorAll<HTMLButtonElement>('#product button').forEach((b) =>
  b.addEventListener('click', () => {
    product = b.dataset.value as typeof product;
    document.querySelectorAll('#product button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    showProduct();
    void build(true);
  }),
);
for (const id of ['colors', 'hd', 'speckle', 'smooth']) $(id).addEventListener('change', () => void trace());
for (const id of ['width', 'base', 'layer', 'border', 'plate', 'height', 'blade', 'flange', 'inner', 'relief', 'stamp-base', 'handle']) $(id).addEventListener('change', () => void build(id === 'width'));

$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  const format = ($('format') as HTMLSelectElement).value;
  const file = `${name}_${product}`;
  if (format === 'svg') download(new TextEncoder().encode(tracedSvg), `${name}.svg`, 'image/svg+xml');
  else if (format === '3mf') download(writeModel('3mf', bodies, file), `${file}.3mf`, 'model/3mf');
  else download(writeModel('stl', bodies, file), `${file}.stl`, 'model/stl');
});

// ---------------------------------------------------------------- AI tracing on our GPU (paid with credits)
let health: Health | null = null;
let me: Me | null = null;
let aiBusy = false;

const selling = () => health?.paymentMode === 'stripe';
const cost = () => currentPricing().svgTraceCredits ?? 1;
const signedOut = () => !!health?.authEnabled && !isSignedIn();
/** The account's first AI tracing is free (the server says so in /api/me; signed out, the prices say whether it's on). */
const firstFree = () => selling() && (me ? !!me.freeSvgAvailable : signedOut() && !!currentPricing().svgTraceFirstFree);
const canPay = () => !selling() || !!me?.freeSvgAvailable || (me?.credits?.total ?? 0) >= cost();
const money = (c: number) => formatPrice(c, locale(), currentPricing().currency);
/** Message for an error code: the logo page's own text, else the shared one, else a generic failure. */
function errText(code: string) {
  for (const k of ['lg.err.' + code, 'err.' + code]) {
    const s = t(k);
    if (s !== k) return s;
  }
  return t('err.tool_failed');
}

function renderAi() {
  const box = $('ai-box');
  box.hidden = !source || !health || health.svgTrace?.available !== true;
  if (box.hidden) return;
  const left = me?.credits?.total ?? 0;
  $('price-line').textContent = !selling()
    ? t('lg.ai.priceFree')
    : signedOut()
      ? t(firstFree() ? 'lg.ai.priceFirstSignIn' : 'lg.ai.priceSignIn', { n: cost() })
      : firstFree()
        ? t('lg.ai.priceFirst', { n: cost() })
        : canPay()
          ? t('lg.ai.priceCredits', { n: cost(), left })
          : t('lg.ai.priceNeed', { n: cost(), left });
  $('compare').hidden = !aiBitmap;
  document.querySelectorAll('#trace-src button').forEach((b) => b.setAttribute('aria-checked', String((b as HTMLElement).dataset.value === traceSrc)));
  const needCredits = selling() && !signedOut() && !!me && !canPay();
  $('credits-box').hidden = !needCredits;
  $('waiver-row').hidden = !needCredits;
  document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) => {
    const pack = currentPricing().packs.find((x) => x.credits === Number(b.dataset.credits));
    b.hidden = !pack;
    if (pack) b.textContent = t('plan.pack', { n: pack.credits, price: money(pack.cents) });
  });
  $('go-pro').hidden = !!me?.pro;
  const btn = $('ai-go') as HTMLButtonElement;
  btn.disabled = aiBusy || !!aiBitmap;
  btn.textContent = aiBitmap
    ? t('lg.ai.done')
    : signedOut()
      ? t(firstFree() ? 'lg.ai.signInFirst' : 'lg.ai.signIn')
      : !selling()
        ? t('lg.ai.run')
        : firstFree()
          ? t('lg.ai.runFirst')
          : canPay()
            ? t('lg.ai.runCredits', { n: cost() })
            : t('lg.ai.needCredits');
}

async function refreshMe() {
  me = isSignedIn() ? await loadMe(true).catch(() => null) : null;
  renderAi();
}

function aiProgress(f: number, text: string) {
  $('progress').hidden = false;
  ($('bar') as HTMLElement).style.width = `${Math.round(Math.max(0.02, Math.min(1, f)) * 100)}%`;
  $('progress-text').textContent = text;
}

/** The image as sent to our server: at most 2048 px (the model works at 2048), PNG so lines and text stay crisp,
 * re-encoded from a canvas, so without EXIF. Transparent areas become white, as the model expects. */
async function uploadCopy(img: ImageBitmap): Promise<Blob> {
  const s = Math.min(1, 2048 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * s));
  c.height = Math.max(1, Math.round(img.height * s));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/png'));
}

/** Renders an SVG at most `side` px on its long side, on white. The browser draws text, strokes and transforms that
 * the 3D parser does not read; VTracer then traces the clean picture. */
async function renderSvg(svg: string, side = 2000): Promise<ImageBitmap> {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg') throw new ApiError('incomplete_svg');
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const ow = parseFloat(root.getAttribute('width') || '') || 0;
  const oh = parseFloat(root.getAttribute('height') || '') || 0;
  const hasVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const vw = hasVb ? vb[2] : ow || 1;
  const vh = hasVb ? vb[3] : oh || 1;
  if (!hasVb) root.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  // Line drawings (plans, CAD) come with hairline strokes (~0.3 % of the width): too thin to trace or to print.
  // Strokes are widened to at least 0.8 % of the long side (0.8 mm on a 100 mm plate) for the 3D only; the SVG
  // download keeps the AI's own widths.
  const minStroke = 0.008 * Math.max(vw, vh);
  root.setAttribute('stroke-width', String(Math.max(minStroke, parseFloat(root.getAttribute('stroke-width') || '') || 0)));
  root.querySelectorAll('[stroke-width], [style*="stroke-width"]').forEach((el) => {
    const sw = parseFloat(el.getAttribute('stroke-width') || '');
    if (!Number.isNaN(sw) && sw < minStroke) el.setAttribute('stroke-width', String(minStroke));
    const st = el.getAttribute('style');
    if (st) el.setAttribute('style', st.replace(/stroke-width\s*:\s*([\d.]+)[a-z]*/gi, (m, v) => (parseFloat(v) < minStroke ? `stroke-width:${minStroke}` : m)));
  });
  // Text is filled, not stroked: an outline in its own colour gives the letters a printable weight.
  root.querySelectorAll('text').forEach((el) => {
    let fill: string | null = null;
    for (let n: Element | null = el; n && !fill; n = n.parentElement) fill = n.getAttribute('fill');
    el.setAttribute('stroke', fill && fill !== 'none' ? fill : '#000');
    el.setAttribute('stroke-width', String(minStroke * 0.5));
    el.setAttribute('stroke-linejoin', 'round');
  });
  const k = side / Math.max(vw, vh);
  const w = Math.max(1, Math.round(vw * k));
  const h = Math.max(1, Math.round(vh * k));
  root.setAttribute('width', String(w));
  root.setAttribute('height', String(h));
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  return createImageBitmap(c);
}

async function runAi() {
  notice($('msg'), null);
  if (!source || aiBusy) return;
  if (!health) return notice($('msg'), t('err.network'));
  if (signedOut() && !(await requireSignIn())) return notice($('msg'), t('lg.ai.signIn'));
  await refreshMe();
  if (selling() && !canPay()) return notice($('msg'), t('lg.ai.priceNeed', { n: cost(), left: me?.credits?.total ?? 0 }));
  aiBusy = true;
  renderAi();
  const forImage = source;
  try {
    aiProgress(0.02, t('lg.ai.sending'));
    const body = await uploadCopy(forImage);
    const kind = ($('ai-kind') as HTMLSelectElement).value === 'photo' ? 'photo' : 'drawing';
    const v: ToolJobView = await runJob('svgtrace', body, { kind }, (x) => aiProgress(x.status === 'queued' ? 0.02 : x.fraction, jobLine(x)), `${name}.png`);
    if (v.status !== 'done' || !v.files.includes('trace.svg')) throw new ApiError(v.error || 'tool_failed');
    const svg = new TextDecoder().decode(await api.toolJobFile(v.id, 'trace.svg'));
    const bmp = await renderSvg(svg);
    if (source !== forImage) return bmp.close(); // another image was opened meanwhile
    aiSvg = svg;
    aiBitmap = bmp;
    traceSrc = 'ai';
    aiProgress(1, t('lg.ai.ready'));
    await trace();
    $('progress').hidden = true;
  } catch (e) {
    console.warn(e);
    const code = e instanceof ApiError ? e.code : 'network';
    $('progress').hidden = true;
    notice($('msg'), errText(code));
  } finally {
    aiBusy = false;
    if (selling()) void refreshMe();
    else renderAi();
  }
}

$('ai-go').addEventListener('click', () => void runAi());
// Standard ↔ AI: the same settings on either picture, to see what the GPU changes.
document.querySelectorAll<HTMLButtonElement>('#trace-src button').forEach((b) =>
  b.addEventListener('click', () => {
    const want = b.dataset.value === 'ai' ? 'ai' : 'browser';
    if (want === traceSrc || (want === 'ai' && !aiBitmap)) return;
    traceSrc = want;
    renderAi();
    void trace();
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) =>
  b.addEventListener('click', async () => {
    const err = await buyCredits(Number(b.dataset.credits), ($('waiver') as HTMLInputElement).checked);
    if (err) notice($('msg'), err);
  }),
);
$('go-pro').addEventListener('click', () => openProDialog(t('pro.why.logoAi')));
onAuthChange(() => void refreshMe());
onHealth((h) => {
  health = h;
  void refreshMe();
});

showProduct();
preloadVectorizer().catch(() => {});
initToolPage('logo', () => {
  void build();
  renderAi();
});
