// Lithophane maker: image → closed printable relief. Flat or curved panel, cylinder (with an optional night-light
// base for an LED tea light), Christmas ornament (circle, heart or star, framed, with a loop) and ball (tea-light
// opening, hanging tab). Everything runs in the browser and is free; only the optional AI upscale uses our GPU.
import { $, baseName, download, fmt, initToolPage, notice, num, onFile, t, trackUse } from './common';
import { initUpscale } from './upscale-option';
import { MiniViewer } from './mini-viewer';
import { manifold } from './manifold';
import { soupToSTL } from '../../shared/stl';
import { ballMesh, lampMinWidth, lithophaneMesh, ornamentMesh, thicknessOf, type Heightmap, type OrnamentOutline, type Picture } from '../../shared/lithophane';

type Shape = 'flat' | 'curved' | 'cylinder' | 'ornament' | 'ball';
type Base = 'none' | 'recess' | 'hole';

const viewer = new MiniViewer($('stage'));
let image: ImageBitmap | null = null;
let name = 'lithophane';
let shape: Shape = 'flat';
let outline: OrnamentOutline = 'circle';
let soup: Float32Array | null = null;
let seq = 0;
const MAX_SAMPLES = 400_000;
const checked = (id: string) => ($(id) as HTMLInputElement).checked;
const baseMode = () => ($('lamp-base') as HTMLSelectElement).value as Base;
const lamp = () => shape === 'cylinder' && baseMode() !== 'none';

/** The photo as darkness 0..1 (1 = thick) at cols × rows, row 0 = top; "invert" swaps light and dark. */
function picture(cols: number, rows: number): Picture {
  const c = document.createElement('canvas');
  c.width = cols;
  c.height = rows;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cols, rows);
  g.drawImage(image!, 0, 0, cols, rows);
  const px = g.getImageData(0, 0, cols, rows).data;
  const invert = checked('invert');
  const dark = new Float32Array(cols * rows);
  for (let i = 0; i < dark.length; i++) {
    const lum = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
    dark[i] = invert ? lum : 1 - lum;
  }
  return { cols, rows, dark };
}

function thicknesses() {
  const tmin = Math.max(0.2, num('tmin', 0.8));
  return { tmin, tmax: Math.max(tmin + 0.2, num('tmax', 3)) };
}

/** Thickness per sample (mm), row 0 = top of the image (flat, curved, cylinder). */
function heightmap() {
  const W = Math.max(20, num('width', 100));
  const res = num('detail', 0.25);
  let cols = Math.max(8, Math.round(W / res));
  let rows = Math.max(8, Math.round((cols * image!.height) / image!.width));
  const k = Math.sqrt(Math.min(1, MAX_SAMPLES / (cols * rows)));
  cols = Math.round(cols * k);
  rows = Math.round(rows * k);
  const H = (W * rows) / cols;
  const pic = picture(cols, rows);
  const { tmin, tmax } = thicknesses();
  const border = Math.max(0, num('border', 0));
  const thick = new Float32Array(cols * rows);
  const dx = W / (cols - 1), dy = H / (rows - 1);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      const x = q * dx, y = r * dy;
      const sides = shape === 'cylinder' ? Math.min(y, H - y) : Math.min(x, W - x, y, H - y);
      thick[r * cols + q] = sides < border ? tmax : thicknessOf(pic.dark[r * cols + q], tmin, tmax);
    }
  return { cols, rows, W, H, thick };
}

const box = (s: Float32Array) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], s[i + k]);
      hi[k] = Math.max(hi[k], s[i + k]);
    }
  return hi.map((v, k) => v - lo[k]);
};

/** Builds the closed mesh (triangle soup), the backlit preview map and a note for the visitor, if any. */
async function build(): Promise<{ soup: Float32Array; light: Heightmap; note: string | null; round: boolean }> {
  const { tmin, tmax } = thicknesses();
  const W = Math.max(20, num('width', 100));
  const light = Math.max(10, num('light-d', 40));
  const common = {
    tmin,
    tmax,
    border: Math.max(0, num('border', 0)),
    res: num('detail', 0.25),
    maxSamples: MAX_SAMPLES,
    aspect: image!.width / image!.height,
    picture,
  };
  if (shape === 'ornament') {
    const r = ornamentMesh(await manifold(), { ...common, W: Math.max(30, W), outline });
    return { soup: r.soup, light: r.light, note: null, round: false };
  }
  if (shape === 'ball') {
    const r = ballMesh({ ...common, D: W, opening: light, loop: checked('loop') });
    const note = r.opening < light - 0.05 ? t('tl.openingReduced', { d: fmt(r.opening, 1), min: fmt(Math.ceil((light / 2 / 0.72 + Math.max(tmax, 2)) * 2), 0) }) : null;
    return { soup: r.soup, light: r.light, note, round: true };
  }
  const hm = heightmap();
  const base = lamp() ? { mode: baseMode() as 'recess' | 'hole', light } : null;
  const minW = lampMinWidth(light);
  const note = base && W < minW ? t('tl.lampNarrow', { light: fmt(light, 1), width: fmt(Math.ceil(minW), 0) }) : null;
  return { soup: lithophaneMesh(hm, shape as 'flat' | 'curved' | 'cylinder', num('arc', 120), base), light: hm, note, round: shape === 'cylinder' };
}

/** What it looks like against a light: thin areas glow, thick ones stay dark. */
function drawLight(hm: Heightmap) {
  const { tmin, tmax } = thicknesses();
  const c = $('light-canvas') as HTMLCanvasElement;
  c.width = hm.cols;
  c.height = hm.rows;
  const g = c.getContext('2d')!;
  const img = g.createImageData(hm.cols, hm.rows);
  const k = 1.3, a = Math.exp(-k * tmin), b = Math.exp(-k * tmax);
  for (let i = 0; i < hm.thick.length; i++) {
    const v = Math.max(0, Math.min(1, (Math.exp(-k * hm.thick[i]) - b) / (a - b)));
    img.data[i * 4] = 255 * v;
    img.data[i * 4 + 1] = 232 * v;
    img.data[i * 4 + 2] = 190 * v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  $('light').hidden = false;
}

async function render(frame?: unknown) {
  if (!image) return;
  const my = ++seq;
  try {
    const r = await build();
    if (my !== seq) return;
    soup = r.soup;
    drawLight(r.light);
    notice($('msg'), r.note, 'info');
    const s = box(r.soup);
    const out = $('out-size');
    out.textContent = t('tl.result', {
      size: r.round ? `Ø ${fmt(Math.max(s[0], s[1]), 0)} × ${fmt(s[2], 0)}` : `${fmt(s[0], 0)} × ${fmt(s[1], 0)} × ${fmt(s[2], 1)}`,
      tris: fmt(r.soup.length / 9, 0),
    });
    out.dataset.shape = shape === 'ornament' ? `ornament-${outline}` : lamp() ? 'lamp' : shape;
    viewer.show([{ soup, color: '#f4efe6' }], frame === true);
  } catch {
    if (my === seq) notice($('msg'), t('tl.failed'));
  }
}

let timer = 0;
const later = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => render(), 250);
};

/** Shows the options of the current shape and its print tip. */
function syncControls() {
  ($('arc') as HTMLInputElement).disabled = shape !== 'curved';
  $('ornament-opts').hidden = shape !== 'ornament';
  $('base-field').hidden = shape !== 'cylinder';
  $('light-field').hidden = !(shape === 'ball' || lamp());
  $('loop-row').hidden = shape !== 'ball';
  const label = $('width').closest('label')!.querySelector('span')!;
  label.dataset.i18n = shape === 'ball' ? 'tl.diameter' : 'tl.width';
  label.textContent = t(label.dataset.i18n);
  const tip = $('tip');
  tip.dataset.i18n = shape === 'ornament' ? 'tl.tipOrnament' : shape === 'ball' ? 'tl.tipBall' : lamp() ? 'tl.tipLamp' : 'tl.tip';
  tip.textContent = t(tip.dataset.i18n);
}

const upscaler = initUpscale({ feature: 'lithophane', faceSafe: true, onUpscaled: (f) => open(f) });

async function open(f: File) {
  notice($('msg'), null);
  try {
    image = await createImageBitmap(f);
    upscaler.offer(f, image.width, image.height);
    name = baseName(f.name);
    $('file-name').textContent = f.name;
    $('empty').hidden = true;
    ($('download') as HTMLButtonElement).disabled = false;
    render(true);
  } catch {
    notice($('msg'), t('tl.badImage'));
  }
}

onFile($('file') as HTMLInputElement, $('drop'), open);
const radios = (group: string, pick: (v: string) => void) =>
  document.querySelectorAll<HTMLButtonElement>(`#${group} button`).forEach((b) =>
    b.addEventListener('click', () => {
      pick(b.dataset.value!);
      document.querySelectorAll(`#${group} button`).forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      syncControls();
      render(true);
    }),
  );
radios('shape', (v) => (shape = v as Shape));
radios('outline', (v) => (outline = v as OrnamentOutline));
syncControls();
for (const id of ['width', 'arc', 'tmin', 'tmax', 'border', 'detail', 'invert', 'light-d', 'loop']) $(id).addEventListener('change', later);
$('lamp-base').addEventListener('change', () => {
  syncControls();
  render(true);
});
$('download').addEventListener('click', () => {
  if (!soup) return;
  trackUse('lithophane');
  const kind = shape === 'ornament' ? `ornament_${outline}` : lamp() ? 'lamp' : shape;
  download(soupToSTL(soup, 'SplitSTL lithophane'), `${name}_lithophane_${kind}.stl`, 'model/stl');
});
initToolPage('lithophane', render);
