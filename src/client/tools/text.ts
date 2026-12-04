// 3D text, name plate and keychain: raised text on a rounded plate, as STL or a two-colour 3MF.
import * as THREE from 'three';
import { $, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { extrude, loadFont, polygonPath, roundedRect, textShapes } from './text3d';
import { measureSoup, writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
let style: 'plate' | 'keychain' | 'text' = 'plate';
let bodies: { name: string; soup: Float32Array; color: string }[] = [];

async function build(frame = false) {
  notice($('msg'), null);
  const text = ($('text') as HTMLTextAreaElement).value || ' ';
  let font;
  try {
    font = await loadFont(($('font') as HTMLSelectElement).value);
  } catch {
    return notice($('msg'), t('tools.error'));
  }
  const size = Math.max(3, num('size', 20));
  const depth = Math.max(0.4, num('depth', 2));
  const plateT = Math.max(0.6, num('plate-t', 3));
  const pad = Math.max(0, num('pad', 4));
  const { shapes, box } = textShapes(font, text, size);
  if (!shapes.length) return notice($('msg'), t('tt.empty'));
  const onPlate = style !== 'text';
  const textSoup = extrude(shapes, depth, onPlate ? plateT : 0);
  bodies = [];
  if (onPlate) {
    const w = box.max.x - box.min.x + 2 * pad, h = box.max.y - box.min.y + 2 * pad;
    const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
    let plate: THREE.Shape;
    if (style === 'keychain') {
      // Room for the ring on the left: hole plus a wall around it.
      const hole = Math.max(2, num('hole', 5));
      const extra = hole + 2 * Math.max(2, pad * 0.75);
      plate = roundedRect(cx - extra / 2, cy, w + extra, h, Math.min(num('radius', 3) + hole / 2, h / 2));
      plate.holes.push(polygonPath(cx - w / 2 - extra / 2, cy, hole / 2, 0));
    } else plate = roundedRect(cx, cy, w, h, num('radius', 3));
    bodies.push({ name: 'plate', soup: extrude([plate], plateT, 0, 12), color: '#3d4450' });
  }
  bodies.push({ name: 'text', soup: textSoup, color: '#b0894f' });
  const all = measureSoup(bodies.length > 1 ? new Float32Array([...bodies[0].soup, ...bodies[1].soup]) : textSoup);
  $('out-size').textContent = t('tt.result', { size: all.size.map((v) => fmt(v, 1)).join(' × ') });
  viewer.show(bodies, frame);
  $('empty').hidden = true;
  $('badge').hidden = false;
  $('badge').textContent = `${all.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
}

let timer = 0;
const later = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => build(), 200);
};

document.querySelectorAll<HTMLButtonElement>('#style button').forEach((b) =>
  b.addEventListener('click', () => {
    style = b.dataset.value as typeof style;
    document.querySelectorAll('#style button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    for (const id of ['plate-t', 'pad', 'radius']) ($(id) as HTMLInputElement).disabled = style === 'text';
    ($('hole') as HTMLInputElement).disabled = style !== 'keychain';
    build(true);
  }),
);
($('hole') as HTMLInputElement).disabled = true;
$('text').addEventListener('input', later);
for (const id of ['font', 'size', 'depth', 'plate-t', 'pad', 'radius', 'hole']) $(id).addEventListener('change', () => build(id === 'size' || id === 'font'));
$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  const format = ($('format') as HTMLSelectElement).value as '3mf' | 'stl';
  trackUse('text');
  const slug = (($('text') as HTMLTextAreaElement).value.trim().split(/\s+/)[0] || 'text').replace(/[^\w-]+/g, '').slice(0, 24) || 'text';
  download(writeModel(format, bodies.map(({ name, soup }) => ({ name, soup })), slug), `${slug}_${style}.${format}`, format === '3mf' ? 'model/3mf' : 'model/stl');
});
function labels() {
  const sel = $('format') as HTMLSelectElement;
  sel.options[0].textContent = t('tt.f3mf');
  sel.options[1].textContent = 'STL';
}
initToolPage('text', labels);
labels();
build(true);
