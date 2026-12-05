import { strToU8, zipSync, type Zippable } from 'fflate';
import { meshToSTL } from './stl';
import { estimateTotal, layoutPlates, meshArea } from './estimate';
import type { MeshData, PinGroup, SplitParams, SplitResult, Vec3 } from './types';

export const BRAND = 'SplitSTL';

/** Magnet pockets are this much deeper than the magnet (same as the engine). */
const MAGNET_EXTRA = 0.2;

export function safeBaseName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (base || 'model').slice(0, 40);
}

interface Extent {
  min: number[];
  max: number[];
}

/** Something to print: a part, a block of pins or the fit-test coupon. */
interface Printable {
  name: string;
  mesh: MeshData;
  ext: Extent;
}

/** A printable on a build plate: lower-left corner at (x, y), turned 90° around Z when `rot`. */
interface Placement extends Printable {
  x: number;
  y: number;
  /** Height of the object's lowest point (0 = on the bed). */
  z?: number;
  rot: boolean;
}

/** Builds the downloadable ZIP (STL per part, ready-to-slice plates, pin plates, guide) and a 3MF project. */
export function buildPackage(result: SplitResult, params: SplitParams, baseName: string, orderNote?: string, preview?: Uint8Array) {
  const base = safeBaseName(baseName);
  const dir = `${base}_${BRAND}`;
  const files: Zippable = {};
  const fileList: string[] = [];
  const add = (path: string, data: Uint8Array, level: 0 | 6 = 6) => {
    files[`${dir}/${path}`] = [data, { level }];
    fileList.push(path);
  };
  const printable = (name: string, mesh: MeshData): Printable => ({ name, mesh, ext: meshExtent(mesh) });

  const objects: Printable[] = [];
  for (const p of result.parts) {
    add(`parts/${base}_${p.id}.stl`, meshToSTL(p.printMesh!, `${BRAND} ${base} ${p.id}`));
    objects.push(printable(p.id, p.printMesh!));
  }

  for (const g of result.pins) {
    if (!g.mesh) continue;
    for (const plate of pinPlateMeshes(g, params.bed)) {
      const kind = g.shape === 'hex' ? 'hex' : g.shape === 'd' ? 'D' : 'd';
      const name = `connectors/pins_${kind}${fmt(g.diameter)}mm_L${fmt(g.length)}mm_${plate.count}x${plate.index > 1 ? `_plate${plate.index}` : ''}.stl`;
      add(name, meshToSTL(plate.mesh, `${BRAND} pins ${kind}${g.diameter} L${g.length}`));
      objects.push(printable(`pins ${g.shape === 'hex' ? 'hex ' : g.shape === 'd' ? 'D ' : 'Ø'}${g.diameter}×${g.length} mm ×${plate.count}`, plate.mesh));
    }
  }

  if (result.coupon) {
    add('connectors/fit_test_1-2-3.stl', meshToSTL(result.coupon, `${BRAND} fit test`));
    objects.push(printable('fit test', result.coupon));
  }

  // Everything packed on as few build plates as possible, one ready-to-slice 3MF per plate.
  const plates = packPlates(objects, params);
  const plateFiles = plates.map((_, i) => `plates/${base}_plate${String(i + 1).padStart(2, '0')}.3mf`);
  // Already compressed: store as is.
  plates.forEach((items, i) => add(plateFiles[i], build3MF(items, `${base} plate ${i + 1}`), 0));

  const readme = buildReadme(result, params, base, plates, plateFiles) + (orderNote ? '\r\n\r\n' + orderNote + '\r\n' : '');
  add('README.txt', strToU8(readme));
  const assembly = {
    generator: BRAND,
    model: base,
    modelSize_mm: result.modelSize.map(r1),
    mode: result.mode,
    ...(result.mode === 'natural' ? { joints: result.joins?.map((j) => ({ axis: 'XYZ'[j.axis], at_mm: r1(j.at), parts: [j.lo, j.hi], connectors: j.connectors })) } : { grid: result.grid, cuts_mm: result.cuts }),
    printer_bed_mm: params.bed,
    ...(params.tilt && (params.tilt[0] || params.tilt[1]) ? { cutTilt_deg: { aroundX: params.tilt[0], aroundY: params.tilt[1] } } : {}),
    connector: params.connector,
    parts: result.parts.map((p) => ({
      id: p.id, file: `parts/${base}_${p.id}.stl`, ...(result.mode === 'natural' ? {} : { gridCell: p.cell.map((c) => c + 1) }),
      size_mm: p.size.map(r1), printSize_mm: p.printSize.map(r1), volume_cm3: r1(p.volume / 1000), faceOnBed: p.downFace, fitsPrinter: p.fits,
    })),
    plates: plates.map((items, i) => ({ file: plateFiles[i], objects: items.map((o) => o.name) })),
    assemblyOrder: assemblyOrder(result).map((s) => stepText(s, 'en')),
    pins: result.pins.map((g) => ({ diameter_mm: g.diameter, length_mm: g.length, count: g.count, ...(g.shape ? { shape: g.shape } : {}) })),
    ...(params.connector.type === 'magnets'
      ? { magnets: { count: 2 * result.connectors.length, diameter_mm: params.connector.diameter, thickness_mm: params.connector.depth } }
      : {}),
    connectors: result.connectors.map((c) => ({
      axis: 'XYZ'[c.axis], at_mm: r1(c.at), u: r1(c.u), v: r1(c.v), diameter_mm: c.diameter, between: [connectorEnd(result, c.lo), connectorEnd(result, c.hi)],
      ...(c.shape ? { shape: c.shape } : {}),
      ...(c.dovetail ? { dovetail: { slideAngle_deg: c.dovetail.angle, width_mm: c.dovetail.width, topWidth_mm: c.dovetail.top, height_mm: c.dovetail.height, length_mm: c.dovetail.length } } : {}),
    })),
  };
  add('assembly.json', strToU8(JSON.stringify(assembly, null, 2)));
  if (preview) add('assembly.png', preview);
  add('assembly.html', strToU8(buildAssemblyHtml(result, params, base, !!preview, plates, plateFiles)));

  const zip = zipSync(files);
  const threeMF = build3MF(projectLayout(plates, params.bed), base);
  return { zip, threeMF, files: fileList, plates: plates.length };
}

function fmt(v: number) {
  return String(Math.round(v * 10) / 10).replace('.', 'p');
}

function r1(v: number) {
  return Math.round(v * 10) / 10;
}

function cellName(c: Vec3) {
  return `X${c[0] + 1}-Y${c[1] + 1}-Z${c[2] + 1}`;
}

/** Where a part sits: its grid cell, or nothing for a natural-joint split (parts are not on a grid). */
function partPlace(result: SplitResult, c: Vec3) {
  return result.mode === 'natural' ? '–' : cellName(c);
}

/** Name of the part a connector belongs to: grid cell, or the part ID for a natural-joint split. */
function connectorEnd(result: SplitResult, c: Vec3) {
  if (result.mode !== 'natural') return cellName(c);
  return result.parts.find((p) => p.cell[0] === c[0] && p.cell[1] === c[1] && p.cell[2] === c[2])?.id ?? '?';
}

function pinPlateMeshes(g: PinGroup, bed: Vec3) {
  const mesh = g.mesh!;
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    minX = Math.min(minX, mesh.positions[i]);
    maxX = Math.max(maxX, mesh.positions[i]);
    maxY = Math.max(maxY, mesh.positions[i + 1]);
  }
  const pitchX = maxX - minX + 4, pitchY = maxY + 4;
  const cols = Math.max(1, Math.floor((bed[0] - 10) / pitchX));
  const rows = Math.max(1, Math.floor((bed[1] - 10) / pitchY));
  const perPlate = cols * rows;
  const plates: { mesh: MeshData; count: number; index: number }[] = [];
  for (let start = 0, index = 1; start < g.count; start += perPlate, index++) {
    const count = Math.min(perPlate, g.count - start);
    const usedCols = Math.min(cols, count);
    const usedRows = Math.ceil(count / cols);
    const x0 = (bed[0] - usedCols * pitchX) / 2, y0 = (bed[1] - usedRows * pitchY) / 2;
    const nv = mesh.positions.length / 3;
    const positions = new Float32Array(mesh.positions.length * count);
    const indices = new Uint32Array(mesh.indices.length * count);
    for (let k = 0; k < count; k++) {
      const dx = x0 + (k % cols) * pitchX, dy = y0 + Math.floor(k / cols) * pitchY;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        positions[k * mesh.positions.length + i] = mesh.positions[i] + dx;
        positions[k * mesh.positions.length + i + 1] = mesh.positions[i + 1] + dy;
        positions[k * mesh.positions.length + i + 2] = mesh.positions[i + 2];
      }
      for (let i = 0; i < mesh.indices.length; i++) indices[k * mesh.indices.length + i] = mesh.indices[i] + k * nv;
    }
    plates.push({ mesh: { positions, indices }, count, index });
  }
  return plates;
}

/** Packs the printables onto build plates (largest first), in bed coordinates. */
function packPlates(objects: Printable[], params: SplitParams): Placement[][] {
  const sizes = objects.map((o) => [o.ext.max[0] - o.ext.min[0], o.ext.max[1] - o.ext.min[1]] as [number, number]);
  const { plates, slots } = layoutPlates(sizes, [params.bed[0], params.bed[1]], params.margin);
  const out: Placement[][] = Array.from({ length: plates }, () => []);
  slots.forEach((s, i) => out[s.plate].push({ ...objects[i], x: s.x, y: s.y, rot: s.rot }));
  // Parts first, in ID order, then pins and the coupon.
  for (const items of out) items.sort((a, b) => Number(!/^P\d/.test(a.name)) - Number(!/^P\d/.test(b.name)) || a.name.localeCompare(b.name));
  return out;
}

/** All plates side by side in one project, in a grid with a 20 % gap like multi-plate slicers. */
function projectLayout(plates: Placement[][], bed: Vec3): Placement[] {
  const cols = Math.ceil(Math.sqrt(plates.length));
  return plates.flatMap((items, i) => {
    const ox = (i % cols) * bed[0] * 1.2, oy = -Math.floor(i / cols) * bed[1] * 1.2;
    return items.map((it) => ({ ...it, x: it.x + ox, y: it.y + oy }));
  });
}

/** A 3MF holding the given bodies where they are (used by the free tools, e.g. a two-colour name plate). */
export function simple3MF(objects: { name: string; mesh: MeshData }[], title: string): Uint8Array {
  return build3MF(
    objects.map((o) => {
      const ext = meshExtent(o.mesh);
      return { ...o, ext, x: ext.min[0], y: ext.min[1], z: ext.min[2], rot: false };
    }),
    title,
  );
}

function build3MF(items: Placement[], title: string): Uint8Array {
  const chunks: string[] = [];
  chunks.push(
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    `<metadata name="Title">${esc(title)}</metadata>\n<metadata name="Application">${BRAND}</metadata>\n<resources>\n`,
  );
  const build: string[] = [];
  items.forEach((o, i) => {
    const e = o.ext;
    const p = o.mesh.positions;
    const v: string[] = [];
    for (let k = 0; k < p.length; k += 3)
      v.push(`<vertex x="${n4(p[k] - e.min[0])}" y="${n4(p[k + 1] - e.min[1])}" z="${n4(p[k + 2] - e.min[2])}"/>`);
    const t: string[] = [];
    const idx = o.mesh.indices;
    for (let k = 0; k < idx.length; k += 3) t.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
    chunks.push(
      `<object id="${i + 1}" type="model" name="${esc(o.name)}"><mesh><vertices>\n`, v.join('\n'),
      '\n</vertices><triangles>\n', t.join('\n'), '\n</triangles></mesh></object>\n',
    );
    // A quarter turn maps (x, y) to (-y, x): shift by the footprint depth to keep the corner at (x, y).
    const depth = e.max[1] - e.min[1];
    const z = n4(o.z ?? 0);
    const transform = o.rot ? `0 1 0 -1 0 0 0 0 1 ${n4(o.x + depth)} ${n4(o.y)} ${z}` : `1 0 0 0 1 0 0 0 1 ${n4(o.x)} ${n4(o.y)} ${z}`;
    build.push(`<item objectid="${i + 1}" transform="${transform}"/>`);
  });
  chunks.push('</resources>\n<build>\n', build.join('\n'), '\n</build>\n</model>\n');
  const model = strToU8(chunks.join(''));
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': [model, { level: 6 }],
  });
}

function meshExtent(m: MeshData): Extent {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let r = 0; r < 3; r++) {
      min[r] = Math.min(min[r], m.positions[i + r]);
      max[r] = Math.max(max[r], m.positions[i + r]);
    }
  return { min, max };
}

function n4(v: number) {
  return String(Math.round(v * 10000) / 10000);
}

function esc(s: string) {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
}

// ---------------------------------------------------------------- assembly order

interface Step {
  /** Join the parts of one row along X, the rows of one layer along Y, or stack the layers along Z. */
  kind: 'row' | 'layer' | 'stack' | 'join';
  z: number;
  y: number;
  items: string[];
}

/**
 * Order that keeps every dowel insertable: parts of a row first (along X), then the rows of each layer
 * (along Y), then the layers (along Z). In each sub-assembly all remaining dowels are parallel.
 */
function assemblyOrder(result: SplitResult): Step[] {
  if (result.mode === 'natural')
    return [...(result.joins ?? [])].reverse().map((j) => ({ kind: 'join', z: j.axis, y: j.connectors, items: [j.lo, j.hi] }));
  const [gx, gy, gz] = result.grid;
  const at = (x: number, y: number, z: number) =>
    result.parts.filter((p) => p.cell[0] === x && p.cell[1] === y && p.cell[2] === z).map((p) => p.id).join('/');
  const steps: Step[] = [];
  const layers: number[] = [];
  for (let z = 0; z < gz; z++) {
    const rows: number[] = [];
    for (let y = 0; y < gy; y++) {
      // Runs of neighbouring cells along X; an empty cell splits a row.
      const runs: string[][] = [[]];
      for (let x = 0; x < gx; x++) {
        const ids = at(x, y, z);
        if (ids) runs[runs.length - 1].push(ids);
        else if (runs[runs.length - 1].length) runs.push([]);
      }
      if (!runs[0].length) continue;
      rows.push(y);
      for (const run of runs) if (run.length > 1) steps.push({ kind: 'row', z, y, items: run });
    }
    if (!rows.length) continue;
    layers.push(z);
    if (rows.length > 1) steps.push({ kind: 'layer', z, y: 0, items: rows.map((y) => `Y${y + 1}`) });
  }
  if (layers.length > 1) steps.push({ kind: 'stack', z: 0, y: 0, items: layers.map((z) => `Z${z + 1}`) });
  return steps;
}

function stepText(s: Step, lang: 'fr' | 'en'): string {
  // Natural split: z holds the axis of the cut face, y the number of connectors.
  if (s.kind === 'join')
    return lang === 'fr'
      ? `Assemblez ${s.items.join(' + ')} (face ${'XYZ'[s.z]}${s.y ? `, ${s.y} connecteur${s.y > 1 ? 's' : ''}` : ''})`
      : `Join ${s.items.join(' + ')} (${'XYZ'[s.z]} face${s.y ? `, ${s.y} connector${s.y > 1 ? 's' : ''}` : ''})`;
  if (s.kind === 'row')
    return lang === 'fr'
      ? `Couche Z${s.z + 1}, rangée Y${s.y + 1} : assemblez ${s.items.join(' + ')} (le long de X)`
      : `Layer Z${s.z + 1}, row Y${s.y + 1}: join ${s.items.join(' + ')} (along X)`;
  if (s.kind === 'layer')
    return lang === 'fr'
      ? `Couche Z${s.z + 1} : assemblez les rangées ${s.items.join(' → ')} (le long de Y)`
      : `Layer Z${s.z + 1}: join rows ${s.items.join(' → ')} (along Y)`;
  return lang === 'fr' ? `Empilez les couches ${s.items.join(' → ')} (le long de Z)` : `Stack layers ${s.items.join(' → ')} (along Z)`;
}

function pinLabel(g: PinGroup, lang: 'fr' | 'en') {
  if (g.shape === 'hex') return lang === 'fr' ? `hexagonale ${g.diameter} mm sur plats` : `hexagonal ${g.diameter} mm across flats`;
  if (g.shape === 'd') return lang === 'fr' ? `en D Ø${g.diameter} mm` : `D-shaped Ø${g.diameter} mm`;
  return `Ø${g.diameter} mm`;
}

function magnetSpec(params: SplitParams) {
  const c = params.connector;
  return {
    magnet: `Ø${r1(c.diameter)} × ${r1(c.depth)} mm`,
    pocket: `Ø${(c.diameter + 2 * c.clearance).toFixed(2)} × ${(c.depth + MAGNET_EXTRA).toFixed(1)} mm`,
  };
}

// ---------------------------------------------------------------- guides

/** Printable assembly guide: exploded view, layer maps, plates, assembly order and parts list. */
function buildAssemblyHtml(result: SplitResult, params: SplitParams, base: string, withImage: boolean, plates: Placement[][], plateFiles: string[]): string {
  const rows = result.parts
    .map(
      (p) =>
        `<tr><td><b>${p.id}</b></td><td>${partPlace(result, p.cell)}</td><td>${p.printSize.map((v) => v.toFixed(0)).join(' × ')} mm</td><td>${p.downFace ?? '–'}</td><td>${(p.volume / 1000).toFixed(1)} cm³</td></tr>`,
    )
    .join('');
  const layers: string[] = [];
  for (let z = result.grid[2] - 1; z >= 0; z--) {
    const lines: string[] = [];
    for (let y = result.grid[1] - 1; y >= 0; y--) {
      const cells: string[] = [];
      for (let x = 0; x < result.grid[0]; x++) {
        const ids = result.parts.filter((p) => p.cell[0] === x && p.cell[1] === y && p.cell[2] === z).map((p) => p.id);
        cells.push(`<td>${ids.join('<br>') || '·'}</td>`);
      }
      lines.push(`<tr>${cells.join('')}</tr>`);
    }
    layers.push(`<div class="layer"><h3>Z${z + 1}</h3><table class="map">${lines.join('')}</table></div>`);
  }
  const c = params.connector;
  const pins = result.pins
    .map((g) => (g.shape ? `<li>${g.count} × ${pinLabel(g, 'fr')} / ${pinLabel(g, 'en')}, ${g.length} mm</li>` : `<li>${g.count} × Ø${g.diameter} mm, ${g.length} mm</li>`))
    .join('');
  const plateRows = plates
    .map((items, i) => `<tr><td><b>${i + 1}</b></td><td>${esc(plateFiles[i])}</td><td>${items.map((o) => esc(o.name)).join(', ')}</td></tr>`)
    .join('');
  const order = assemblyOrder(result)
    .map((s) => `<li>${esc(stepText(s, 'fr'))}<br><span class="muted">${esc(stepText(s, 'en'))}</span></li>`)
    .join('');
  const m = magnetSpec(params);
  const magnets =
    c.type === 'magnets' && result.connectors.length
      ? `<h2>Aimants / Magnets</h2>
<p><b>${2 * result.connectors.length} × ${m.magnet}</b> (logements / pockets ${m.pocket}).</p>
<p>Empilez tous les aimants en une colonne et marquez au feutre la face du dessus. Côté gauche / avant / bas de chaque coupe : face marquée visible. Côté droit / arrière / haut : face marquée cachée. Chaque paire s'attire.<br>
<span class="muted">Stack all magnets in one column and mark the top face. On the left / front / bottom side of every cut: marked face visible. On the right / back / top side: marked face hidden. Every pair attracts.</span></p>`
      : '';
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(base)} · assemblage / assembly</title>
<style>
body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#16181b;max-width:960px;margin:0 auto;padding:24px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:28px 0 10px}h3{font-size:14px;margin:0 0 6px;color:#5f646b}
img{width:100%;border-radius:12px;border:1px solid #e2dfd8}
table{border-collapse:collapse}td,th{border:1px solid #e2dfd8;padding:5px 9px;text-align:left;font-size:13.5px}
.layers{display:flex;flex-wrap:wrap;gap:18px}.map td{text-align:center;min-width:44px;font-weight:600}
.muted{color:#5f646b}ol li{margin:6px 0}@media print{body{padding:0}}
</style></head><body>
<h1>${esc(base)}</h1>
<p class="muted">${result.modelSize.map((v) => v.toFixed(0)).join(' × ')} mm · ${result.parts.length} pièces / parts · ${plates.length > 1 ? `${plates.length} plateaux / plates` : '1 plateau / plate'} · ${params.bed.join(' × ')} mm · ${BRAND}</p>
${withImage ? '<img src="assembly.png" alt="Vue éclatée / exploded view">' : ''}
${result.mode === 'natural' ? `<h2>Découpe aux articulations / Natural-joint split</h2>
<p class="muted">Chaque pièce a été coupée à son endroit le plus fin (cou, poignet, pied…). Suivez l'ordre d'assemblage ci-dessous / Each piece was cut at its narrowest place (neck, wrist, foot…). Follow the assembly order below.</p>` : `<h2>Plan par couche / Layer map</h2>
<p class="muted">Vue de dessus, X de gauche à droite, Y de l'avant vers l'arrière / Top view, X left to right, Y front to back.</p>
<div class="layers">${layers.join('')}</div>`}
<h2>Plateaux prêts à imprimer / Ready-to-print plates</h2>
<p class="muted">Ouvrez chaque fichier de <b>plates/</b> dans votre slicer : les pièces sont déjà orientées et rangées sur le plateau. / Open each file in <b>plates/</b> in your slicer: parts are already oriented and arranged on the bed.</p>
<table><tr><th>#</th><th>Fichier / File</th><th>Contenu / Contents</th></tr>${plateRows}</table>
${order ? `<h2>Ordre d'assemblage / Assembly order</h2><ol>${order}</ol>` : ''}
<h2>Pièces / Parts</h2>
<table><tr><th>ID</th><th>Grille / Grid</th><th>Impression / Print</th><th>Face au plateau / On bed</th><th>Volume</th></tr>${rows}</table>
${c.type === 'pins' && pins ? `<h2>Chevilles / Dowels</h2><ul>${pins}</ul>` : ''}
${magnets}
<h2>Étapes / Steps</h2>
<ol>
<li>Imprimez les plateaux de <b>plates/</b> (ou les pièces de <b>parts/</b>, déjà orientées) / Print the plates in <b>plates/</b> (or the files in <b>parts/</b>, already oriented).</li>
${c.type === 'pins' ? `<li>Imprimez les chevilles de <b>connectors/</b> à plat${c.shape === 'hex' || c.shape === 'd' ? '' : ', ou utilisez des tourillons du même diamètre'} / Print the dowels in <b>connectors/</b> flat${c.shape === 'hex' || c.shape === 'd' ? '' : ', or use dowels of the same diameter'}.</li>` : ''}${c.type === 'dovetail' && result.connectors.length ? "<li>Imprimez d'abord <b>connectors/fit_test_1-2-3.stl</b> : trois rainures (0,05 mm plus serrée, votre jeu, 0,05 mm plus large) et une languette / Print <b>connectors/fit_test_1-2-3.stl</b> first: three grooves (0.05 mm tighter, your clearance, 0.05 mm looser) and a tongue.</li><li>Queues d'aronde : glissez chaque languette dans sa rainure depuis le côté ouvert, avant d'assembler les joints voisins / Dovetails: slide each tongue into its groove from the open end, before the neighbouring joints.</li>" : ''}
${c.type === 'magnets' ? "<li>Imprimez d'abord <b>connectors/fit_test_1-2-3.stl</b> et choisissez le logement où l'aimant tient bien / Print <b>connectors/fit_test_1-2-3.stl</b> first and pick the pocket that holds the magnet well.</li>" : ''}
<li>Assemblez à blanc dans l'ordre ci-dessus, en suivant les numéros gravés / Dry-fit in the order above, following the engraved numbers.</li>
<li>${c.type === 'magnets' ? 'Collez les aimants (cyanoacrylate) en respectant la polarité ; les pièces restent démontables / Glue the magnets in (CA glue) with the right polarity; parts stay removable.' : 'Collez (cyanoacrylate pour le PLA/PETG, époxy pour les grandes pièces), puis poncez les jointures / Glue (CA for PLA/PETG, epoxy for large parts), then sand the seams.'}</li>
</ol>
</body></html>`;
}

function buildReadme(result: SplitResult, params: SplitParams, base: string, plates: Placement[][], plateFiles: string[]): string {
  const L: string[] = [];
  const size = result.modelSize.map((v) => v.toFixed(0)).join(' x ');
  const c = params.connector;
  const m = magnetSpec(params);
  L.push(`${BRAND} — ${base}`, '='.repeat(40), '');
  L.push(`Model size / Taille du modèle : ${size} mm`);
  L.push(`Printer / Imprimante : ${params.bed.join(' x ')} mm (margin ${params.margin} mm)`);
  L.push(result.mode === 'natural' ? `Natural-joint split / Découpe aux articulations  ->  ${result.parts.length} parts / pièces` : `Grid / Grille : ${result.grid.join(' x ')}  ->  ${result.parts.length} parts / pièces`);
  if (params.tilt && (params.tilt[0] || params.tilt[1]))
    L.push(`Cut planes tilted / Plans de coupe inclinés : ${params.tilt[0]}° around X / autour de X, ${params.tilt[1]}° around Y / autour de Y`);
  if (c.type === 'pins') {
    L.push(`Connectors / Connecteurs : ${result.connectors.length} dowel pins / chevilles`);
    for (const g of result.pins)
      L.push(
        g.shape === 'hex'
          ? `  - ${g.count} x hexagonal pin ${g.diameter} mm across flats, length ${g.length} mm (holes ${(g.diameter + 2 * c.clearance).toFixed(2)} mm across flats)`
          : g.shape === 'd'
            ? `  - ${g.count} x D-shaped pin Ø${g.diameter} mm, length ${g.length} mm (holes Ø${(g.diameter + 2 * c.clearance).toFixed(2)} mm, same flat)`
            : `  - ${g.count} x pin Ø${g.diameter} mm, length ${g.length} mm (holes Ø${(g.diameter + 2 * c.clearance).toFixed(2)} mm)`,
      );
  } else if (c.type === 'pegs') {
    L.push(
      `Connectors / Connecteurs : ${result.connectors.length} integrated pegs / tenons intégrés (${c.shape === 'hex' ? `hexagonal / hexagonaux, ${c.diameter} mm across flats / sur plats` : c.shape === 'd' ? `D-shaped / en D, Ø${c.diameter} mm` : `Ø${c.diameter} mm`})`,
    );
  } else if (c.type === 'dovetail') {
    L.push(`Connectors / Connecteurs : ${result.connectors.length} dovetails / queues d'aronde (clearance / jeu ${c.clearance} mm)`);
    for (const d of result.connectors.slice(0, 12))
      if (d.dovetail)
        L.push(`  - ${connectorEnd(result, d.lo)} -> ${connectorEnd(result, d.hi)} : tongue / languette ${d.dovetail.width}-${d.dovetail.top.toFixed(1)} x ${d.dovetail.height} mm, ${d.dovetail.length} mm long`);
    if (result.connectors.length > 12) L.push(`  - … (${result.connectors.length - 12} more in assembly.json)`);
  } else if (c.type === 'magnets') {
    L.push(`Connectors / Connecteurs : ${result.connectors.length} magnet joints / points aimantés`);
    L.push(`  - ${2 * result.connectors.length} x magnet / aimant ${m.magnet} (pockets / logements ${m.pocket})`);
  }
  if (params.estimate) {
    const e = estimateTotal(
      result.parts.map((p) => ({ volume: p.volume, area: p.printMesh ? meshArea(p.printMesh) : 0, printSize: p.printSize })),
      result.pins.map((g) => ({ volume: Math.PI * (g.diameter / 2) ** 2 * g.length * g.count })),
      params.bed,
      params.estimate,
      params.margin,
    );
    L.push(
      `Estimate / Estimation (${e.material.label}, ${params.estimate.infill} %) : ≈ ${(e.grams / 1000).toFixed(2)} kg · ≈ ${e.cost.toFixed(0)} € · ${plates.length > 1 ? `${plates.length} plates / plateaux` : '1 plate / plateau'}` +
        (e.hours ? ` · ~${Math.round(e.hours)} h` : ''),
    );
  }
  L.push('');
  L.push('PLATES / PLATEAUX (ready to slice / prêts à trancher)');
  plates.forEach((items, i) => L.push(`  ${plateFiles[i]} : ${items.map((o) => o.name).join(', ')}`));
  L.push('');
  L.push('PARTS / PIÈCES');
  L.push('ID      Grid (X-Y-Z)   Print size (mm)        Face on bed   Volume');
  for (const p of result.parts) {
    L.push(
      `${p.id.padEnd(7)} ${partPlace(result, p.cell).padEnd(14)} ${p.printSize.map((v) => v.toFixed(0)).join(' x ').padEnd(22)} ${(p.downFace ?? '-').padEnd(13)} ${(p.volume / 1000).toFixed(1)} cm3${p.fits ? '' : '  !! too big / trop grande'}`,
    );
  }
  L.push('');
  if (result.mode !== 'natural') L.push('LAYOUT / DISPOSITION (seen from above, layer by layer / vue de dessus, couche par couche)');
  for (let z = 0; z < (result.mode === 'natural' ? 0 : result.grid[2]); z++) {
    L.push(`Layer Z${z + 1}:`);
    for (let y = result.grid[1] - 1; y >= 0; y--) {
      const row: string[] = [];
      for (let x = 0; x < result.grid[0]; x++) {
        const ids = result.parts.filter((p) => p.cell[0] === x && p.cell[1] === y && p.cell[2] === z).map((p) => p.id);
        row.push((ids.join('+') || '·').padEnd(9));
      }
      L.push('  ' + row.join(' '));
    }
  }
  const order = assemblyOrder(result);
  if (order.length) {
    L.push('');
    L.push('ASSEMBLY ORDER / ORDRE D’ASSEMBLAGE');
    order.forEach((s, i) => {
      L.push(`${String(i + 1).padStart(2)}. ${stepText(s, 'en')}`);
      L.push(`    ${stepText(s, 'fr')}`);
    });
  }
  L.push('');
  L.push('Open assembly.html for the illustrated guide / Ouvrez assembly.html pour le guide illustré.');
  L.push('');
  L.push('ASSEMBLY (EN)');
  L.push('1. Print the plates in plates/ (or every file in parts/). Each part is already oriented with a flat cut face on the bed.');
  if (c.type === 'pins')
    L.push(c.shape === 'hex' || c.shape === 'd' ? '2. Print the pins in connectors/ (lying on their flat, no supports).' : '2. Print the pins in connectors/ (lying flat, no supports) or use wooden/metal dowels of the same diameter.');
  if (c.type === 'dovetail' && result.connectors.length) {
    L.push('2. Dovetails: the tongue of one part slides into the groove of the other from the open end. Join each dovetail before the');
    L.push('   joints next to it. Tip: print connectors/fit_test_1-2-3.stl first: groove 2 uses your clearance, 1 is 0.05 mm tighter, 3 is 0.05 mm looser.');
  }
  if (c.type === 'pins') L.push('   Tip: print connectors/fit_test_1-2-3.stl first. Block 2 uses your clearance, 1 is 0.05 mm tighter, 3 is 0.05 mm looser.');
  if (c.type === 'magnets') {
    L.push(`2. Get ${2 * result.connectors.length} magnets ${m.magnet}. Print connectors/fit_test_1-2-3.stl first: block 2 uses your clearance, 1 is 0.05 mm tighter, 3 is 0.05 mm looser.`);
    L.push('   Polarity: stack all magnets in one column and mark the top face. On the left/front/bottom side of every cut, glue them with the');
    L.push('   marked face visible; on the right/back/top side, with the marked face hidden. Every pair then attracts.');
  }
  if (params.labels) L.push('   Each part ID is engraved on its cut faces.');
  L.push('3. Dry-fit following the assembly order above (X left->right, Y front->back, Z bottom->top).');
  L.push(
    c.type === 'magnets'
      ? '4. Glue the magnets in with CA glue; parts stay removable.'
      : '4. Glue with CA glue (PLA/PETG), or epoxy for large parts. Sand the seams and fill with putty if needed.',
  );
  L.push('');
  L.push('ASSEMBLAGE (FR)');
  L.push('1. Imprimez les plateaux de plates/ (ou chaque fichier de parts/). Chaque pièce est déjà orientée avec une face de coupe plane sur le plateau.');
  if (c.type === 'pins')
    L.push(c.shape === 'hex' || c.shape === 'd' ? '2. Imprimez les chevilles de connectors/ (posées sur leur méplat, sans supports).' : '2. Imprimez les chevilles de connectors/ (à plat, sans supports) ou utilisez des tourillons bois/métal du même diamètre.');
  if (c.type === 'dovetail' && result.connectors.length) {
    L.push("2. Queues d'aronde : la languette d'une pièce glisse dans la rainure de l'autre depuis le côté ouvert. Assemblez chaque queue d'aronde");
    L.push("   avant les joints voisins. Astuce : imprimez d'abord connectors/fit_test_1-2-3.stl : la rainure 2 utilise votre jeu, la 1 est 0,05 mm plus serrée, la 3 0,05 mm plus large.");
  }
  if (c.type === 'pins') L.push("   Astuce : imprimez d'abord connectors/fit_test_1-2-3.stl. Le bloc 2 utilise votre jeu, le 1 est 0,05 mm plus serré, le 3 0,05 mm plus large.");
  if (c.type === 'magnets') {
    L.push(`2. Prévoyez ${2 * result.connectors.length} aimants ${m.magnet}. Imprimez d'abord connectors/fit_test_1-2-3.stl : le bloc 2 utilise votre jeu, le 1 est 0,05 mm plus serré, le 3 0,05 mm plus large.`);
    L.push('   Polarité : empilez tous les aimants en une colonne et marquez la face du dessus. Côté gauche/avant/bas de chaque coupe, collez-les');
    L.push('   face marquée visible ; côté droit/arrière/haut, face marquée cachée. Chaque paire s’attire alors.');
  }
  if (params.labels) L.push('   Le numéro de chaque pièce est gravé sur ses faces de coupe.');
  L.push("3. Assemblez à blanc dans l'ordre d'assemblage ci-dessus (X gauche->droite, Y avant->arrière, Z bas->haut).");
  L.push(
    c.type === 'magnets'
      ? '4. Collez les aimants à la cyanoacrylate ; les pièces restent démontables.'
      : "4. Collez à la cyanoacrylate (PLA/PETG) ou à l'époxy pour les grandes pièces. Poncez et mastiquez les jointures si besoin.",
  );
  L.push('');
  L.push(`Generated by ${BRAND}.`);
  return L.join('\r\n');
}
