import type { MeshData, Vec3 } from './types';

export interface Material {
  id: string;
  label: string;
  /** g/cm³ */
  density: number;
  /** Recommended radial clearance for pins/pegs, mm. */
  clearance: number;
  resin?: boolean;
}

export const MATERIALS: Material[] = [
  { id: 'pla', label: 'PLA', density: 1.24, clearance: 0.15 },
  { id: 'petg', label: 'PETG', density: 1.27, clearance: 0.2 },
  { id: 'abs', label: 'ABS / ASA', density: 1.05, clearance: 0.2 },
  { id: 'tpu', label: 'TPU', density: 1.21, clearance: 0.3 },
  { id: 'resin', label: 'Résine / Resin', density: 1.12, clearance: 0.08, resin: true },
];

export interface EstimateSettings {
  material: string;
  /** 0–100 % */
  infill: number;
  /** €/kg (or €/L for resin, same number) */
  pricePerKg: number;
}

export const DEFAULT_ESTIMATE: EstimateSettings = { material: 'pla', infill: 15, pricePerKg: 20 };

const WALL = 1.2; // mm of perimeters / top-bottom skin on FDM prints
const FLOW = 9; // mm³/s, average effective extrusion including travel and slow-downs

export function meshArea(m: MeshData): number {
  const p = m.positions, idx = m.indices;
  let a = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const i = idx[t] * 3, j = idx[t + 1] * 3, k = idx[t + 2] * 3;
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2];
    const vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
    a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return a;
}

/** Printed material for one part: solid skin plus partially filled interior (resin prints are solid). */
export function estimatePart(volume: number, area: number, s: EstimateSettings) {
  const mat = MATERIALS.find((m) => m.id === s.material) ?? MATERIALS[0];
  let printed = volume;
  if (!mat.resin) {
    const shell = Math.min(volume, area * WALL);
    printed = shell + (volume - shell) * Math.max(0, Math.min(1, s.infill / 100));
  }
  const grams = (printed / 1000) * mat.density;
  return { grams, minutes: mat.resin ? 0 : printed / FLOW / 60 };
}

export interface Estimate {
  grams: number;
  cost: number;
  spools: number;
  hours: number;
  plates: number;
  material: Material;
}

export function estimateTotal(
  parts: { volume: number; area: number; printSize: Vec3 }[], pins: { volume: number }[], bed: Vec3, s: EstimateSettings, margin = 5,
): Estimate {
  const mat = MATERIALS.find((m) => m.id === s.material) ?? MATERIALS[0];
  let grams = 0, minutes = 0;
  for (const p of parts) {
    const e = estimatePart(p.volume, p.area, s);
    grams += e.grams;
    minutes += e.minutes;
  }
  for (const pin of pins) grams += (pin.volume / 1000) * mat.density;
  return {
    grams,
    cost: (grams / 1000) * s.pricePerKg,
    spools: Math.max(1, Math.ceil(grams / 1000)),
    hours: minutes / 60,
    plates: packPlates(parts.map((p) => [p.printSize[0], p.printSize[1]] as [number, number]), [bed[0], bed[1]], margin),
    material: mat,
  };
}

/** Where one footprint goes: plate index and lower-left corner on that plate, turned 90° when `rot`. */
export interface PlateSlot {
  plate: number;
  x: number;
  y: number;
  rot: boolean;
}

/**
 * Packs footprints onto as few build plates as possible (shelves, tallest first, first fit over all
 * plates). The usable area is the bed minus the margin; each plate's content is centred on the bed.
 * A footprint larger than the usable area gets a plate of its own.
 */
export function layoutPlates(footprints: [number, number][], bed: [number, number], margin = 5, gap = 6): { plates: number; slots: PlateSlot[] } {
  const W = Math.max(1, bed[0] - margin), H = Math.max(1, bed[1] - margin);
  const items = footprints
    .map(([w, h], i) => {
      // Long side along X keeps shelves low; turn only when that fits better.
      const fitsAsIs = w <= W && h <= H, fitsTurned = h <= W && w <= H;
      const rot = fitsTurned && (!fitsAsIs || h > w);
      return { i, w: rot ? h : w, h: rot ? w : h, rot };
    })
    .sort((a, b) => b.h - a.h || b.w - a.w);
  const slots: PlateSlot[] = new Array(footprints.length);
  const used: number[] = []; // height used on each plate, -1 for a plate holding one oversized item
  const shelves: { plate: number; y: number; h: number; x: number }[] = [];
  for (const it of items) {
    if (it.w > W + 1e-6 || it.h > H + 1e-6) {
      slots[it.i] = { plate: used.length, x: (bed[0] - it.w) / 2, y: (bed[1] - it.h) / 2, rot: it.rot };
      used.push(-1);
      continue;
    }
    let shelf = shelves.find((sh) => sh.x + it.w <= W + 1e-6 && it.h <= sh.h + 1e-6);
    if (!shelf) {
      let plate = used.findIndex((u) => u >= 0 && u + it.h <= H + 1e-6);
      if (plate < 0) {
        plate = used.length;
        used.push(0);
      }
      shelf = { plate, y: used[plate], h: it.h, x: 0 };
      used[plate] += it.h + gap;
      shelves.push(shelf);
    }
    slots[it.i] = { plate: shelf.plate, x: shelf.x, y: shelf.y, rot: it.rot };
    shelf.x += it.w + gap;
  }
  // Centre each plate's content on the bed.
  used.forEach((u, plate) => {
    if (u < 0) return;
    let maxX = 0, maxY = 0;
    for (const it of items) {
      const sl = slots[it.i];
      if (sl.plate !== plate) continue;
      maxX = Math.max(maxX, sl.x + it.w);
      maxY = Math.max(maxY, sl.y + it.h);
    }
    const dx = (bed[0] - maxX) / 2, dy = (bed[1] - maxY) / 2;
    for (const it of items) {
      const sl = slots[it.i];
      if (sl.plate !== plate) continue;
      sl.x += dx;
      sl.y += dy;
    }
  });
  return { plates: used.length, slots };
}

/** How many build plates the footprints need (see layoutPlates). */
export function packPlates(footprints: [number, number][], bed: [number, number], margin = 5): number {
  return footprints.length ? layoutPlates(footprints, bed, margin).plates : 0;
}
