// Compares the engine's solid with the raw sum of bodies: node dist-server/scripts/union-check.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { buildManifold, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';
import type { Warning } from '../src/shared/types';

const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(process.argv[2]));
const warnings: Warning[] = [];
const m = buildManifold(w, transformSoup(soup, [0, 0, 0], 1).positions, warnings);
const comps = m.decompose();
console.log('engine solid volume', m.volume().toFixed(0), 'bodies after union', comps.length, 'warnings', JSON.stringify(warnings));
const { size } = transformSoup(soup, [0, 0, 0], 1);
const res = runSplit(w, soup, { rotation: [0, 0, 0], scale: 1, bed: [300, 300, 300], margin: 5, orient: false, labels: false,
  connector: { type: 'none', diameter: 6, depth: 10, clearance: 0.15 }, cuts: [[size[0] / 2], [], [size[2] / 3, (2 * size[2]) / 3]] }, { forExport: false });
console.log('split: parts', res.parts.length, 'sum of part volumes', res.parts.reduce((s, p) => s + p.volume, 0).toFixed(0), 'engine volume', res.volume.toFixed(0));
