// Logo or drawing → 3D: colour relief / sign, cookie cutter or stamp. The image is traced in the browser (VTracer),
// nothing is uploaded, and every option is free: up to 8 colours, HD tracing, STL, multicolour 3MF, SVG, embossing.
import { $, baseName, download, fmt, initToolPage, notice, num, onFile, t, trackUse } from './common';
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
      const r = await vectorizeImage(source, { colors, speckle: num('speckle', 4), smooth: num('smooth', 50) / 100, maxSide: hd ? 2000 : 1000 });
      layers = r.layers;
      background = r.background;
      tracedSvg = r.svg;
    } else return;
    const preview = $('trace-preview') as HTMLImageElement;
    preview.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tracedSvg);
    preview.hidden = false;
    $('trace-status').textContent = t('lg.traced', { n: layers.length });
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
  if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') svgSource = await f.text();
  else {
    try {
      source = await createImageBitmap(f);
    } catch {
      return notice($('msg'), t('lg.err.image'));
    }
  }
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

showProduct();
preloadVectorizer().catch(() => {});
initToolPage('logo', () => void build());
