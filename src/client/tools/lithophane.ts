// Lithophane maker: image → closed printable relief. Flat panel (rectangle, or framed as a heart, rounded frame or
// circle), curved panel, cylinder (with an optional night-light base for an LED tea light), Christmas ornament (circle,
// heart or star, framed, with a loop), ball (tea-light opening, hanging tab) and light box (frame with grooves, up to
// four photo panels, lid). Flat, curved and cylinder can also be made in colour for multi-filament printers (CMYW
// layers, one 3MF part per filament). Everything runs in the browser and is free; only the optional AI upscale uses
// our GPU.
import { strToU8, zipSync } from 'fflate';
import * as THREE from 'three';
import { $, baseName, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { initUpscale } from './upscale-option';
import { MiniViewer } from './mini-viewer';
import { manifold } from './manifold';
import { soupToSTL } from '../../shared/stl';
import { simple3MF } from '../../shared/package';
import { soupToMesh } from '../../shared/writers';
import { multipart3MF } from '../../shared/multipart3mf';
import { ballMesh, LAMP, lampMinWidth, lithophaneMesh, ornamentMesh, thicknessOf, type Heightmap, type OrnamentOutline, type Picture } from '../../shared/lithophane';
import { colorLithophane, FILAMENTS, type ColorLithophane, type FilamentKey, type RGBPicture } from '../../shared/lithocolor';
import { arrange, lightBox, type LightBox } from '../../shared/lightbox';
import type { MeshData } from '../../shared/types';

type Shape = 'flat' | 'curved' | 'cylinder' | 'ornament' | 'ball' | 'box';
type FlatOutline = 'rect' | 'frame' | 'heart' | 'circle';
type Base = 'none' | 'recess' | 'hole';
type Result =
  | { kind: 'mono'; soup: Float32Array; light: Heightmap; note: string | null; round: boolean }
  | { kind: 'color'; color: ColorLithophane; note: string | null; round: boolean }
  | { kind: 'box'; box: LightBox; note: string | null };

const viewer = new MiniViewer($('stage'));
/** The photos: the first one for every shape, up to four for the light box. */
let images: { bmp: ImageBitmap; url: string; name: string }[] = [];
let name = 'lithophane';
let shape: Shape = 'flat';
let flatOutline: FlatOutline = 'rect';
let outline: OrnamentOutline = 'circle';
let result: Result | null = null;
let seq = 0;
const MAX_SAMPLES = 400_000;
/** Colour: the white relief at this many samples at most (the colour layers are coarser), to keep the 3MF light. */
const MAX_COLOR_SAMPLES = 250_000;
const MAX_PHOTOS = 4;
const checked = (id: string) => ($(id) as HTMLInputElement).checked;
const baseMode = () => ($('lamp-base') as HTMLSelectElement).value as Base;
const lamp = () => shape === 'cylinder' && baseMode() !== 'none';
const image = () => images[0]?.bmp ?? null;
/** Colour applies to the plain flat panel, the curved panel and the cylinder. */
const colorable = () => (shape === 'flat' && flatOutline === 'rect') || shape === 'curved' || shape === 'cylinder';
const colorOn = () => colorable() && checked('color');
/** Display colours in the 3D view (the files carry the filament colours). */
const VIEW: Record<FilamentKey | 'base', string> = { white: '#f4efe6', cyan: '#2aa9d8', magenta: '#d4488f', yellow: '#efcf3a', black: '#2f2f2f', base: '#f4efe6' };

/** Draws `img` into a cols × rows canvas, cropped to fill it when `cover` (else stretched), on white. */
function pixels(img: ImageBitmap, cols: number, rows: number, cover = false): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = cols;
  c.height = rows;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cols, rows);
  g.imageSmoothingQuality = 'high';
  if (cover) {
    const k = Math.min(img.width / cols, img.height / rows);
    const sw = cols * k, sh = rows * k;
    g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cols, rows);
  } else g.drawImage(img, 0, 0, cols, rows);
  return g.getImageData(0, 0, cols, rows).data;
}

/** The photo as darkness 0..1 (1 = thick) at cols × rows, row 0 = top; "invert" swaps light and dark. */
function picture(cols: number, rows: number, img = image()!, cover = false): Picture {
  const px = pixels(img, cols, rows, cover);
  const invert = checked('invert');
  const dark = new Float32Array(cols * rows);
  for (let i = 0; i < dark.length; i++) {
    const lum = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
    dark[i] = invert ? lum : 1 - lum;
  }
  return { cols, rows, dark };
}

/** The photo in colour (0..1 per channel) at cols × rows, row 0 = top. */
function rgbPicture(cols: number, rows: number): RGBPicture {
  const px = pixels(image()!, cols, rows);
  const rgb = new Float32Array(cols * rows * 3);
  for (let i = 0; i < cols * rows; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = px[i * 4 + k] / 255;
  return { cols, rows, rgb };
}

function thicknesses() {
  const tmin = Math.max(0.2, num('tmin', 0.8));
  return { tmin, tmax: Math.max(tmin + 0.2, num('tmax', 3)) };
}

/** Thickness per sample (mm), row 0 = top of the image (flat, curved, cylinder). */
function heightmap() {
  const img = image()!;
  const W = Math.max(20, num('width', 100));
  const res = num('detail', 0.25);
  let cols = Math.max(8, Math.round(W / res));
  let rows = Math.max(8, Math.round((cols * img.height) / img.width));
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

/** Indexed mesh → triangle soup (for the viewer and the STL writer). */
function meshSoup(m: MeshData): Float32Array {
  const out = new Float32Array(m.indices.length * 3);
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i] * 3;
    out[i * 3] = m.positions[v];
    out[i * 3 + 1] = m.positions[v + 1];
    out[i * 3 + 2] = m.positions[v + 2];
  }
  return out;
}

/** Builds the current shape: closed mesh(es), the backlit preview and a note for the visitor, if any. */
async function build(): Promise<Result> {
  const img = image()!;
  const { tmin, tmax } = thicknesses();
  const W = Math.max(20, num('width', 100));
  const light = Math.max(10, num('light-d', 40));
  const border = Math.max(0, num('border', 0));
  const res = num('detail', 0.25);
  const common = { tmin, tmax, border, res, maxSamples: MAX_SAMPLES, aspect: img.width / img.height, picture: (c: number, r: number) => picture(c, r) };
  if (shape === 'box') {
    const n = Math.min(4, Math.max(1, Math.round(num('panels', 4))));
    const photos = [0, 1, 2, 3].map((k) => {
      if (k >= n) return null;
      const bmp = images[k % images.length].bmp;
      return (c: number, r: number) => picture(c, r, bmp, true);
    });
    const b = lightBox(await manifold(), {
      W, H: num('box-h', 100), tmin, tmax, clearance: num('clearance', 0.3), baseH: num('base-h', 20), light, border, res, maxSamples: Math.round(MAX_SAMPLES / n), photos,
    });
    const note = b.dims.light < light - 0.05 ? t('tl.boxLightReduced', { d: fmt(b.dims.light, 0) }) : null;
    return { kind: 'box', box: b, note };
  }
  if (shape === 'ornament' || (shape === 'flat' && flatOutline !== 'rect')) {
    const ol: OrnamentOutline = shape === 'ornament' ? outline : flatOutline === 'frame' ? 'rect' : flatOutline;
    const r = ornamentMesh(await manifold(), { ...common, W: Math.max(30, W), outline: ol, loop: shape === 'ornament' });
    return { kind: 'mono', soup: r.soup, light: r.light, note: null, round: false };
  }
  if (shape === 'ball') {
    const r = ballMesh({ ...common, D: W, opening: light, loop: checked('loop') });
    const note = r.opening < light - 0.05 ? t('tl.openingReduced', { d: fmt(r.opening, 1), min: fmt(Math.ceil((light / 2 / 0.72 + Math.max(tmax, 2)) * 2), 0) }) : null;
    return { kind: 'mono', soup: r.soup, light: r.light, note, round: true };
  }
  const base = lamp() ? { mode: baseMode() as 'recess' | 'hole', light } : null;
  if (colorOn()) {
    const s = shape as 'flat' | 'curved' | 'cylinder';
    const c = colorLithophane({
      shape: s, W, arcDeg: num('arc', 120), tmin, tmax, layer: num('color-layer', 0.6), black: checked('black'), border, res,
      maxSamples: MAX_COLOR_SAMPLES, aspect: img.width / img.height, picture: rgbPicture, base,
    });
    // The white relief is inside the colour cylinder: the tea light needs room for it too.
    const minW = Math.ceil(2 * Math.PI * (light / 2 + LAMP.wall + tmax));
    const note = base && c.opening < light - 0.05 ? t('tl.lampNarrow', { light: fmt(light, 1), width: fmt(minW, 0) }) : null;
    return { kind: 'color', color: c, note, round: s === 'cylinder' };
  }
  const hm = heightmap();
  const minW = lampMinWidth(light);
  const note = base && W < minW ? t('tl.lampNarrow', { light: fmt(light, 1), width: fmt(Math.ceil(minW), 0) }) : null;
  return { kind: 'mono', soup: lithophaneMesh(hm, shape as 'flat' | 'curved' | 'cylinder', num('arc', 120), base), light: hm, note, round: shape === 'cylinder' };
}

/** What it looks like against a light: thin areas glow, thick ones stay dark. Several maps go side by side. */
function drawLight(maps: Heightmap[]) {
  const { tmin, tmax } = thicknesses();
  const c = $('light-canvas') as HTMLCanvasElement;
  const gap = maps.length > 1 ? Math.max(2, Math.round(maps[0].cols / 40)) : 0;
  c.width = maps.reduce((w, m) => w + m.cols, 0) + gap * (maps.length - 1);
  c.height = Math.max(...maps.map((m) => m.rows));
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const k = 1.3, a = Math.exp(-k * tmin), b = Math.exp(-k * tmax);
  let x0 = 0;
  for (const hm of maps) {
    const img = g.createImageData(hm.cols, hm.rows);
    for (let i = 0; i < hm.thick.length; i++) {
      const v = Math.max(0, Math.min(1, (Math.exp(-k * hm.thick[i]) - b) / (a - b)));
      img.data[i * 4] = 255 * v;
      img.data[i * 4 + 1] = 232 * v;
      img.data[i * 4 + 2] = 190 * v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, x0, 0);
    x0 += hm.cols + gap;
  }
  $('light').hidden = false;
}

/** Colour lithophane against a warm white light. */
function drawColorLight(p: ColorLithophane['preview']) {
  const c = $('light-canvas') as HTMLCanvasElement;
  c.width = p.cols;
  c.height = p.rows;
  const g = c.getContext('2d')!;
  const img = g.createImageData(p.cols, p.rows);
  img.data.set(p.rgba);
  g.putImageData(img, 0, 0);
  $('light').hidden = false;
}

/** Colour lithophane in 3D: the bodies in their filament colours, and the colours they make on the viewing side. */
function showColor(c: ColorLithophane, frame: boolean) {
  const group = new THREE.Group();
  const mesh = (soup: Float32Array, mat: THREE.Material, colors?: Float32Array) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(soup, 3));
    if (colors) g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    group.add(new THREE.Mesh(g, mat));
  };
  for (const b of c.bodies) mesh(meshSoup(b.mesh), new THREE.MeshStandardMaterial({ color: VIEW[b.key] }));
  const skin = c.skin();
  mesh(skin.soup, new THREE.MeshStandardMaterial({ vertexColors: true }), skin.colors);
  viewer.showObject(group, false);
  // A flat panel is seen from its bed side, a curved one from outside.
  if (frame) viewer.frameAll(shape === 'flat' ? [0.35, -1.1, -1.05] : undefined);
}

/** The filaments to load, in slot order, as swatches. */
function showFilaments() {
  const keys: FilamentKey[] = ['white', 'cyan', 'magenta', 'yellow', ...(checked('black') ? (['black'] as const) : [])];
  $('filaments').innerHTML = keys
    .map((k) => `<span class="swatch"><i style="background:${FILAMENTS[k].color}"></i>${FILAMENTS[k].slot} · ${t('tl.fil.' + k)}</span>`)
    .join('');
}

async function render(frame?: unknown) {
  if (!image()) return;
  const my = ++seq;
  try {
    const r = await build();
    if (my !== seq) return;
    result = r;
    notice($('msg'), r.note, 'info');
    const out = $('out-size');
    $('box-info').hidden = r.kind !== 'box';
    if (r.kind === 'box') {
      const D = r.box.dims;
      drawLight(r.box.light);
      const tris = r.box.parts.reduce((n, p) => n + p.soup.length / 9, 0);
      out.textContent = t('tl.result', { size: `${fmt(D.W, 0)} × ${fmt(D.W, 0)} × ${fmt(D.total, 0)}`, tris: fmt(tris, 0) });
      $('box-info').textContent = t('tl.boxInfo', { w: fmt(D.Wp, 1), h: fmt(D.Hp, 1), vw: fmt(D.win.x1 - D.win.x0, 0), vh: fmt(D.win.y1 - D.win.y0, 0), g: fmt(D.groove, 2) });
      out.dataset.shape = 'box';
      const lift = Math.max(15, 0.15 * D.H);
      viewer.show(
        r.box.parts.map((p) => {
          if (p.kind !== 'lid') return { soup: p.placed, color: p.kind === 'panel' ? VIEW.white : '#b9ab8f' };
          const s = p.placed.slice();
          for (let i = 2; i < s.length; i += 3) s[i] += lift;
          return { soup: s, color: '#b9ab8f' };
        }),
        frame === true,
      );
    } else if (r.kind === 'color') {
      const c = r.color;
      drawColorLight(c.preview);
      const tris = c.bodies.reduce((n, b) => n + b.mesh.indices.length / 3, 0);
      const s = c.size;
      out.textContent = t('tl.result', {
        size: r.round ? `Ø ${fmt(Math.max(s[0], s[1]), 0)} × ${fmt(s[2], 0)}` : `${fmt(s[0], 0)} × ${fmt(s[1], 0)} × ${fmt(s[2], 1)}`,
        tris: fmt(tris, 0),
      });
      out.dataset.shape = `color-${shape}${lamp() ? '-lamp' : ''}`;
      showColor(c, frame === true);
    } else {
      drawLight([r.light]);
      const s = box(r.soup);
      out.textContent = t('tl.result', {
        size: r.round ? `Ø ${fmt(Math.max(s[0], s[1]), 0)} × ${fmt(s[2], 0)}` : `${fmt(s[0], 0)} × ${fmt(s[1], 0)} × ${fmt(s[2], 1)}`,
        tris: fmt(r.soup.length / 9, 0),
      });
      out.dataset.shape = shape === 'ornament' ? `ornament-${outline}` : shape === 'flat' && flatOutline !== 'rect' ? `flat-${flatOutline}` : lamp() ? 'lamp' : shape;
      viewer.show([{ soup: r.soup, color: VIEW.white }], frame === true);
    }
  } catch {
    if (my === seq) notice($('msg'), t('tl.failed'));
  }
}

let timer = 0;
const later = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => render(), 250);
};

const setText = (el: HTMLElement, key: string) => {
  el.dataset.i18n = key;
  el.textContent = t(key);
};

/** Shows the options of the current shape, its print tip and the download label. */
function syncControls() {
  const color = colorOn();
  ($('arc') as HTMLInputElement).disabled = shape !== 'curved';
  $('arc').closest('label')!.hidden = shape === 'box';
  $('flat-opts').hidden = shape !== 'flat';
  $('ornament-opts').hidden = shape !== 'ornament';
  $('color-opts').hidden = !colorable();
  $('color-box').hidden = !color;
  $('invert-row').hidden = color;
  $('box-opts').hidden = shape !== 'box';
  $('box-format-field').hidden = shape !== 'box';
  $('base-field').hidden = shape !== 'cylinder';
  $('light-field').hidden = !(shape === 'ball' || shape === 'box' || lamp());
  $('loop-row').hidden = shape !== 'ball';
  $('base-row').hidden = $('base-field').hidden && $('light-field').hidden;
  ($('file') as HTMLInputElement).multiple = shape === 'box';
  setText($('drop').querySelector('strong')!, shape === 'box' ? 'tl.dropBox' : 'tl.drop');
  setText($('width').closest('label')!.querySelector('span')!, shape === 'ball' ? 'tl.diameter' : shape === 'box' ? 'tl.boxWidth' : 'tl.width');
  setText($('light-d').closest('label')!.querySelector('span')!, shape === 'box' ? 'tl.boxLight' : 'tl.lightD');
  const framed = shape === 'flat' && flatOutline !== 'rect';
  setText(
    $('tip'),
    shape === 'ornament' ? 'tl.tipOrnament' : shape === 'ball' ? 'tl.tipBall' : shape === 'box' ? 'tl.tipBox' : color ? (shape === 'flat' ? 'tl.tipColor' : 'tl.tipColorRound') : framed ? 'tl.tipFramed' : lamp() ? 'tl.tipLamp' : 'tl.tip',
  );
  setText($('download'), shape === 'box' ? 'tl.downloadBox' : color ? 'tl.download3mf' : 'tl.download');
  if (color) showFilaments();
  showPhotos();
}

/** Light box: the photos in panel order, and a button to add one. */
function showPhotos() {
  const el = $('box-photos');
  $('box-photos-wrap').hidden = shape !== 'box' || !images.length;
  if (shape !== 'box' || !images.length) return;
  const n = Math.min(4, Math.max(1, Math.round(num('panels', 4))));
  el.innerHTML =
    images.map((im, i) => `<figure><img src="${im.url}" alt="" /><figcaption>${i + 1}</figcaption>${images.length > 1 ? `<button type="button" class="x" data-remove="${i}" aria-label="×">×</button>` : ''}</figure>`).join('') +
    (images.length < MAX_PHOTOS ? `<button type="button" class="add" id="box-add" data-i18n="tl.addPhoto">${t('tl.addPhoto')}</button>` : '');
  setText($('box-photos-hint'), images.length < n ? 'tl.boxReuse' : 'tl.boxPhotos');
}

const upscaler = initUpscale({ feature: 'lithophane', faceSafe: true, onUpscaled: (f) => open([f], 'first') });

/** Opens photos: replaces the list, adds to it (light box) or replaces the first one (after an upscale). */
async function open(files: File[], how: 'replace' | 'add' | 'first' = 'replace') {
  notice($('msg'), null);
  const list = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name));
  if (!list.length) return notice($('msg'), t('tl.badImage'));
  try {
    const loaded = await Promise.all(list.slice(0, MAX_PHOTOS).map(async (f) => ({ bmp: await createImageBitmap(f), url: URL.createObjectURL(f), name: f.name, file: f })));
    const drop = (xs: typeof images) => xs.forEach((x) => URL.revokeObjectURL(x.url));
    if (how === 'first' && images.length) {
      drop(images.slice(0, 1));
      images = [loaded[0], ...images.slice(1)];
    } else if (how === 'add') images = [...images, ...loaded].slice(0, MAX_PHOTOS);
    else {
      drop(images);
      images = loaded;
    }
    const first = images[0];
    upscaler.offer(loaded[0].file, loaded[0].bmp.width, loaded[0].bmp.height);
    name = baseName(first.name);
    $('file-name').textContent = images.map((x) => x.name).join(', ');
    $('empty').hidden = true;
    ($('download') as HTMLButtonElement).disabled = false;
    showPhotos();
    render(true);
  } catch {
    notice($('msg'), t('tl.badImage'));
  }
}

// File input and drop zone; the light box takes several photos at once.
let adding = false;
const input = $('file') as HTMLInputElement;
input.addEventListener('change', () => {
  if (input.files?.length) open([...input.files], adding ? 'add' : 'replace');
  adding = false;
  input.value = '';
});
const zone = $('drop');
zone.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button, a, input')) return;
  adding = false;
  input.click();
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
  if (files.length) open(shape === 'box' ? files : files.slice(0, 1));
});
$('box-photos').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.id === 'box-add') {
    adding = true;
    input.click();
  } else if (b.dataset.remove && images.length > 1) {
    const [gone] = images.splice(Number(b.dataset.remove), 1);
    URL.revokeObjectURL(gone.url);
    name = baseName(images[0].name);
    $('file-name').textContent = images.map((x) => x.name).join(', ');
    showPhotos();
    render();
  }
});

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
radios('flat-outline', (v) => (flatOutline = v as FlatOutline));
radios('outline', (v) => (outline = v as OrnamentOutline));
syncControls();
for (const id of ['width', 'arc', 'tmin', 'tmax', 'border', 'detail', 'invert', 'light-d', 'loop', 'color-layer', 'box-h', 'clearance', 'base-h']) $(id).addEventListener('change', later);
for (const id of ['lamp-base', 'color', 'black', 'panels'])
  $(id).addEventListener('change', () => {
    syncControls();
    render(true);
  });

$('download').addEventListener('click', () => {
  if (!result) return;
  trackUse('lithophane');
  if (result.kind === 'box') {
    const parts = result.box.parts;
    const laid = arrange(parts);
    const file = (p: { name: string }) => p.name.toLowerCase().replace(/\s+/g, '_');
    if (($('box-format') as HTMLSelectElement).value === 'zip') {
      const dir = `${name}_lightbox`;
      const files: Record<string, Uint8Array> = {};
      parts.forEach((p) => (files[`${dir}/${file(p)}.stl`] = soupToSTL(p.soup, `SplitSTL light box ${p.name}`)));
      files[`${dir}/README.txt`] = strToU8(t('tl.boxReadme', { w: fmt(result.box.dims.W, 0), h: fmt(result.box.dims.H, 0), cl: fmt(result.box.dims.cl, 2) }).replace(/\n/g, '\r\n'));
      download(zipSync(files), `${dir}.zip`, 'application/zip');
    } else download(simple3MF(parts.map((p, i) => ({ name: p.name, mesh: soupToMesh(laid[i]) })), `${name} light box`), `${name}_lightbox.3mf`, 'model/3mf');
    return;
  }
  if (result.kind === 'color') {
    const bytes = multipart3MF(result.color.bodies, 'Colour lithophane', `${name} colour lithophane`);
    download(bytes, `${name}_lithophane_color_${shape}${lamp() ? '_lamp' : ''}.3mf`, 'model/3mf');
    return;
  }
  const kind = shape === 'ornament' ? `ornament_${outline}` : shape === 'flat' && flatOutline !== 'rect' ? `flat_${flatOutline}` : lamp() ? 'lamp' : shape;
  download(soupToSTL(result.soup, 'SplitSTL lithophane'), `${name}_lithophane_${kind}.stl`, 'model/stl');
});
initToolPage('lithophane', () => {
  syncControls();
  render();
});
