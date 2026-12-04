// Engine solid volume at several scales (should scale with s³): node dist-server/scripts/scale-check.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { buildManifold, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';
import type { Warning } from '../src/shared/types';

const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(process.argv[2]));
for (const s of [1, 0.5, 0.25, 2]) {
  const warnings: Warning[] = [];
  const { positions, size } = transformSoup(soup, [0, 0, 0], s);
  const m = buildManifold(w, positions, warnings);
  const res = runSplit(w, soup, { rotation: [0, 0, 0], scale: s, bed: [300, 300, 300], margin: 5, orient: false, labels: false,
    connector: { type: 'none', diameter: 6, depth: 10, clearance: 0.15 }, cuts: [[size[0] / 2], [], [size[2] / 2]] }, { forExport: false });
  const sum = res.parts.reduce((t, p) => t + p.volume, 0);
  console.log(`scale ${s}: solid ${(m.volume() / s ** 3).toFixed(0)} (normalised), bodies ${m.decompose().length}, parts sum ${(sum / s ** 3).toFixed(0)}, engine ${(res.volume / s ** 3).toFixed(0)}`);
  m.delete();
}
