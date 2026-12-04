// Prints every body of a model with its signed volume: node dist-server/scripts/bodies.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { weld } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';

const w = await Module();
w.setup();
const welded = weld(parseSTL(readFileSync(process.argv[2])));
const mesh = new w.Mesh({ numProp: 3, vertProperties: welded.verts, triVerts: welded.tris });
mesh.merge();
const m = new w.Manifold(mesh);
console.log('status', m.status(), 'total volume', m.volume().toFixed(0));
for (const c of m.decompose()) {
  const b = c.boundingBox();
  console.log(`  volume ${c.volume().toFixed(0).padStart(12)}  tris ${String(c.numTri()).padStart(6)}  bbox ${b.min.map((v) => v.toFixed(0)).join(',')} → ${b.max.map((v) => v.toFixed(0)).join(',')}`);
}
