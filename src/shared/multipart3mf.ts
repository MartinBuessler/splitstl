// 3MF holding ONE object made of several parts, one per filament (a colour lithophane: White, Cyan, Magenta…).
//   - 3MF core: each part is a mesh object with its name and a base material (name + display colour); a parent object
//     lists them as components. Bambu Studio (and OrcaSlicer, its fork) and PrusaSlicer 3 load such an object as one
//     object with one part per component (read in their importers' source, bbs_3mf.cpp and Biz/Format/3mf.cpp,
//     Dec 2026). No per-triangle colours: Bambu Studio would turn them into painting and drop the part filaments.
//   - Metadata/model_settings.config (Bambu Studio, OrcaSlicer): part names and filament slots ("extruder"); Bambu
//     Studio adds the missing filaments to the project.
//   - Metadata/Slic3r_PE_model.config (PrusaSlicer 2.9, which loads each component as its own object): the names and
//     extruders of those objects; PrusaSlicer then offers to load them as one multi-part object.
// Vertices are written in one common frame (no per-part offset), so touching parts keep identical shared surfaces.
import { strToU8, zipSync } from 'fflate';
import type { MeshData } from './types';

export interface Part3MF {
  name: string;
  /** #RRGGBB */
  color: string;
  /** Filament slot, 1-based. */
  slot: number;
  mesh: MeshData;
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
const n4 = (v: number) => String(Math.round(v * 10000) / 10000);

export function multipart3MF(parts: Part3MF[], objectName: string, title: string, application = 'SplitSTL'): Uint8Array {
  // Common frame: the whole object on the bed (z = 0), in the positive quadrant.
  const lo = [Infinity, Infinity, Infinity];
  for (const p of parts) for (let i = 0; i < p.mesh.positions.length; i += 3) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k], p.mesh.positions[i + k]);
  // One base material per filament slot.
  const slots = [...new Set(parts.map((p) => p.slot))].sort((a, b) => a - b);
  const first = (slot: number) => parts.find((p) => p.slot === slot)!;
  const chunks: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    `<metadata name="Title">${esc(title)}</metadata>\n<metadata name="Application">${esc(application)}</metadata>\n<resources>\n`,
    '<basematerials id="1">\n',
    ...slots.map((s) => `<base name="${esc(first(s).name)}" displaycolor="${first(s).color.toUpperCase()}FF"/>\n`),
    '</basematerials>\n',
  ];
  const ids = parts.map((_, i) => i + 2);
  const parent = parts.length + 2;
  parts.forEach((p, i) => {
    const pos = p.mesh.positions, idx = p.mesh.indices;
    const v: string[] = [];
    for (let k = 0; k < pos.length; k += 3) v.push(`<vertex x="${n4(pos[k] - lo[0])}" y="${n4(pos[k + 1] - lo[1])}" z="${n4(pos[k + 2] - lo[2])}"/>`);
    const t: string[] = [];
    for (let k = 0; k < idx.length; k += 3) t.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
    chunks.push(
      `<object id="${ids[i]}" type="model" name="${esc(p.name)}" pid="1" pindex="${slots.indexOf(p.slot)}"><mesh><vertices>\n`,
      v.join('\n'),
      '\n</vertices><triangles>\n',
      t.join('\n'),
      '\n</triangles></mesh></object>\n',
    );
  });
  chunks.push(
    `<object id="${parent}" type="model" name="${esc(objectName)}"><components>\n`,
    ids.map((id) => `<component objectid="${id}"/>`).join('\n'),
    '\n</components></object>\n</resources>\n<build>\n',
    `<item objectid="${parent}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n</build>\n</model>\n`,
  );
  const bambu =
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    `  <object id="${parent}">\n    <metadata key="name" value="${esc(objectName)}"/>\n    <metadata key="extruder" value="${parts[0].slot}"/>\n` +
    parts
      .map((p, i) => `    <part id="${ids[i]}" subtype="normal_part">\n      <metadata key="name" value="${esc(p.name)}"/>\n      <metadata key="extruder" value="${p.slot}"/>\n    </part>\n`)
      .join('') +
    '  </object>\n</config>\n';
  const prusa =
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    parts
      .map(
        (p, i) =>
          ` <object id="${ids[i]}" instances_count="1">\n  <metadata type="object" key="name" value="${esc(p.name)}"/>\n` +
          `  <volume firstid="0" lastid="${p.mesh.indices.length / 3 - 1}">\n   <metadata type="volume" key="name" value="${esc(p.name)}"/>\n` +
          `   <metadata type="volume" key="volume_type" value="ModelPart"/>\n   <metadata type="volume" key="extruder" value="${p.slot}"/>\n  </volume>\n </object>\n`,
      )
      .join('') +
    '</config>\n';
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '<Default Extension="config" ContentType="text/xml"/></Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': [strToU8(chunks.join('')), { level: 6 }],
    'Metadata/model_settings.config': strToU8(bambu),
    'Metadata/Slic3r_PE_model.config': strToU8(prusa),
  });
}
