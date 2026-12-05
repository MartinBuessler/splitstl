// Gridfinity tool insert: pockets shaped like the visitor's tools, cut into a solid Gridfinity bin, with optional
// finger notches. The outlines come from src/shared/cutout.ts (a photo on a sheet of paper, a silhouette or an SVG).
// Same code in the browser and in Node (tests).
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { ringAxes } from './cutout';
import { finish, GF, makeBin, pocketInset, solidTop, type GridfinityMesh } from './gridfinity';

export type Pt = [number, number];

export interface InsertOutline {
  /** Closed outline in mm, y up (any orientation). */
  ring: Pt[];
  /** Finger notch across the middle of this pocket. */
  notch?: boolean;
}

export interface InsertParams {
  outlines: InsertOutline[];
  /** Gap added around every outline, mm (0..5, default 1). */
  clearance?: number;
  /** Pocket depth, mm (2..80, default 15). The bin grows in 7 mm units to hold it. */
  depth?: number;
  /** Finger notch width, mm (8..40, default 20). */
  notch?: number;
  /** Bin size in 42 mm units, or null to size it to the outlines. */
  size?: [number, number] | null;
  /** Smallest height in 7 mm units (raised to hold the pockets). */
  units?: number;
  lip?: boolean;
  magnets?: boolean;
  half?: boolean;
}

export interface InsertResult extends GridfinityMesh {
  gx: number;
  gy: number;
  units: number;
  /** Pocket depth actually cut (less than asked only when even 12 units cannot hold it). */
  depth: number;
  /** The outlines were turned a quarter turn to fit a smaller bin. */
  turned: boolean;
  /** Every pocket fits inside the bin (false: clipped to the bin's usable area). */
  fits: boolean;
  pockets: number;
  /** Top of the insert block (pockets start here). */
  top: number;
}

/** Floor left under the deepest pocket, above the feet. */
const MIN_FLOOR = 1.2;

class Scope {
  private items: { delete(): void }[] = [];
  keep<T extends { delete(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }
  free() {
    for (const i of this.items) {
      try {
        i.delete();
      } catch {
        /* already freed */
      }
    }
    this.items = [];
  }
}

const clamp = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

/** Grid cells needed for a footprint of `mm` (outer size n * 42 - 0.5 >= mm), in steps of 1 or 0.5. */
function cellsFor(mm: number, half: boolean): number {
  const step = half ? 0.5 : 1;
  return Math.max(step, Math.ceil(((mm + GF.gap) / GF.pitch - 1e-9) / step) * step);
}

/** Height units needed for a pocket depth (pocket floor at least MIN_FLOOR above the feet block). */
export function unitsFor(depth: number, lip: boolean): number {
  return Math.ceil((depth + GF.footBlock + MIN_FLOOR + (lip ? 1.2 : 0)) / GF.unit - 1e-9);
}

/** Where the pockets go: grid size, height, turn and placement, without building anything (for the page's summary). */
export function planInsert(wasm: ManifoldToplevel, p: InsertParams) {
  const s = new Scope();
  try {
    const r = place(wasm, s, p);
    return { gx: r.gx, gy: r.gy, units: r.units, depth: r.depth, turned: r.turned, fits: r.fits, pockets: r.count, size: r.size };
  } finally {
    s.free();
  }
}

function place(wasm: ManifoldToplevel, s: Scope, p: InsertParams) {
  const { CrossSection } = wasm;
  const half = !!p.half, lip = p.lip ?? true;
  const clearance = clamp(p.clearance, 0, 5, 1);
  let depth = clamp(p.depth, 2, 80, 15);
  const list = (p.outlines ?? []).filter((o) => Array.isArray(o?.ring) && o.ring.length >= 3 && o.ring.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]) && Math.abs(q[0]) < 1e4 && Math.abs(q[1]) < 1e4));
  if (!list.length) throw new RangeError('gridfinity_no_outline');
  // Each outline grown by the clearance (round joins), lightly simplified.
  let shapes = list.map((o) => {
    const cs = s.keep(new CrossSection([o.ring], 'EvenOdd'));
    return { cs: clearance > 0 ? s.keep(s.keep(cs.offset(clearance, 'Round', 2, 48)).simplify(0.02)) : cs, notch: !!o.notch };
  });
  shapes = shapes.filter((x) => !x.cs.isEmpty());
  if (!shapes.length) throw new RangeError('gridfinity_no_outline');
  const all = s.keep(CrossSection.union(shapes.map((x) => x.cs)));
  const b = all.bounds();
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1];
  const inset = pocketInset(lip);
  const maxG = GF.limits.binGrid[1];
  // Auto size: the smaller of the two orientations; fixed size: as given (turned when that fits and the other does not).
  const need = (a: number, c: number): Pt => [cellsFor(a + 2 * inset, half), cellsFor(c + 2 * inset, half)];
  let turned = false;
  let g: Pt;
  if (p.size) {
    const step = half ? 0.5 : 1;
    const fix = (v: number) => Math.min(maxG, Math.max(step, Math.round(v / step) * step));
    g = [fix(p.size[0]), fix(p.size[1])];
    const room = (gg: Pt): Pt => [gg[0] * GF.pitch - GF.gap - 2 * inset, gg[1] * GF.pitch - GF.gap - 2 * inset];
    const [rw, rh] = room(g);
    if (!(w <= rw + 1e-6 && h <= rh + 1e-6) && h <= rw + 1e-6 && w <= rh + 1e-6) turned = true;
  } else {
    const a = need(w, h), c = need(h, w);
    turned = c[0] * c[1] < a[0] * a[1] - 1e-9;
    g = turned ? c : a;
  }
  const fits = !p.size ? g[0] <= maxG && g[1] <= maxG : true;
  g = [Math.min(maxG, g[0]), Math.min(maxG, g[1])];
  const W = g[0] * GF.pitch - GF.gap, D = g[1] * GF.pitch - GF.gap;
  // Height: enough units for the depth (at most 12, then the pockets get shallower).
  const units = Math.min(GF.limits.units[1], Math.max(GF.limits.units[0], Math.round(clamp(p.units, 2, 12, 2)), unitsFor(depth, lip)));
  const top = solidTop(units, lip);
  depth = Math.min(depth, top - GF.footBlock - MIN_FLOOR);
  // Centre the outlines in the bin (turned a quarter turn when that gives a smaller bin).
  const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
  const move = (cs: CrossSection) => {
    const c = s.keep(cs.translate([-cx, -cy]));
    return turned ? s.keep(c.rotate(90)) : c;
  };
  const placed = shapes.map((x) => ({ cs: move(x.cs), notch: x.notch }));
  const usable = s.keep(CrossSection.square([W - 2 * inset, D - 2 * inset], true));
  const union = s.keep(CrossSection.union(placed.map((x) => x.cs)));
  const inside = Math.abs(s.keep(union.subtract(usable)).area()) < 1e-3;
  return { gx: g[0], gy: g[1], W, D, units, top, depth, turned, fits: fits && inside, placed, union, usable, count: placed.length, size: [w, h] as Pt, lip, half };
}

/** Builds the insert bin as a Manifold (caller owns it): a solid bin with the pockets and notches cut from its top. */
export function makeInsert(wasm: ManifoldToplevel, p: InsertParams): { solid: Manifold; info: Omit<InsertResult, keyof GridfinityMesh> } {
  const { Manifold } = wasm;
  const s = new Scope();
  try {
    const q = place(wasm, s, p);
    const notchW = clamp(p.notch, 8, 40, 20);
    const bin = makeBin(wasm, { gx: q.gx, gy: q.gy, half: q.half, units: q.units, solid: true, lip: q.lip, magnets: !!p.magnets, screws: false, dividersX: 0, dividersY: 0, scoop: false, labelTab: false });
    s.keep(bin.solid);
    const floorZ = q.top - q.depth;
    // Pockets: the clipped outlines, from the pocket floor up through the top.
    const pockets = s.keep(q.union.intersect(q.usable));
    const cutters: Manifold[] = [s.keep(s.keep(pockets.extrude(q.depth + 1)).translate([0, 0, floorZ]))];
    // Finger notches: a U-shaped trough (round bottom at the pocket floor) across the middle of the pocket.
    const r = notchW / 2;
    const room = s.keep(s.keep(q.usable.extrude(q.depth + r + 2)).translate([0, 0, floorZ - 0.01]));
    for (const x of q.placed) {
      if (!x.notch) continue;
      const ring = x.cs.toPolygons().reduce((a, c) => (c.length > a.length ? c : a), [] as Pt[]);
      if (ring.length < 3) continue;
      const ax = ringAxes(ring as Pt[]);
      const ext = Math.min(r, 12);
      const len = ax.across[1] - ax.across[0] + 2 * ext;
      const mid = (ax.across[0] + ax.across[1]) / 2;
      const zc = floorZ + r;
      // Built along X (the trough's length), centred, then turned to run across the outline's long axis.
      const cyl = s.keep(s.keep(s.keep(Manifold.cylinder(len, r, r, 48, true)).rotate([0, 90, 0])).translate([0, 0, zc]));
      const boxH = q.top + 1 - zc;
      const u = boxH > 0.05 ? s.keep(Manifold.union(cyl, s.keep(s.keep(Manifold.cube([len, 2 * r, boxH], false)).translate([-len / 2, -r, zc])))) : cyl;
      const deg = (ax.ang * 180) / Math.PI + 90;
      const c = Math.cos(ax.ang), sn = Math.sin(ax.ang);
      // Centre of the trough: the centroid, moved to the middle of the across extent.
      const ox = ax.cx - sn * mid, oy = ax.cy + c * mid;
      cutters.push(s.keep(s.keep(s.keep(u.rotate([0, 0, deg])).translate([ox, oy, 0])).intersect(room)));
    }
    const solid = bin.solid.subtract(s.keep(Manifold.union(cutters)));
    return {
      solid,
      info: { gx: q.gx, gy: q.gy, units: q.units, depth: q.depth, turned: q.turned, fits: q.fits, pockets: q.count, top: q.top },
    };
  } finally {
    s.free();
  }
}

/** Builds the insert bin mesh. Throws RangeError('gridfinity_no_outline') without outlines. */
export function buildInsert(wasm: ManifoldToplevel, p: InsertParams): InsertResult {
  const { solid, info } = makeInsert(wasm, p);
  try {
    return { ...finish(solid), ...info };
  } finally {
    solid.delete();
  }
}
