// Tolerance test: a plate with holes from tight to loose (labelled) and the matching pins, to find your printer's clearance.
import * as THREE from 'three';
import { $, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { extrude, loadFont, polygonPath, roundedRect, textShapes } from './text3d';
import { writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
let shape: 'round' | 'square' | 'hex' = 'round';
let bodies: { name: string; soup: Float32Array; color: string }[] = [];

const SIDES = { round: 0, square: 4, hex: 6 } as const;
/** Circumradius of a polygon whose inscribed radius (half the across-flats size) is `r`. */
const circum = (r: number, sides: number) => (sides ? r / Math.cos(Math.PI / sides) : r);
const rotation = (sides: number) => (sides === 4 ? Math.PI / 4 : sides === 6 ? Math.PI / 6 : 0);

async function build(frame = false) {
  notice($('msg'), null);
  const size = Math.max(2, num('size', 6));
  const from = Math.max(0, num('from', 0.05)), to = Math.max(from, num('to', 0.4)), step = Math.max(0.01, num('step', 0.05));
  const steps: number[] = [];
  for (let c = from; c <= to + 1e-9 && steps.length < 16; c += step) steps.push(Math.round(c * 1000) / 1000);
  const plateT = Math.max(2, num('plate-t', 5));
  const pinLen = Math.max(3, num('pin', 10));
  const sides = SIDES[shape];
  let font;
  try {
    font = await loadFont('ArchivoBlack-Regular.ttf');
  } catch {
    return notice($('msg'), t('tools.error'));
  }
  const labelH = Math.max(2.5, Math.min(4, size * 0.5));
  const labels = steps.map((c) => textShapes(font, c.toFixed(2).replace(/^0/, ''), labelH));
  const labelW = Math.max(...labels.map((l) => l.box.max.x - l.box.min.x));
  const pitch = Math.max(size + 2 * to + 4, labelW + 3);
  const wall = 4;
  const w = steps.length * pitch + wall, h = size + 2 * to + 2 * wall + labelH + 3;
  const holeY = -h / 2 + wall + size / 2 + to;
  const plate = roundedRect(0, 0, w, h, 3);
  steps.forEach((c, i) => {
    const x = -w / 2 + wall / 2 + pitch * (i + 0.5);
    plate.holes.push(polygonPath(x, holeY, circum(size / 2 + c, sides), sides, rotation(sides)));
  });
  // Labels raised 0.6 mm above each hole.
  const labelSoups: Float32Array[] = labels.map((l, i) => {
    const x = -w / 2 + wall / 2 + pitch * (i + 0.5);
    const y = h / 2 - 1.5 - labelH;
    const dx = x - (l.box.min.x + l.box.max.x) / 2, dy = y - l.box.min.y;
    const soup = extrude(l.shapes, 0.6, plateT, 3);
    for (let k = 0; k < soup.length; k += 3) {
      soup[k] += dx;
      soup[k + 1] += dy;
    }
    return soup;
  });
  // Two pins at the nominal size.
  const pins: Float32Array[] = [];
  for (let k = 0; k < 2; k++) {
    const x = -size * 1.2 + k * size * 2.4, y = -h / 2 - size - 4;
    const outline = polygonPath(x, y, circum(size / 2, sides), sides, rotation(sides));
    pins.push(extrude([new THREE.Shape(outline.getPoints().reverse())], pinLen, 0, 32));
  }
  bodies = [
    { name: 'test plate', soup: extrude([plate], plateT, 0, 32), color: '#3d4450' },
    { name: 'labels', soup: concat(labelSoups), color: '#b0894f' },
    { name: 'pins', soup: concat(pins), color: '#5f7f6b' },
  ];
  $('results').innerHTML = steps
    .map((c, i) => `<dt>${t('tf.hole', { n: i + 1 })}</dt><dd>${fmt(size + 2 * c, 2)} mm <span class="hint">(${t('tf.gap')} ${fmt(c, 2)})</span></dd>`)
    .join('');
  viewer.show(bodies, frame);
  $('empty').hidden = true;
  $('badge').hidden = false;
  $('badge').textContent = `${fmt(w, 0)} × ${fmt(h, 0)} mm · ${steps.length} ${t('tf.holes')}`;
}

function concat(list: Float32Array[]) {
  const out = new Float32Array(list.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of list) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

document.querySelectorAll<HTMLButtonElement>('#shape button').forEach((b) =>
  b.addEventListener('click', () => {
    shape = b.dataset.value as typeof shape;
    document.querySelectorAll('#shape button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    build();
  }),
);
for (const id of ['size', 'pin', 'from', 'to', 'step', 'plate-t']) $(id).addEventListener('change', () => build(true));
$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  trackUse('tolerance');
  const format = ($('format') as HTMLSelectElement).value as '3mf' | 'stl';
  download(writeModel(format, bodies.map(({ name, soup }) => ({ name, soup })), `tolerance_${shape}`), `tolerance_test_${shape}_${num('size', 6)}mm.${format}`, format === '3mf' ? 'model/3mf' : 'model/stl');
});
initToolPage('tolerance', () => build());
build(true);
