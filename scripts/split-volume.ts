// Checks that plane splits conserve volume: node dist-server/scripts/split-volume.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { buildManifold } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';
import type { Warning } from '../src/shared/types';

const w = await Module();
w.setup();
const { positions, size } = transformSoup(parseSTL(readFileSync(process.argv[2])), [0, 0, 0], 1);
const warnings: Warning[] = [];
const u = buildManifold(w, positions, warnings);
const v = u.volume();
for (const [axis, frac] of [[0, 0.5], [2, 1 / 3], [2, 2 / 3], [1, 0.5]] as const) {
  const n: [number, number, number] = [0, 0, 0];
  n[axis] = 1;
  const [a, b] = u.splitByPlane(n, size[axis] * frac);
  const sum = a.volume() + b.volume();
  const ca = a.decompose(), cb = b.decompose();
  const sumComps = [...ca, ...cb].reduce((s, c) => s + c.volume(), 0);
  console.log(`axis ${'XYZ'[axis]} @${(size[axis] * frac).toFixed(1)}: halves ${a.volume().toFixed(0)} + ${b.volume().toFixed(0)} = ${sum.toFixed(0)} vs ${v.toFixed(0)} (${((100 * (sum - v)) / v).toFixed(4)} %), comps ${ca.length}+${cb.length} sum ${sumComps.toFixed(0)}, status ${a.status()}/${b.status()}`);
}
// Evaluate the union eagerly by round-tripping it through a mesh, then split again.
const mesh = u.getMesh();
const baked = new w.Manifold(mesh);
const [a2, b2] = baked.splitByPlane([1, 0, 0], size[0] / 2);
console.log(`baked union: ${baked.volume().toFixed(0)}; X halves sum ${(a2.volume() + b2.volume()).toFixed(0)}; decompose sums ${[...a2.decompose(), ...b2.decompose()].reduce((s, c) => s + c.volume(), 0).toFixed(0)}`);
