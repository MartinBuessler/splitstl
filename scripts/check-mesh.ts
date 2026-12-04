// Checks whether STL files become valid solids: node dist-server/scripts/check-mesh.mjs a.stl b.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { checkMesh } from '../src/shared/engine';
import { parseSTL } from '../src/shared/stl';

const w = await Module();
w.setup();
for (const f of process.argv.slice(2)) {
  const name = f.split(/[\/]/).pop();
  try {
    console.log(name, JSON.stringify(checkMesh(w, parseSTL(readFileSync(f)))));
  } catch (e: any) {
    console.log(name, 'ERROR', e.code || e.message);
  }
}
