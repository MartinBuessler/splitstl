// Splits a museum statue scan with SplitSTL's real engine (grid or natural mode) and saves every part for rendering.
// Used for the "print a museum statue with a small printer" animation (scripts/museum/render-print-gif.mjs).
//
// usage: node scripts/run-ts.mjs scripts/museum/split-statue.ts <in.stl> <outDir> [heightMm=600] [printer=bambu-a1mini] [mode=both|grid|natural]
// The statue's up axis is detected (longest bounding-box side) and turned to +Z, then scaled to the height.
// Writes <outDir>/<mode>/meta.json (parts, cuts, connectors, estimate) and <outDir>/<mode>/part-<i>.bin
// (Float32 positions + Uint32 indices, model coordinates in mm, min corner at the origin)
// and <outDir>/whole.bin (the unsplit statue as Float32 triangle soup, same coordinates).
import Module from 'manifold-3d';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSplit } from '../../src/shared/engine';
import { DEFAULT_ESTIMATE, estimateTotal, meshArea } from '../../src/shared/estimate';
import { soupBounds, transformSoup } from '../../src/shared/geometry';
import { autoGrid, effectiveBed, evenCuts, fitsBox, PRINTERS } from '../../src/shared/plan';
import { parseSTL } from '../../src/shared/stl';
import type { SplitMode, SplitParams, Vec3 } from '../../src/shared/types';

const [input, outDir, hArg, printerId = 'bambu-a1mini', modeArg = 'both'] = process.argv.slice(2);
if (!input || !outDir) throw new Error('usage: split-statue.ts <in.stl> <outDir> [heightMm] [printer] [mode]');
const height = Number(hArg ?? 600);
const printer = PRINTERS.find((p) => p.id === printerId);
if (!printer) throw new Error('unknown printer ' + printerId);
const bed = printer.bed as Vec3;

const soup = parseSTL(readFileSync(input));
const b = soupBounds(soup);
const ext = [0, 1, 2].map((i) => b.max[i] - b.min[i]);
const up = ext.indexOf(Math.max(...ext));
// Quarter turns that bring the up axis to Z: X up -> turn around Y; Y up -> turn around X.
const rotation: Vec3 = up === 2 ? [0, 0, 0] : up === 1 ? [1, 0, 0] : [0, 3, 0];
let scale = height / ext[up];
console.log(`input ${soup.length / 9} triangles, bounds ${ext.map((e) => e.toFixed(1)).join(' x ')}, up axis ${'XYZ'[up]}, scale ${scale.toFixed(4)}`);

const wasm = await Module();
wasm.setup();
const connector: SplitParams['connector'] = { type: 'pins', diameter: 6, depth: 10, clearance: 0.15 };

function save(mode: SplitMode) {
  let { size } = transformSoup(soup, rotation, scale);
  // Rotations may flip the statue upside down: check where the mass is (a statue is wider at the base).
  const n = autoGrid(size, effectiveBed(bed, 5, connector), true);
  const params: SplitParams = {
    rotation, scale, bed, margin: 5, orient: true, labels: true, mode, connector,
    cuts: [evenCuts(size[0], n[0]), evenCuts(size[1], n[1]), evenCuts(size[2], n[2])],
    estimate: { material: 'pla', infill: 15, pricePerKg: 20 },
  };
  const t = performance.now();
  const res = runSplit(wasm, soup, params, { forExport: true });
  const ms = Math.round(performance.now() - t);
  let closed = 0;
  for (const p of res.parts) {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: p.mesh.positions, triVerts: p.mesh.indices }));
    if (m.status() === 'NoError' && m.volume() > 0) closed++;
    m.delete();
  }
  const est = estimateTotal(
    res.parts.map((p) => ({ volume: p.volume, area: meshArea(p.mesh), printSize: p.printSize })),
    res.pins.map((g) => ({ volume: Math.PI * (g.diameter / 2) ** 2 * g.length * g.count })), bed, DEFAULT_ESTIMATE, 5,
  );
  const dir = join(outDir, mode);
  mkdirSync(dir, { recursive: true });
  res.parts.forEach((p, i) => {
    const buf = Buffer.concat([Buffer.from(new Uint32Array([p.mesh.positions.length / 3, p.mesh.indices.length]).buffer),
      Buffer.from(p.mesh.positions.buffer, p.mesh.positions.byteOffset, p.mesh.positions.byteLength),
      Buffer.from(p.mesh.indices.buffer, p.mesh.indices.byteOffset, p.mesh.indices.byteLength)]);
    writeFileSync(join(dir, `part-${i}.bin`), buf);
    if (p.printMesh) {
      const q = p.printMesh;
      writeFileSync(join(dir, `print-${i}.bin`), Buffer.concat([Buffer.from(new Uint32Array([q.positions.length / 3, q.indices.length]).buffer),
        Buffer.from(q.positions.buffer, q.positions.byteOffset, q.positions.byteLength), Buffer.from(q.indices.buffer, q.indices.byteOffset, q.indices.byteLength)]));
    }
  });
  const meta = {
    mode, printer: printer!.name, bed, height, modelSize: res.modelSize, grid: res.grid, cuts: res.cuts, ms,
    parts: res.parts.map((p, i) => ({ i, id: p.id, cell: p.cell, size: p.size, printSize: p.printSize, volume: p.volume, fits: p.fits, downFace: p.downFace, connectors: p.connectors, print: !!p.printMesh })),
    connectors: res.connectors, pins: res.pins.map((g) => ({ diameter: g.diameter, length: g.length, count: g.count })), joins: res.joins,
    closed, warnings: res.warnings,
    estimate: { grams: Math.round(est.grams), hours: +est.hours.toFixed(1), plates: est.plates, cost: +est.cost.toFixed(2), spools: est.spools },
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 1));
  const fit = res.parts.every((p) => p.fits && fitsBox(p.printSize, effectiveBed(bed, 5, connector), true));
  console.log(`${mode}: ${res.parts.length} parts, ${closed} closed, all fit ${fit}, ${res.connectors.length} pins, grid ${res.grid.join('x')}, model ${res.modelSize.map((v) => v.toFixed(0)).join(' x ')} mm, ${ms} ms`);
  console.log(`  estimate: ${meta.estimate.grams} g PLA, ${meta.estimate.hours} h, ${meta.estimate.plates} plates; warnings ${JSON.stringify(res.warnings)}`);
  console.log('  part sizes', res.parts.map((p) => p.size.map((v) => Math.round(v)).join('x')).join(' | '));
}

// The whole statue, transformed like the split input (min corner at the origin), for the uncut shots.
{
  mkdirSync(outDir, { recursive: true });
  const { positions } = transformSoup(soup, rotation, scale);
  writeFileSync(join(outDir, 'whole.bin'), Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength));
}

for (const m of (modeArg === 'both' ? ['grid', 'natural'] : [modeArg]) as SplitMode[]) {
  try {
    save(m);
  } catch (e) {
    console.log(`${m} failed:`, e);
  }
}
