// Exact union volume of a multi-body model by inclusion–exclusion (pairs + triples):
//   node dist-server/scripts/incl-excl.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { transformSoup, weld } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';

const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(process.argv[2]));
for (const [label, pos] of [['raw', soup], ['translated', transformSoup(soup, [0, 0, 0], 1).positions]] as const) {
  const wd = weld(pos);
  const mesh = new w.Mesh({ numProp: 3, vertProperties: wd.verts, triVerts: wd.tris });
  mesh.merge();
  const comps = new w.Manifold(mesh).decompose();
  let single = 0, pairs = 0, triples = 0;
  for (const c of comps) single += c.volume();
  for (let i = 0; i < comps.length; i++)
    for (let j = i + 1; j < comps.length; j++) {
      const ij = comps[i].intersect(comps[j]);
      const v = ij.volume();
      pairs += v;
      if (v > 1) for (let k = j + 1; k < comps.length; k++) triples += ij.intersect(comps[k]).volume();
    }
  const union = w.Manifold.union(comps);
  const baked = new w.Manifold(union.getMesh());
  console.log(`${label}: Σ ${single.toFixed(0)} − pairs ${pairs.toFixed(0)} + triples ${triples.toFixed(0)} = ${(single - pairs + triples).toFixed(0)} | Manifold union ${union.volume().toFixed(0)} | baked ${baked.volume().toFixed(0)}`);
}
