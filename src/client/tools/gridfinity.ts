// Gridfinity generator: bins (compartments, scoop, label tab, lip, magnets, screws) and baseplates (drawer fit).
// Everything runs in the browser and is free: STL, or raised labels on the tabs in a second colour (3MF for AMS).
import { $, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { manifold } from './manifold';
import { MiniViewer } from './mini-viewer';
import { extrude, loadFont, textShapes } from './text3d';
import { buildBaseplate, buildBin, type BinResult } from '../../shared/gridfinity';
import { measureSoup, writeModel } from '../../shared/writers';
import type { MeshData } from '../../shared/types';

const viewer = new MiniViewer($('stage'));
let kind: 'bin' | 'plate' = 'bin';
let bodies: { name: string; soup: Float32Array; color: string }[] = [];
let title = 'gridfinity';

const checked = (id: string) => ($(id) as HTMLInputElement).checked;

function soupOf(m: MeshData): Float32Array {
  const s = new Float32Array(m.indices.length * 3);
  for (let i = 0; i < m.indices.length; i++) s.set(m.positions.subarray(m.indices[i] * 3, m.indices[i] * 3 + 3), i * 3);
  return s;
}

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

async function build(frame = false) {
  notice($('msg'), null);
  const wasm = await manifold();
  try {
    if (kind === 'bin') {
      const bin = buildBin(wasm, {
        gx: num('gx', 2), gy: num('gy', 1), units: num('units', 6), dividersX: num('div-x', 0), dividersY: num('div-y', 0),
        wall: Number(($('wall') as HTMLSelectElement).value), lip: checked('lip'), magnets: checked('magnets'), screws: checked('screws'),
        scoop: checked('scoop'), labelTab: checked('label-tab'),
      });
      bodies = [{ name: 'bin', soup: soupOf(bin.mesh), color: '#3b5f8f' }];
      const text = await labels(bin);
      if (text) bodies.push({ name: 'labels', soup: text, color: '#f4efe6' });
      title = `gridfinity_bin_${bin.params.gx}x${bin.params.gy}x${bin.params.units}`;
      $('gf-info').textContent = t('gf.binInfo', { n: bin.compartments.length, h: fmt(bin.size[2], 1), tabs: bin.tabs.length });
    } else {
      const fit = checked('fit-on');
      const plate = buildBaseplate(wasm, {
        gx: num('pgx', 4), gy: num('pgy', 4), magnets: checked('p-magnets'), screws: checked('p-screws'),
        ...(fit ? { fitMm: [num('fit-w', 400), num('fit-d', 300)] as [number, number] } : {}),
      });
      bodies = [{ name: 'baseplate', soup: soupOf(plate.mesh), color: '#3d4450' }];
      title = `gridfinity_baseplate_${plate.gx}x${plate.gy}`;
      $('gf-info').textContent = t(fit ? 'gf.plateFit' : 'gf.plateInfo', { gx: plate.gx, gy: plate.gy, px: fmt(plate.padding[0], 1), py: fmt(plate.padding[1], 1) });
    }
  } catch (e) {
    console.warn(e);
    return notice($('msg'), t('tools.error'));
  }
  const all = measureSoup(bodies.length > 1 ? new Float32Array([...bodies[0].soup, ...bodies[1].soup]) : bodies[0].soup);
  viewer.show(bodies, frame);
  $('empty').hidden = true;
  $('badge').hidden = false;
  $('badge').textContent = `${all.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
  ($('download') as HTMLButtonElement).disabled = false;
  // Big plates: the split editor cuts them for the printer.
  $('gf-split').hidden = !(kind === 'plate' && Math.max(all.size[0], all.size[1]) > 250);
}

let timer = 0, reframe = false;
/** Debounced rebuild; a size change asks to reframe the camera, and a later keystroke must not cancel that. */
const later = (frame = false) => {
  reframe ||= frame;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const f = reframe;
    reframe = false;
    void build(f);
  }, 150);
};

document.querySelectorAll<HTMLButtonElement>('#gf-kind button').forEach((b) =>
  b.addEventListener('click', () => {
    kind = b.dataset.value as typeof kind;
    document.querySelectorAll('#gf-kind button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    $('bin-opts').hidden = kind !== 'bin';
    $('plate-opts').hidden = kind !== 'plate';
    later(true);
  }),
);
for (const id of ['gx', 'gy', 'units', 'div-x', 'div-y', 'wall', 'lip', 'magnets', 'screws', 'scoop', 'label-tab', 'pgx', 'pgy', 'p-magnets', 'p-screws', 'fit-on', 'fit-w', 'fit-d'])
  $(id).addEventListener('change', () => later(['gx', 'gy', 'units', 'pgx', 'pgy', 'fit-on', 'fit-w', 'fit-d'].includes(id)));
$('labels').addEventListener('input', () => later());
$('fit-on').addEventListener('change', () => {
  $('fit-size').hidden = !checked('fit-on');
  $('plate-grid').hidden = checked('fit-on');
});

$('download').addEventListener('click', () => {
  if (!bodies.length) return;
  const format = ($('format') as HTMLSelectElement).value as 'stl' | '3mf';
  trackUse('gridfinity');
  if (format === '3mf') download(writeModel('3mf', bodies, title), `${title}.3mf`, 'model/3mf');
  else download(writeModel('stl', bodies, title), `${title}.stl`, 'model/stl');
});

initToolPage('gridfinity', () => void build());
// Runs entirely in the browser: draw the default bin right away.
void build(true);
