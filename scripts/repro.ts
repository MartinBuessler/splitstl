// Reproduces one gallery configuration: node dist-server/scripts/repro.mjs model.stl scale printer type orient labels
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { checkMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts, PRINTERS } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { ConnectorType, Vec3 } from '../src/shared/types';

const [file, scaleArg, printer, type, orientArg, labelsArg] = process.argv.slice(2);
const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(file));
const scale = Number(scaleArg);
const ref = checkMesh(w, soup).volume * scale ** 3;
const size = transformSoup(soup, [0, 0, 0], scale).size;
const bed = PRINTERS.find((p) => p.id === printer)!.bed;
const connector = { type: type as ConnectorType, diameter: 6, depth: 10, clearance: 0.15 };
const orient = orientArg === '1';
const n = autoGrid(size, effectiveBed(bed, 5, connector), orient);
const cuts = [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])] as [number[], number[], number[]];
for (const forExport of [false, true]) {
  const res = runSplit(w, soup, { rotation: [0, 0, 0], scale, bed: [...bed] as Vec3, margin: 5, orient, labels: labelsArg === '1', connector, cuts }, { forExport });
  const sum = res.parts.reduce((s, p) => s + p.volume, 0);
  console.log(`forExport=${forExport} grid ${res.grid.join('x')} cuts ${JSON.stringify(cuts)} parts ${res.parts.length} ref ${ref.toFixed(0)} engine ${res.volume.toFixed(0)} sum ${sum.toFixed(0)} warnings ${JSON.stringify(res.warnings)}`);
}
