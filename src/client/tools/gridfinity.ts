// Gridfinity generator: bins (compartments, scoop, label tab, lip, magnets, screws, half grid), baseplates (drawer fit
// with a border or half cells, split into tiles that fit the printer's bed, connector keys) and tool inserts from a
// photo. Everything runs in the browser and is free: the photo never leaves the device.
import { strToU8, zipSync, type Zippable } from 'fflate';
import { $, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { manifold } from './manifold';
import { MiniViewer } from './mini-viewer';
import { extrude, loadFont, textShapes } from './text3d';
import { hasPicture, initPhoto, insertName, pickedOutlines, relabel } from './gridfinity-photo';
import { buildBin, buildKeys, buildTile, drawerLayout, GF, gridLayout, layoutSize, planTiles, type BinResult, type PlateLayout, type TilePlan } from '../../shared/gridfinity';
import { buildInsert } from '../../shared/gridfinity-insert';
import { PRINTERS } from '../../shared/plan';
import { soupToSTL } from '../../shared/stl';
import { measureSoup, writeModel } from '../../shared/writers';
import type { MeshData } from '../../shared/types';

type Kind = 'bin' | 'plate' | 'insert';
type BodyOut = { name: string; soup: Float32Array; color: string };

const viewer = new MiniViewer($('stage'));
let kind: Kind = 'bin';
let insSize: 'auto' | 'fixed' = 'auto';
let bodies: BodyOut[] = [];
let title = 'gridfinity';
/** Last plate split into tiles (for the ZIP / 3MF). */
let plate: { plan: TilePlan; layout: PlateLayout; tiles: { name: string; soup: Float32Array }[]; keys: Float32Array | null; base: string } | null = null;
let gen = 0;

const checked = (id: string) => ($(id) as HTMLInputElement).checked;
const value = (id: string) => ($(id) as HTMLSelectElement).value;
const half = () => checked('half');
const TILE_GAP = 10;

function soupOf(m: MeshData): Float32Array {
  const s = new Float32Array(m.indices.length * 3);
  for (let i = 0; i < m.indices.length; i++) s.set(m.positions.subarray(m.indices[i] * 3, m.indices[i] * 3 + 3), i * 3);
  return s;
}

function moved(soup: Float32Array, dx: number, dy: number): Float32Array {
  const out = new Float32Array(soup);
  for (let i = 0; i < out.length; i += 3) {
    out[i] += dx;
    out[i + 1] += dy;
  }
  return out;
}

const frame = () => new Promise<void>((r) => setTimeout(r, 0));

/** Raised label text on each tab (one text for all, or one per compartment separated by commas). */
async function labels(bin: BinResult): Promise<Float32Array | null> {
  const raw = ($('labels') as HTMLInputElement).value.trim();
  if (!raw || !bin.tabs.length) return null;
  const list = raw.split(',').map((s) => s.trim());
  const font = await loadFont('ArchivoBlack-Regular.ttf');
  const parts: Float32Array[] = [];
  bin.tabs.forEach((tab, i) => {
    const text = list.length > 1 ? list[i] ?? '' : list[0];
    if (!text) return;
    let size = Math.min(tab.d * 0.55, 9);
    let { shapes, box } = textShapes(font, text, size);
    const width = box.max.x - box.min.x;
    if (width > tab.w * 0.9) {
      size *= (tab.w * 0.9) / width;
      ({ shapes, box } = textShapes(font, text, size));
    }
    if (!shapes.length) return;
    const soup = extrude(shapes, 0.6, tab.z);
    const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
    for (let k = 0; k < soup.length; k += 3) {
      soup[k] += tab.x - cx;
      soup[k + 1] += tab.y - cy;
    }
    parts.push(soup);
  });
  if (!parts.length) return null;
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) all.set(p, (o += p.length) - p.length);
  return all;
}

// ---------------------------------------------------------------------------------------------------------------------
// Printer and plate layout

function printerBed(): [number, number] | null {
  const v = value('printer');
  if (v === 'none') return null;
  if (v === 'custom') return [Math.max(50, num('bed-w', 220)), Math.max(50, num('bed-d', 220))];
  const p = PRINTERS.find((x) => x.id === v) ?? PRINTERS[0];
  return [p.bed[0], p.bed[1]];
}

function printerName(): string {
  const v = value('printer');
  if (v === 'custom') return `${fmt(num('bed-w', 220), 0)} × ${fmt(num('bed-d', 220), 0)} mm`;
  return PRINTERS.find((x) => x.id === v)?.name ?? '';
}

function fillPrinters() {
  const sel = $('printer') as HTMLSelectElement;
  const keep = sel.value || new URLSearchParams(location.search).get('printer') || 'bambu-p1s';
  sel.innerHTML =
    PRINTERS.filter((p) => !/resin/i.test(p.name)).map((p) => `<option value="${p.id}">${p.name} — ${p.bed[0]}×${p.bed[1]}</option>`).join('') +
    `<option value="custom">${t('gf.customBed')}</option><option value="none">${t('gf.onePiece')}</option>`;
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : 'bambu-p1s';
}

function plateLayout(): PlateLayout {
  if (checked('fit-on')) return drawerLayout([num('fit-w', 400), num('fit-d', 300)], { half: half(), fill: value('fill') as 'pad' | 'half', center: checked('center') });
  const g = (id: string, d: number) => Math.min(10, Math.max(half() ? 0.5 : 1, half() ? Math.round(num(id, d) * 2) / 2 : Math.round(num(id, d))));
  return gridLayout(g('pgx', 4), g('pgy', 4), half());
}

const sideText = (pad: [number, number, number, number]) => {
  const out: string[] = [];
  const v = (x: number) => fmt(x, 1);
  const [l, r, f, b] = pad;
  if (l > 0.01 && Math.abs(l - r) < 0.01) out.push(t('gf.side.lr', { v: v(l) }));
  else {
    if (l > 0.01) out.push(t('gf.side.l', { v: v(l) }));
    if (r > 0.01) out.push(t('gf.side.r', { v: v(r) }));
  }
  if (f > 0.01 && Math.abs(f - b) < 0.01) out.push(t('gf.side.fb', { v: v(f) }));
  else {
    if (f > 0.01) out.push(t('gf.side.f', { v: v(f) }));
    if (b > 0.01) out.push(t('gf.side.b', { v: v(b) }));
  }
  return out.join(', ');
};

const gridText = (l: PlateLayout) => {
  const gx = l.cols.reduce((n, c) => n + c, 0) / GF.pitch, gy = l.rows.reduce((n, c) => n + c, 0) / GF.pitch;
  return { gx: fmt(gx, 1), gy: fmt(gy, 1), raw: `${+gx.toFixed(1)}x${+gy.toFixed(1)}` };
};

/** Drawing of the plate and its tiles (front at the bottom), for the page and the ZIP. */
function layoutSvg(l: PlateLayout, plan: TilePlan, standalone = false): string {
  const [W, D] = layoutSize(l);
  const m = Math.max(W, D) * 0.04;
  const f = Math.max(W, D) / 60;
  const xs = [-W / 2 + l.pad[0]];
  for (const c of l.cols) xs.push(xs[xs.length - 1] + c);
  const ys = [-D / 2 + l.pad[2]];
  for (const r of l.rows) ys.push(ys[ys.length - 1] + r);
  const Y = (y: number) => -y;
  const parts: string[] = [];
  parts.push(`<rect x="${-W / 2}" y="${-D / 2}" width="${W}" height="${D}" rx="4" fill="#f6f4ee" stroke="#8a8f99" stroke-width="${f / 8}"/>`);
  for (let j = 0; j < l.rows.length; j++)
    for (let i = 0; i < l.cols.length; i++) {
      const halfCell = l.cols[i] < GF.pitch || l.rows[j] < GF.pitch;
      parts.push(`<rect x="${xs[i] + 0.8}" y="${Y(ys[j + 1]) + 0.8}" width="${l.cols[i] - 1.6}" height="${l.rows[j] - 1.6}" rx="3" fill="${halfCell && l.cols[i] !== l.rows[j] ? '#e6ecf5' : '#fff'}" stroke="#c9ccd3" stroke-width="${f / 10}"/>`);
    }
  for (const tile of plan.tiles) {
    const [w, d] = tile.size;
    const cx = tile.x + w / 2, cy = Y(tile.y + d / 2);
    const fs = Math.min(w, d) / 5;
    parts.push(
      `<rect x="${tile.x}" y="${Y(tile.y + d)}" width="${w}" height="${d}" fill="none" stroke="#1d3f72" stroke-width="${f / 3}"/>`,
      `<text x="${cx}" y="${cy}" font-size="${fs}" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="#1d3f72">${tile.name}</text>`,
      `<text x="${cx}" y="${cy + fs * 0.9}" font-size="${fs * 0.42}" text-anchor="middle" dominant-baseline="middle" fill="#4a5160">${fmt(w, 1)} × ${fmt(d, 1)}</text>`,
    );
  }
  parts.push(`<text x="0" y="${D / 2 + m * 0.75}" font-size="${f * 1.1}" text-anchor="middle" fill="#4a5160">${fmt(W, 1)} × ${fmt(D, 1)} mm</text>`);
  const vb = `${-W / 2 - m} ${-D / 2 - m} ${W + 2 * m} ${D + 2.3 * m}`;
  const attrs = standalone ? ` xmlns="http://www.w3.org/2000/svg" width="${Math.round(W + 2 * m)}mm" height="${Math.round(D + 2.3 * m)}mm" font-family="Inter, Arial, sans-serif"` : ' role="img"';
  return `<svg viewBox="${vb}"${attrs}>${standalone ? `<rect x="${-W / 2 - m}" y="${-D / 2 - m}" width="${W + 2 * m}" height="${D + 2.3 * m}" fill="#fff"/>` : ''}${parts.join('')}</svg>`;
}

/** Text summary of the split, in the visitor's language (layout.txt in the ZIP). */
function layoutText(l: PlateLayout, plan: TilePlan): string {
  const [W, D] = layoutSize(l);
  const g = gridText(l);
  const lines = [
    t('gf.txt.title'),
    '',
    t('gf.txt.plate', { w: fmt(W, 1), d: fmt(D, 1), gx: g.gx, gy: g.gy }),
  ];
  const sides = sideText(l.pad);
  if (sides) lines.push(t('gf.txt.border', { sides }));
  if (checked('fit-on')) lines.push(t('gf.txt.drawer', { w: fmt(num('fit-w', 400), 1), d: fmt(num('fit-d', 300), 1) }));
  if (plan.bed) lines.push(t('gf.txt.printer', { printer: printerName(), w: fmt(plan.bed[0], 0), d: fmt(plan.bed[1], 0) }));
  lines.push('', t('gf.txt.tiles', { n: plan.tiles.length }));
  for (const tile of plan.tiles)
    lines.push(
      `  ${tile.name.padEnd(4)} ${t('gf.txt.tile', { c: `${tile.c0 + 1}–${tile.c1}`, r: `${tile.r0 + 1}–${tile.r1}`, w: fmt(tile.size[0], 1), d: fmt(tile.size[1], 1) })}${tile.turn ? ' · ' + t('gf.txt.turn') : ''}`,
    );
  lines.push('', t('gf.txt.order'));
  if (plate?.keys) lines.push(t('gf.txt.keys', { n: plan.keys }));
  lines.push('', `${location.origin}/tools/gridfinity-generator.html`, '');
  return lines.join('\r\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Builds

async function buildPlate(my: number, wasm: Awaited<ReturnType<typeof manifold>>): Promise<boolean> {
  let layout: PlateLayout;
  try {
    layout = plateLayout();
  } catch {
    notice($('msg'), t('gf.err.drawer'));
    return false;
  }
  const plan = planTiles(layout, printerBed());
  const keysOn = value('connectors') === 'keys' && plan.tiles.length > 1;
  const opts = { magnets: !half() && checked('p-magnets'), screws: !half() && checked('p-screws'), connectors: keysOn };
  const g = gridText(layout);
  const [W, D] = layoutSize(layout);
  const tiles: { name: string; soup: Float32Array }[] = [];
  for (const [k, tile] of plan.tiles.entries()) {
    if (plan.tiles.length > 1) $('gf-info').textContent = t('gf.building', { i: k + 1, n: plan.tiles.length });
    const r = buildTile(wasm, layout, opts, tile);
    tiles.push({ name: tile.name, soup: soupOf(r.mesh) });
    if (plan.tiles.length > 1) {
      await frame();
      if (my !== gen) return false;
    }
  }
  const keyMesh = keysOn ? buildKeys(wasm, plan.keys) : null;
  const keys = keyMesh ? soupOf(keyMesh.mesh) : null;
  plate = { plan, layout, tiles, keys, base: `gridfinity_baseplate_${g.raw}` };
  title = plate.base;
  // Viewer: tiles slightly apart, the keys in front.
  const split = plan.tiles.length > 1;
  bodies = plan.tiles.map((tile, k) => {
    const i = k % plan.nx, j = Math.floor(k / plan.nx);
    return { name: tile.name, soup: split ? moved(tiles[k].soup, (i - (plan.nx - 1) / 2) * TILE_GAP, (j - (plan.ny - 1) / 2) * TILE_GAP) : tiles[k].soup, color: (i + j) % 2 ? '#5f6b7d' : '#3d4450' };
  });
  if (keys) bodies.push({ name: 'keys', soup: moved(keys, -W / 2 - ((plan.nx - 1) / 2) * TILE_GAP, -D / 2 - ((plan.ny - 1) / 2) * TILE_GAP - 30), color: '#b0894f' });
  // Summary.
  const lines = [t(checked('fit-on') ? 'gf.plateFit' : 'gf.plateInfo', { gx: g.gx, gy: g.gy, w: fmt(W, 1), d: fmt(D, 1) })];
  const sides = sideText(layout.pad);
  if (sides) lines.push(t('gf.border', { sides }));
  if (!plan.bed) lines.push(t('gf.tiles.none'));
  else if (!plan.fits) lines.push(t('gf.tiles.tooBig'));
  else lines.push(t('gf.tiles', { n: plan.tiles.length, printer: printerName(), w: fmt(Math.max(...plan.tiles.map((x) => x.size[0])), 1), d: fmt(Math.max(...plan.tiles.map((x) => x.size[1])), 1) }));
  if (keysOn) lines.push(t('gf.keys', { n: plan.keys }));
  if (half() && (checked('p-magnets') || checked('p-screws'))) lines.push(t('gf.halfNoHoles'));
  $('gf-info').textContent = lines.join(' · ');
  if (!plan.fits && plan.bed) notice($('msg'), t('gf.tiles.tooBig'), 'info');
  $('gf-tiles').hidden = false;
  $('gf-tiles').innerHTML = layoutSvg(layout, plan);
  return true;
}

async function buildBinBody(wasm: Awaited<ReturnType<typeof manifold>>) {
  const bin = buildBin(wasm, {
    gx: num('gx', 2), gy: num('gy', 1), units: num('units', 6), dividersX: num('div-x', 0), dividersY: num('div-y', 0), half: half(),
    wall: Number(value('wall')), lip: checked('lip'), magnets: checked('magnets'), screws: checked('screws'),
    scoop: checked('scoop'), labelTab: checked('label-tab'),
  });
  bodies = [{ name: 'bin', soup: soupOf(bin.mesh), color: '#3b5f8f' }];
  const text = await labels(bin);
  if (text) bodies.push({ name: 'labels', soup: text, color: '#f4efe6' });
  const p = bin.params;
  title = `gridfinity_bin_${p.gx}x${p.gy}x${p.units}`;
  let info = t('gf.binInfo', { n: bin.compartments.length, h: fmt(bin.size[2], 1), tabs: bin.tabs.length });
  if (p.half && (p.magnets || p.screws)) info += ' · ' + t(p.gx < 1 || p.gy < 1 ? 'gf.halfNoBinHoles' : 'gf.halfCorners');
  $('gf-info').textContent = info;
}

function buildInsertBody(wasm: Awaited<ReturnType<typeof manifold>>): boolean {
  const outl = pickedOutlines();
  if (!hasPicture() || !outl.length) {
    bodies = [];
    viewer.show([], false);
    $('empty').hidden = false;
    $('empty').textContent = t(hasPicture() ? 'gf.noneKept' : 'gf.insertEmpty');
    $('badge').hidden = true;
    ($('download') as HTMLButtonElement).disabled = true;
    $('gf-info').textContent = '';
    return false;
  }
  const r = buildInsert(wasm, {
    outlines: outl, clearance: num('clearance', 1), depth: num('depth', 15), notch: num('notch-w', 20), half: half(),
    size: insSize === 'fixed' ? [num('igx', 2), num('igy', 2)] : null, units: insSize === 'fixed' ? num('iunits', 3) : 2,
    lip: checked('i-lip'), magnets: checked('i-magnets'),
  });
  bodies = [{ name: 'insert', soup: soupOf(r.mesh), color: '#3b5f8f' }];
  title = `gridfinity_insert_${insertName()}_${r.gx}x${r.gy}x${r.units}`;
  const lines = [t('gf.insertInfo', { gx: fmt(r.gx, 1), gy: fmt(r.gy, 1), units: r.units, h: fmt(r.size[2], 1), n: r.pockets, depth: fmt(r.depth, 1) })];
  if (r.turned) lines.push(t('gf.insertTurned'));
  if (r.depth < num('depth', 15) - 0.01) lines.push(t('gf.depthCut', { d: fmt(r.depth, 1) }));
  $('gf-info').textContent = lines.join(' · ');
  $('gf-info').dataset.pockets = String(r.pockets);
  if (!r.fits) notice($('msg'), t(insSize === 'fixed' ? 'gf.insertTooBig' : 'gf.insertMax'), 'info');
  return true;
}

async function build(reframe = false) {
  const my = ++gen;
  notice($('msg'), null);
  $('gf-tiles').hidden = kind !== 'plate';
  if (kind !== 'plate') plate = null;
  const wasm = await manifold();
  try {
    if (kind === 'bin') await buildBinBody(wasm);
    else if (kind === 'plate') {
      if (!(await buildPlate(my, wasm))) return;
    } else if (!buildInsertBody(wasm)) return;
  } catch (e) {
    console.warn(e);
    if (my === gen) notice($('msg'), t('tools.error'));
    return;
  }
  if (my !== gen) return;
  const all = measureSoup(kind === 'plate' || bodies.length === 1 ? bodies[0].soup : concat(bodies.map((b) => b.soup)));
  viewer.show(bodies, reframe);
  $('empty').hidden = true;
  $('badge').hidden = false;
  const size = kind === 'plate' && plate ? [...layoutSize(plate.layout), all.size[2]] : all.size;
  // Plates fill a drawer to the half millimetre: show it.
  $('badge').textContent = `${size.map((v) => fmt(v, kind === 'plate' ? 1 : 0)).join(' × ')} mm`;
  ($('download') as HTMLButtonElement).disabled = false;
  // A big plate kept in one piece: the split editor can still cut it.
  $('gf-split').hidden = !(kind === 'plate' && value('printer') === 'none' && Math.max(size[0], size[1]) > 250);
  buttonLabel();
}

function concat(list: Float32Array[]): Float32Array {
  const out = new Float32Array(list.reduce((n, s) => n + s.length, 0));
  let o = 0;
  for (const s of list) {
    out.set(s, o);
    o += s.length;
  }
  return out;
}

function buttonLabel() {
  const n = kind === 'plate' && plate ? plate.plan.tiles.length : 1;
  $('download').textContent = n > 1 ? t(value('format') === '3mf' ? 'gf.dl3mf' : 'gf.dlZip', { n }) : t('tools.download');
}

let timer = 0, reframe = false;
/** Debounced rebuild; a size change asks to reframe the camera, and a later keystroke must not cancel that. */
const later = (f = false) => {
  reframe ||= f;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const r = reframe;
    reframe = false;
    void build(r);
  }, 150);
};

// ---------------------------------------------------------------------------------------------------------------------
// Downloads

function downloadPlate() {
  if (!plate) return;
  const { plan, tiles, keys, base } = plate;
  const n = tiles.length;
  if (n === 1) {
    const one = [{ name: 'baseplate', soup: tiles[0].soup }];
    if (value('format') === '3mf') download(writeModel('3mf', one, base), `${base}.3mf`, 'model/3mf');
    else download(writeModel('stl', one, base), `${base}.stl`, 'model/stl');
    return;
  }
  if (value('format') === '3mf') {
    // One object per tile, laid out as on the drawing (a slicer spreads them over its plates).
    const objs = bodies.map((b) => ({ name: b.name === 'keys' ? `keys_x${plan.keys}` : `tile_${b.name}`, soup: b.soup }));
    download(writeModel('3mf', objs, base), `${base}_${n}_tiles.3mf`, 'model/3mf');
    return;
  }
  const files: Zippable = {};
  for (const tile of tiles) {
    const m = measureSoup(tile.soup);
    files[`${base}/tile_${tile.name}.stl`] = soupToSTL(moved(tile.soup, -m.min[0], -m.min[1]), `SplitSTL Gridfinity tile ${tile.name}`);
  }
  if (keys) files[`${base}/keys_x${plan.keys}.stl`] = soupToSTL(keys, `SplitSTL Gridfinity connector keys x${plan.keys}`);
  files[`${base}/layout.svg`] = strToU8(layoutSvg(plate.layout, plan, true));
  files[`${base}/layout.txt`] = strToU8(layoutText(plate.layout, plan));
  download(zipSync(files), `${base}_${n}_tiles.zip`, 'application/zip');
}

$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  trackUse('gridfinity');
  if (kind === 'plate') return downloadPlate();
  const format = value('format') as 'stl' | '3mf';
  if (format === '3mf') download(writeModel('3mf', bodies, title), `${title}.3mf`, 'model/3mf');
  else download(writeModel('stl', bodies, title), `${title}.stl`, 'model/stl');
});

// ---------------------------------------------------------------------------------------------------------------------
// Controls

function showKind() {
  $('bin-opts').hidden = kind !== 'bin';
  $('plate-opts').hidden = kind !== 'plate';
  $('insert-opts').hidden = kind !== 'insert';
  $('gf-photo').hidden = kind !== 'insert' || !hasPicture();
  $('empty').textContent = t('tools.empty');
  // Until the new part is built, nothing from the previous mode is shown or downloadable.
  $('gf-info').textContent = '';
  delete $('gf-info').dataset.pockets;
  ($('download') as HTMLButtonElement).disabled = true;
}

function showHalf() {
  const h = half();
  for (const id of ['gx', 'gy', 'pgx', 'pgy', 'igx', 'igy']) {
    const el = $(id) as HTMLInputElement;
    el.step = h ? '0.5' : '1';
    el.min = h ? '0.5' : '1';
    if (!h) el.value = String(Math.max(1, Math.round(parseFloat(el.value) || 1)));
  }
  $('fill-field').hidden = h;
  for (const id of ['p-magnets', 'p-screws']) ($(id) as HTMLInputElement).disabled = h;
}

function showPlate() {
  $('fit-size').hidden = !checked('fit-on');
  $('plate-grid').hidden = checked('fit-on');
  $('bed-custom').hidden = value('printer') !== 'custom';
}

document.querySelectorAll<HTMLButtonElement>('#gf-kind button').forEach((b) =>
  b.addEventListener('click', () => {
    kind = b.dataset.value as Kind;
    document.querySelectorAll('#gf-kind button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    showKind();
    later(true);
  }),
);
document.querySelectorAll<HTMLButtonElement>('#ins-size button').forEach((b) =>
  b.addEventListener('click', () => {
    insSize = b.dataset.value as typeof insSize;
    document.querySelectorAll('#ins-size button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    $('ins-grid').hidden = insSize !== 'fixed';
    later(true);
  }),
);
const SIZE_IDS = ['gx', 'gy', 'units', 'pgx', 'pgy', 'fit-on', 'fit-w', 'fit-d', 'fill', 'center', 'printer', 'bed-w', 'bed-d', 'half', 'igx', 'igy', 'iunits'];
for (const id of [...SIZE_IDS, 'div-x', 'div-y', 'wall', 'lip', 'magnets', 'screws', 'scoop', 'label-tab', 'p-magnets', 'p-screws', 'connectors', 'depth', 'notch-w', 'i-lip', 'i-magnets'])
  $(id).addEventListener('change', () => later(SIZE_IDS.includes(id)));
$('labels').addEventListener('input', () => later());
$('half').addEventListener('change', showHalf);
for (const id of ['fit-on', 'printer']) $(id).addEventListener('change', showPlate);
$('format').addEventListener('change', buttonLabel);

fillPrinters();
showHalf();
showPlate();
initPhoto(() => {
  $('gf-photo').hidden = kind !== 'insert' || !hasPicture();
  if (kind === 'insert') later(true);
});
initToolPage('gridfinity', () => {
  fillPrinters();
  relabel();
  void build();
});
// Runs entirely in the browser: draw the default bin right away.
void build(true);
