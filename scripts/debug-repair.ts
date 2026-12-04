// Prints each browser-side repair stage for an STL: node dist-server/scripts/debug-repair.mjs file.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { dropOpenSheets, fillHoles, fixOrientation, weld } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';

const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(process.argv[2]));
const welded = weld(soup);
console.log('welded', welded.verts.length / 3, 'verts', welded.tris.length / 3, 'tris');
const sheets = dropOpenSheets(welded);
console.log('dropOpenSheets dropped', sheets.dropped, '->', sheets.tris.length / 3, 'tris');
const oriented = fixOrientation(sheets);
console.log('fixOrientation flipped', oriented.flipped);
const filled = fillHoles(oriented);
console.log('fillHoles holes', filled.holes, '->', filled.tris.length / 3, 'tris');
const mesh = new w.Mesh({ numProp: 3, vertProperties: filled.verts, triVerts: filled.tris });
mesh.merge();
try {
  const m = new w.Manifold(mesh);
  console.log('status', m.status(), 'volume', m.volume());
} catch (e: any) {
  console.log('manifold error', e.message || e);
}
