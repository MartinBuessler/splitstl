// Explains why parts could not be labeled: node dist-server/scripts/diag-labels.mjs model.stl widestMm printerId
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { cycMat, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts, PRINTERS } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { SplitParams, Vec3 } from '../src/shared/types';

const [file, widestArg, printer] = process.argv.slice(2);
const w = await Module();
w.setup();
const soup = parseSTL(readFileSync(file));
const raw = transformSoup(soup, [0, 0, 0], 1).size;
const scale = Number(widestArg) / Math.max(...raw);
const size = raw.map((v) => v * scale) as Vec3;
const bed = PRINTERS.find((p) => p.id === printer)!.bed;
const connector = { type: 'pins' as const, diameter: 8, depth: 12, clearance: 0.15 };
const n = autoGrid(size, effectiveBed(bed, 5, connector), true);
const params: SplitParams = { rotation: [0, 0, 0], scale, bed, margin: 5, orient: true, labels: true, connector, cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])] };
const res = runSplit(w, soup, params, { forExport: false });
const bounds = [0, 1, 2].map((a) => [0, ...res.cuts[a], size[a]]);
for (const p of res.parts.filter((x) => x.labeled === false).slice(0, 12)) {
  const m = new w.Manifold(new w.Mesh({ numProp: 3, vertProperties: p.mesh.positions, triVerts: p.mesh.indices }));
  const bb = m.boundingBox();
  const lines: string[] = [];
  for (const a of [0, 1, 2] as const)
    for (const side of [-1, 1] as const) {
      const isCut = side < 0 ? p.cell[a] > 0 : p.cell[a] + 1 < bounds[a].length - 1;
      if (!isCut) continue;
      const plane = side < 0 ? bounds[a][p.cell[a]] : bounds[a][p.cell[a] + 1];
      const touches = side < 0 ? bb.min[a] <= plane + 0.01 : bb.max[a] >= plane - 0.01;
      if (!touches) continue;
      const t = m.transform(cycMat(a));
      const cs = t.slice(plane - side * 0.05);
      // widest strip: largest erosion that still leaves something
      let lo = 0, hi = 50;
      for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        const e = cs.offset(-mid, 'Round', 2, 16);
        if (e.isEmpty()) hi = mid;
        else lo = mid;
        e.delete();
      }
      lines.push(`${side > 0 ? '+' : '-'}${'XYZ'[a]} area ${cs.area().toFixed(0)} mm² islands ${cs.decompose().length} max inscribed Ø ${(2 * lo).toFixed(1)} mm`);
      cs.delete();
      t.delete();
    }
  console.log(`${p.id} cell ${p.cell.join(',')} size ${p.size.map((v) => v.toFixed(0)).join('×')} vol ${(p.volume / 1000).toFixed(1)} cm³ :: ${lines.join(' | ') || 'no cut face touched'}`);
  m.delete();
}
console.log(`${res.parts.filter((x) => x.labeled === false).length} unlabeled of ${res.parts.length}`);
