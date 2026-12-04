import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { cycMat } from './frames';
import { autoGrid, effectiveBed, fitsBox } from './plan';
import type { Axis, ProgressFn, SplitParams, Vec3 } from './types';

/**
 * "Natural-joint" split: instead of one grid through the whole model, each piece that is still too big for the
 * printer is cut on its own, at the narrowest place that keeps the part count low — a neck, a wrist, the foot of a
 * base. Cuts stay axis-aligned planes, so connectors, labels and orientation work as in the grid split.
 */

export interface CutFace {
  a: Axis;
  /** +1: the face is the part's +axis side (part below the plane), -1: its -axis side. */
  side: 1 | -1;
  plane: number;
}

export interface NaturalPiece {
  m: Manifold;
  /** Cut planes this piece was made from (some may no longer touch it after later cuts). */
  faces: CutFace[];
}

export interface NaturalCut {
  a: Axis;
  at: number;
}

const SAMPLES = 40;
const MAX_PIECES = 64;
const MAX_CANDIDATES = 16;
const MIN_VOLUME = 1; // mm³, like the grid split

interface Box {
  min: Vec3;
  max: Vec3;
  dims: Vec3;
}

function box(m: Manifold): Box {
  const b = m.boundingBox();
  const min = [b.min[0], b.min[1], b.min[2]] as Vec3;
  const max = [b.max[0], b.max[1], b.max[2]] as Vec3;
  return { min, max, dims: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/** Parts a box needs with a plain grid: the yardstick every candidate cut is measured with. */
const gridCount = (dims: Vec3, eff: Vec3, orient: boolean) => autoGrid(dims, eff, orient).reduce((n, v) => n * v, 1);

interface Candidate {
  a: Axis;
  at: number;
  /** Cross-section here divided by the smaller of the largest sections on each side: low at a neck. */
  neck: number;
  /** Cross-section here divided by the piece's largest one along this axis. */
  rel: number;
}

/**
 * Best plane for one piece: fewest parts in the end (estimated with a grid on each resulting body), then the most
 * pronounced neck, then the smallest seam, avoiding cuts that only chip off crumbs.
 */
function bestCut(m: Manifold, b: Box, eff: Vec3, orient: boolean, keep: <T extends { delete(): void }>(x: T) => T): NaturalCut {
  const volume = m.volume();
  const diag = Math.hypot(...b.dims);
  // Score on a lighter copy: plenty for comparing cuts, much faster on dense scans.
  const probe = m.numTri() > 40_000 ? keep(m.simplify(Math.max(0.15, diag * 0.0015))) : m;
  const cands: Candidate[] = [];
  for (const a of [0, 1, 2] as Axis[]) {
    const len = b.dims[a];
    const minLen = Math.max(6, 0.06 * len);
    if (len < 2 * minLen) continue;
    const xs: number[] = [], area: number[] = [];
    const rot = probe.transform(cycMat(a));
    try {
      for (let k = 1; k < SAMPLES; k++) {
        const x = b.min[a] + (len * k) / SAMPLES;
        const cs = rot.slice(x);
        xs.push(x);
        area.push(cs.area());
        cs.delete();
      }
    } finally {
      rot.delete();
    }
    const maxA = Math.max(1e-9, ...area);
    const picks = new Set<number>();
    for (let k = 0; k < xs.length; k++) {
      // A neck is often a plateau (a cylinder): equal areas within 0.5 % count as a minimum too.
      const local = (k === 0 || area[k] <= area[k - 1] * 1.005) && (k === xs.length - 1 || area[k] <= area[k + 1] * 1.005);
      if (local) picks.add(k);
    }
    // Even positions too, so a piece without any neck still gets a sensible cut.
    for (const f of [0.25, 0.5, 0.75]) picks.add(Math.round(f * (xs.length - 1)));
    for (const k of picks) {
      const x = xs[k];
      if (x - b.min[a] < minLen || b.max[a] - x < minLen || area[k] <= 0) continue;
      let left = 0, right = 0;
      for (let i = 0; i <= k; i++) left = Math.max(left, area[i]);
      for (let i = k; i < xs.length; i++) right = Math.max(right, area[i]);
      cands.push({ a, at: x, neck: area[k] / Math.max(1e-9, Math.min(left, right)), rel: area[k] / maxA });
    }
  }
  if (!cands.length) {
    const a = b.dims.indexOf(Math.max(...b.dims)) as Axis;
    return { a, at: (b.min[a] + b.max[a]) / 2 };
  }
  cands.sort((x, y) => x.neck + 0.5 * x.rel - (y.neck + 0.5 * y.rel));
  let best: { c: Candidate; score: number } | null = null;
  for (const c of cands.slice(0, MAX_CANDIDATES)) {
    const normal: Vec3 = [0, 0, 0];
    normal[c.a] = 1;
    const halves = probe.splitByPlane(normal, c.at);
    let parts = 0, crumbs = 0;
    for (const h of halves) {
      for (const comp of h.decompose()) {
        const v = comp.volume();
        if (v >= MIN_VOLUME) {
          parts += gridCount(box(comp).dims, eff, orient);
          if (v < 0.015 * volume) crumbs++;
        }
        comp.delete();
      }
      h.delete();
    }
    const score = parts + 0.9 * c.neck + 0.25 * c.rel + 0.6 * crumbs;
    if ((globalThis as any).DEBUG_NATURAL) console.log(`  cand a=${c.a} at=${c.at.toFixed(1)} parts=${parts} neck=${c.neck.toFixed(3)} rel=${c.rel.toFixed(3)} crumbs=${crumbs} score=${score.toFixed(3)}`);
    if (!best || score < best.score - 1e-9) best = { c, score };
  }
  return { a: best!.c.a, at: best!.c.at };
}

/**
 * Cuts `model` into pieces that each fit the printer. Every Manifold created is passed to `keep` so the caller can
 * free them; the returned pieces are kept too.
 */
export function naturalPieces(
  wasm: ManifoldToplevel, model: Manifold, params: SplitParams, keep: <T extends { delete(): void }>(x: T) => T, progress: ProgressFn,
): { pieces: NaturalPiece[]; cuts: NaturalCut[]; dropped: number } {
  void wasm;
  const eff = effectiveBed(params.bed, params.margin, params.connector);
  const expected = Math.max(1, gridCount(box(model).dims, eff, params.orient));
  const todo: NaturalPiece[] = [{ m: model, faces: [] }];
  const done: NaturalPiece[] = [];
  const cuts: NaturalCut[] = [];
  let dropped = 0;
  while (todo.length) {
    // Largest first, so the main joints (neck, base) are decided before the details.
    todo.sort((x, y) => y.m.volume() - x.m.volume());
    const p = todo.shift()!;
    const b = box(p.m);
    if (fitsBox(b.dims, eff, params.orient)) {
      done.push(p);
      continue;
    }
    if (done.length + todo.length >= MAX_PIECES) throw new Error('too_many_parts');
    const cut = bestCut(p.m, b, eff, params.orient, keep);
    const normal: Vec3 = [0, 0, 0];
    normal[cut.a] = 1;
    const [above, below] = p.m.splitByPlane(normal, cut.at);
    keep(above);
    keep(below);
    for (const [half, side] of [[below, 1], [above, -1]] as const) {
      for (const comp of half.decompose()) {
        keep(comp);
        if (comp.volume() < MIN_VOLUME) {
          dropped++;
          continue;
        }
        todo.push({ m: comp, faces: [...p.faces, { a: cut.a, side, plane: cut.at }] });
      }
    }
    cuts.push(cut);
    progress('cutting', Math.min(0.95, done.length / expected));
  }
  return { pieces: done, cuts, dropped };
}
