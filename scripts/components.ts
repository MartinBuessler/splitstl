// Lists the connected bodies of a model: node dist-server/scripts/components.mjs model.stl
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { buildManifold } from '../src/shared/engine';
import { parseSTL } from '../src/shared/stl';
import type { Warning } from '../src/shared/types';

const w = await Module();
w.setup();
const warnings: Warning[] = [];
const m = buildManifold(w, parseSTL(readFileSync(process.argv[2])), warnings);
const comps = m.decompose().map((c) => ({ v: c.volume(), t: c.numTri(), bb: c.boundingBox() }));
comps.sort((a, b) => b.v - a.v);
const tiny = comps.filter((c) => c.v < 1);
console.log(`${comps.length} bodies; ${tiny.length} under 1 mm³ (total ${tiny.reduce((s, c) => s + c.v, 0).toFixed(2)} mm³)`);
console.log('largest:', comps.slice(0, 5).map((c) => `${(c.v / 1000).toFixed(1)} cm³ (${c.t} tris)`).join(', '));
console.log('smallest:', comps.slice(-5).map((c) => `${c.v.toExponential(2)} mm³ (${c.t} tris)`).join(', '));
