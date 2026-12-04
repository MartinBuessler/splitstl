// Stress-tests one model through the full export pipeline in several configurations:
//   node dist-server/scripts/test-model.mjs model.stl [widestSizeMm ...]
// Every exported part is re-imported to prove it is a watertight solid.
import Module from 'manifold-3d';
import { readFileSync } from 'node:fs';
import { checkMesh, runSplit } from '../src/shared/engine';
import { transformSoup } from '../src/shared/geometry';
import { buildPackage } from '../src/shared/package';
import { autoGrid, effectiveBed, evenCuts, PRINTERS } from '../src/shared/plan';
import { parseSTL } from '../src/shared/stl';
import type { ConnectorOptions, SplitParams, Vec3 } from '../src/shared/types';

const [file, ...sizes] = process.argv.slice(2);
const wasm = await Module();
wasm.setup();
let t = performance.now();
const soup = parseSTL(readFileSync(file));
const info = checkMesh(wasm, soup);
console.log(`${file}: ${(soup.length / 9).toLocaleString('en-US')} triangles, volume ${(info.volume / 1000).toFixed(0)} cm³, genus ${info.genus}, repaired: ${info.repaired} (${((performance.now() - t) / 1000).toFixed(1)} s)`);

const configs: { printer: string; connector: ConnectorOptions; orient: boolean; labels: boolean }[] = [
  { printer: 'bambu-a1mini', connector: { type: 'pins', diameter: 6, depth: 10, clearance: 0.15 }, orient: true, labels: true },
  { printer: 'bambu-p1s', connector: { type: 'pins', diameter: 8, depth: 12, clearance: 0.15 }, orient: true, labels: true },
  { printer: 'prusa-mk4', connector: { type: 'pegs', diameter: 8, depth: 8, clearance: 0.2 }, orient: true, labels: false },
  { printer: 'k1max', connector: { type: 'none', diameter: 6, depth: 10, clearance: 0.15 }, orient: false, labels: false },
];
const raw = transformSoup(soup, [0, 0, 0], 1).size;
const targets = sizes.length ? sizes.map(Number) : [Math.max(...raw)];

console.log('| Widest size | Printer | Connectors | Grid | Parts | Connectors | Solid | Fit | Volume kept | Split | Package | ZIP |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const widest of targets) {
  const scale = widest / Math.max(...raw);
  const size = raw.map((v) => v * scale) as Vec3;
  for (const c of configs) {
    const bed = PRINTERS.find((p) => p.id === c.printer)!.bed;
    const n = autoGrid(size, effectiveBed(bed, 5, c.connector), c.orient);
    const params: SplitParams = {
      rotation: [0, 0, 0], scale, bed: [...bed] as Vec3, margin: 5, orient: c.orient, labels: c.labels, connector: c.connector,
      cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
    };
    t = performance.now();
    const res = runSplit(wasm, soup, params, { forExport: true });
    const tSplit = performance.now() - t;
    t = performance.now();
    const pkg = buildPackage(res, params, 'model');
    const tPkg = performance.now() - t;
    let solid = 0;
    for (const p of res.parts) {
      try {
        const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: p.printMesh!.positions, triVerts: p.printMesh!.indices }));
        if (m.status() === 'NoError' && m.volume() > 0) solid++;
        m.delete();
      } catch {
        /* not solid */
      }
    }
    const kept = (100 * res.parts.reduce((s, p) => s + p.volume, 0)) / (info.volume * scale ** 3);
    const conn = c.connector.type === 'pins' ? res.pins.reduce((s, p) => s + p.count, 0) : res.connectors.length;
    console.log(
      `| ${(widest / 10).toFixed(0)} cm | ${c.printer} | ${c.connector.type}${c.labels ? ' + labels' : ''} | ${res.grid.join('×')} | ${res.parts.length} | ${conn} | ` +
        `${solid}/${res.parts.length}${solid === res.parts.length ? '' : ' ❌'} | ${res.parts.every((p) => p.fits) ? '✓' : '❌'} | ${kept.toFixed(2)} % | ` +
        `${(tSplit / 1000).toFixed(1)} s | ${(tPkg / 1000).toFixed(1)} s | ${(pkg.zip.length / 1e6).toFixed(1)} MB |`,
    );
    if (res.warnings.length) console.log(`|   | warnings: ${res.warnings.map((w) => `${w.code}${w.params ? ' ' + JSON.stringify(w.params) : ''}`).join('; ')} |`);
  }
}
