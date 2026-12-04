// Locates volume lost by a union of touching bodies: node dist-server/scripts/union-diff.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { transformSoup, weld } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';

const w = await Module();
w.setup();
const wd = weld(transformSoup(parseSTL(readFileSync(process.argv[2])), [0, 0, 0], 1).positions);
const mesh = new w.Mesh({ numProp: 3, vertProperties: wd.verts, triVerts: wd.tris });
mesh.merge();
const comps = new w.Manifold(mesh).decompose();
const union = new w.Manifold(w.Manifold.union(comps).getMesh());
for (const [i, c] of comps.entries()) {
  const lost = c.subtract(union);
  const v = lost.volume();
  if (v > 1) {
    const b = lost.boundingBox();
    const cb = c.boundingBox();
    console.log(`body ${i} (${c.volume().toFixed(0)} mm³, ${c.numTri()} tris, bbox ${cb.min.map((x) => x.toFixed(0))}→${cb.max.map((x) => x.toFixed(0))}): ${v.toFixed(0)} mm³ missing from the union, in ${lost.decompose().length} piece(s) within ${b.min.map((x) => x.toFixed(1))}→${b.max.map((x) => x.toFixed(1))}`);
  }
}
