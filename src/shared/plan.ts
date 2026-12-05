import { DOVETAIL_MAX_HEIGHT } from './joints';
import type { ConnectorOptions, Vec3 } from './types';

export interface PrinterPreset {
  id: string;
  name: string;
  bed: Vec3;
}

export const PRINTERS: PrinterPreset[] = [
  { id: 'bambu-a1mini', name: 'Bambu Lab A1 mini', bed: [180, 180, 180] },
  { id: 'bambu-a1', name: 'Bambu Lab A1', bed: [256, 256, 256] },
  { id: 'bambu-p1s', name: 'Bambu Lab P1S / X1C / P1P', bed: [256, 256, 256] },
  { id: 'bambu-h2d', name: 'Bambu Lab H2D', bed: [325, 320, 325] },
  { id: 'prusa-mini', name: 'Prusa MINI+', bed: [180, 180, 180] },
  { id: 'prusa-mk4', name: 'Prusa MK4 / MK4S / MK3S', bed: [250, 210, 220] },
  { id: 'prusa-core1', name: 'Prusa CORE One', bed: [250, 220, 270] },
  { id: 'prusa-xl', name: 'Prusa XL', bed: [360, 360, 360] },
  { id: 'ender3', name: 'Creality Ender-3 (V2/V3/S1)', bed: [220, 220, 250] },
  { id: 'k1', name: 'Creality K1 / K1C', bed: [220, 220, 250] },
  { id: 'k1max', name: 'Creality K1 Max', bed: [300, 300, 300] },
  { id: 'k2plus', name: 'Creality K2 Plus', bed: [350, 350, 350] },
  { id: 'neptune4', name: 'Elegoo Neptune 4 / 4 Pro', bed: [225, 225, 265] },
  { id: 'centauri', name: 'Elegoo Centauri Carbon', bed: [256, 256, 256] },
  { id: 'kobra3', name: 'Anycubic Kobra 3', bed: [250, 250, 260] },
  { id: 'sv06', name: 'Sovol SV06', bed: [220, 220, 250] },
  { id: 'ad5m', name: 'Flashforge Adventurer 5M', bed: [220, 220, 220] },
  { id: 'voron350', name: 'Voron 2.4 (350)', bed: [350, 350, 340] },
  { id: 'mars5', name: 'Elegoo Mars 5 Ultra (resin)', bed: [153, 77, 165] },
  { id: 'saturn4', name: 'Elegoo Saturn 4 Ultra (resin)', bed: [218, 123, 220] },
  { id: 'photon-m5s', name: 'Anycubic Photon Mono M5s (resin)', bed: [218, 123, 200] },
  { id: 'photon-m7pro', name: 'Anycubic Photon Mono M7 Pro (resin)', bed: [223, 126, 230] },
];

export const UNITS: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

/** Effective printable size per bed axis once the safety margin is removed. */
export function effectiveBed(bed: Vec3, margin: number, connector?: ConnectorOptions): Vec3 {
  // Integrated pegs and dovetail tongues stick out of their part, so leave room for them.
  const extra = connector?.type === 'pegs' ? connector.depth : connector?.type === 'dovetail' ? DOVETAIL_MAX_HEIGHT : 0;
  return bed.map((b) => Math.max(1, b - margin - extra)) as Vec3;
}

export function fitsBox(dims: Vec3, box: Vec3, allowRotation: boolean): boolean {
  if (!allowRotation) return dims[0] <= box[0] + 1e-6 && dims[1] <= box[1] + 1e-6 && dims[2] <= box[2] + 1e-6;
  const d = [...dims].sort((a, b) => a - b);
  const b = [...box].sort((a, b) => a - b);
  return d[0] <= b[0] + 1e-6 && d[1] <= b[1] + 1e-6 && d[2] <= b[2] + 1e-6;
}

/** Smallest grid whose cells fit the printer, optionally letting parts be rotated on the bed. */
export function autoGrid(size: Vec3, eff: Vec3, allowRotation: boolean): Vec3 {
  if (!allowRotation) return size.map((s, i) => Math.max(1, Math.ceil(s / eff[i] - 1e-9))) as Vec3;
  const minEff = Math.min(...eff);
  const maxN = size.map((s) => Math.max(1, Math.ceil(s / minEff - 1e-9)));
  let best: Vec3 = maxN as Vec3;
  let bestKey = [Infinity, Infinity, Infinity];
  for (let nx = 1; nx <= maxN[0]; nx++)
    for (let ny = 1; ny <= maxN[1]; ny++)
      for (let nz = 1; nz <= maxN[2]; nz++) {
        const count = nx * ny * nz;
        if (count > bestKey[0]) continue;
        const cell: Vec3 = [size[0] / nx, size[1] / ny, size[2] / nz];
        if (!fitsBox(cell, eff, true)) continue;
        // Fewest parts, then fewest cut planes, then the chunkiest cells.
        const key = [count, nx + ny + nz, -Math.min(...cell)];
        if (key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
          bestKey = key;
          best = [nx, ny, nz];
        }
      }
  return best;
}

export function evenCuts(size: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < n; i++) out.push(round2((size * i) / n));
  return out;
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Sorts cuts, drops those outside the model or closer than 1 mm to a neighbour. */
export function sanitizeCuts(cuts: number[][], size: Vec3): [number[], number[], number[]] {
  return [0, 1, 2].map((a) => {
    const sorted = [...(cuts[a] || [])].filter((c) => Number.isFinite(c)).sort((x, y) => x - y);
    const out: number[] = [];
    for (const c of sorted) {
      if (c < 1 || c > size[a] - 1) continue;
      if (out.length && c - out[out.length - 1] < 1) continue;
      out.push(c);
    }
    return out;
  }) as [number[], number[], number[]];
}

export function countCells(cuts: number[][]): number {
  return cuts.reduce((n, c) => n * (c.length + 1), 1);
}
