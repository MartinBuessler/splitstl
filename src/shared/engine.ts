import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { AXIS_ROTATIONS, dropOpenSheets, fillHoles, fixOrientation, type Mat3, rotatePositions, transformSoup, weld } from './geometry';
import { cycMat, invCycMat } from './frames';
import { type CutFace, type NaturalCut, naturalPieces } from './natural';
import { type DovetailPlan, dovetailKeepOut, dovetailMargin, dovetailZone, dovetailProfile, dovetailSolids, DOVETAIL_TAN, isShaped, planDovetails, shapedPin, shapedPrism, shapeRadius } from './joints';
import { sanitizeCuts } from './plan';

export { cycMat };
import type {
  Axis, Connector, ConnectorOptions, ConnectorShape, Join, MeshData, PartResult, PinGroup, ProgressFn, SplitParams, SplitResult, Vec3, Warning,
} from './types';

type Pt = [number, number];

export class EngineError extends Error {
  constructor(public code: string, public params: Record<string, string | number> = {}) {
    super(code);
  }
}

export interface EngineOptions {
  forExport: boolean;
  onProgress?: ProgressFn;
}

const AXIS_NAMES = ['X', 'Y', 'Z'];
const SEGMENTS = 32;
const MAX_CONNECTORS_PER_FACE = 12;
const PIN_END_GAP = 0.5;
/** Magnet pockets are this much deeper than the magnet, so a drop of glue never keeps the seam open. */
const MAGNET_EXTRA = 0.2;
const CHAMFER = 0.4;
const LABEL_DEPTH = 0.6;
const MIN_PART_VOLUME = 1; // mm^3

/** Tracks WASM objects so they can all be freed at once. */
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

/** Builds a Manifold from transformed triangle soup, repairing simple defects if needed. */
export function buildManifold(wasm: ManifoldToplevel, positions: Float32Array, warnings: Warning[]): Manifold {
  const welded = weld(positions);
  if (welded.tris.length < 12) throw new EngineError('empty_mesh');
  const done = (r: { m: Manifold; removed: number }) => {
    if (r.removed) warnings.push({ code: 'removed_debris', params: { count: r.removed } });
    return r.m;
  };
  try {
    return done(makeManifold(wasm, welded.verts, welded.tris));
  } catch {
    /* try a repair below */
  }
  const oriented = fixOrientation(dropOpenSheets(welded));
  const filled = fillHoles(oriented);
  let r: { m: Manifold; removed: number };
  try {
    r = makeManifold(wasm, filled.verts, filled.tris);
  } catch {
    throw new EngineError('not_manifold');
  }
  warnings.push({ code: 'auto_repaired', params: { holes: filled.holes, flipped: oriented.flipped } });
  return done(r);
}

function makeManifold(wasm: ManifoldToplevel, verts: Float32Array, tris: Uint32Array): { m: Manifold; removed: number } {
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: tris });
  mesh.merge();
  const m = new wasm.Manifold(mesh);
  if (m.status() !== 'NoError') {
    m.delete();
    throw new EngineError('not_manifold');
  }
  const total = m.volume();
  if (total < 0) {
    m.delete();
    const flipped = tris.slice();
    for (let t = 0; t < flipped.length; t += 3) {
      const tmp = flipped[t + 1];
      flipped[t + 1] = flipped[t + 2];
      flipped[t + 2] = tmp;
    }
    return makeManifold(wasm, verts, flipped);
  }
  const comps = m.decompose();
  if (comps.length <= 1) {
    for (const c of comps) c.delete();
    return { m, removed: 0 };
  }
  // Drop parasitic specks (tiny, inside-out or flat bodies), never anything sizeable.
  const limit = Math.min(MIN_PART_VOLUME, total * 1e-5);
  const keep = comps.filter((c) => Math.abs(c.volume()) >= limit);
  const removed = comps.length - keep.length;
  let out = m;
  // Overlapping closed shells are valid one by one but intersect each other: union them.
  if (keep.length && keep.every((c) => c.volume() > 0)) out = wasm.Manifold.union(keep);
  else if (keep.length && removed) out = wasm.Manifold.compose(keep);
  for (const c of comps) c.delete();
  if (out === m) return { m, removed: 0 };
  m.delete();
  // Bake the union into a plain mesh: cutting a lazy union exactly where two bodies touch
  // can count the contact twice (seen on furniture made of boards that meet at a cut plane).
  const baked = new wasm.Manifold(out.getMesh());
  out.delete();
  return { m: baked, removed };
}

/** Validates that a mesh becomes a solid; returns basic stats. */
export function checkMesh(wasm: ManifoldToplevel, soup: Float32Array) {
  const warnings: Warning[] = [];
  const m = buildManifold(wasm, soup, warnings);
  try {
    return {
      volume: m.volume(),
      triangles: m.numTri(),
      genus: m.genus(),
      repaired: warnings.some((w) => w.code === 'auto_repaired'),
      removedBodies: Number(warnings.find((w) => w.code === 'removed_debris')?.params?.count ?? 0),
    };
  } finally {
    m.delete();
  }
}

export function extractMesh(m: Manifold): MeshData {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const nv = vp.length / np;
  const positions = new Float32Array(nv * 3);
  if (np === 3) positions.set(vp);
  else
    for (let i = 0; i < nv; i++) {
      positions[i * 3] = vp[i * np];
      positions[i * 3 + 1] = vp[i * np + 1];
      positions[i * 3 + 2] = vp[i * np + 2];
    }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

export function runSplit(wasm: ManifoldToplevel, soup: Float32Array, params: SplitParams, opts: EngineOptions): SplitResult {
  const timings: Record<string, number> = {};
  let tStage = performance.now();
  const mark = (name: string) => {
    const t = performance.now();
    timings[name] = Math.round(t - tStage);
    tStage = t;
  };
  const progress: ProgressFn = (stage, f) => opts.onProgress?.(stage, f);
  const warnings: Warning[] = [];
  const scope = new Scope();
  const { Manifold } = wasm;
  wasm.setCircularSegments(SEGMENTS);

  try {
    progress('prepare', 0);
    const { positions, size } = transformSoup(soup, params.rotation, params.scale, params.yaw ?? 0, params.tilt);
    const model = scope.keep(buildManifold(wasm, positions, warnings));
    const triangles = model.numTri();
    const volume = model.volume();
    mark('build');

    const conn = params.connector;
    const natural = params.mode === 'natural';
    let cuts: [number[], number[], number[]];
    let grid: Vec3;
    let connectors: Connector[] = [];
    let joins: Join[] | undefined;
    /** Room a groove may need along its slide: anything beyond the model. */
    const reach = Math.hypot(size[0], size[1], size[2]) + 10;
    const raw: { m: Manifold; cell: Vec3; volume: number; faces: CutFace[] }[] = [];
    let dropped = 0;

    if (natural) {
      // Each piece cut on its own at its narrowest joints; parts get pseudo cells [i, 0, 0].
      progress('cutting', 0);
      const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
      let found: ReturnType<typeof naturalPieces>;
      try {
        found = naturalPieces(wasm, model, params, keep, progress);
      } catch (e) {
        throw e instanceof Error && e.message === 'too_many_parts' ? new EngineError('too_many_parts') : e;
      }
      dropped += found.dropped;
      mark('cut');
      const pieces = found.pieces.map((p, i) => ({ ...p, cell: [i, 0, 0] as Vec3 }));
      cuts = [0, 1, 2].map((a) => [...new Set(found.cuts.filter((c) => c.a === a).map((c) => round3(c.at)))].sort((x, y) => x - y)) as [number[], number[], number[]];
      grid = [pieces.length, 1, 1];
      const pairs = naturalPairs(pieces, found.cuts, scope);
      let dovetails: DovetailPlan[] = [];
      if (conn.type !== 'none' && pairs.length) {
        progress('connectors', 0);
        if (conn.type === 'dovetail') {
          dovetails = naturalDovetails(wasm, model, pieces, pairs, conn, warnings, progress, scope);
          connectors = dovetails.map((d) => d.conn);
        } else connectors = naturalConnectors(model, pairs, conn, warnings, progress);
      }
      mark('connectors');
      if ((conn.type === 'pins' || conn.type === 'magnets') && connectors.length) {
        // Drill each piece with the holes that reach it.
        for (const p of pieces) {
          const bb = p.m.boundingBox();
          const mine = connectors.filter((c) => sameCell(c.lo, p.cell) || sameCell(c.hi, p.cell));
          if (!mine.length || !bb) continue;
          const holes = mine.map((c) => scope.keep(pinHole(wasm, c, conn.clearance)));
          p.m = scope.keep(p.m.subtract(scope.keep(Manifold.union(holes))));
        }
      }
      if (conn.type === 'pegs' && connectors.length) {
        const cells = new Map(pieces.map((p) => [p.cell.join(','), p.m]));
        applyPegs(wasm, cells, connectors, conn, scope);
        for (const p of pieces) p.m = cells.get(p.cell.join(','))!;
        mark('pegs');
      }
      if (dovetails.length) {
        const cells = new Map(pieces.map((p) => [p.cell.join(','), p.m]));
        connectors = applyDovetails(wasm, cells, dovetails, conn.clearance, reach, scope).map((d) => d.conn);
        for (const p of pieces) p.m = cells.get(p.cell.join(','))!;
        mark('dovetails');
      }
      for (const p of pieces) raw.push({ m: p.m, cell: p.cell, volume: p.m.volume(), faces: p.faces });
      joins = pairs.map((j) => ({ axis: j.a, at: round3(j.at), lo: String(j.lo), hi: String(j.hi), connectors: connectors.filter((c) => sameCell(c.lo, pieces[j.lo].cell) && sameCell(c.hi, pieces[j.hi].cell)).length }));
    } else {
      cuts = sanitizeCuts(params.cuts, size);
      const bounds = [0, 1, 2].map((a) => [0, ...cuts[a], size[a]]);
      grid = bounds.map((b) => b.length - 1) as Vec3;

      let dovetails: DovetailPlan[] = [];
      if (conn.type !== 'none' && cuts.some((c) => c.length)) {
        progress('connectors', 0);
        if (conn.type === 'dovetail') {
          dovetails = placeDovetails(wasm, model, bounds, conn, warnings, progress, scope);
          connectors = dovetails.map((d) => d.conn);
        } else connectors = placeConnectors(wasm, model, bounds, conn, warnings, progress);
      }
      mark('connectors');

      let body = model;
      if ((conn.type === 'pins' || conn.type === 'magnets') && connectors.length) {
        const holes = connectors.map((c) => scope.keep(pinHole(wasm, c, conn.clearance)));
        body = scope.keep(model.subtract(scope.keep(Manifold.union(holes))));
      }

      progress('cutting', 0);
      const cells = splitCells(body, bounds, scope, progress);
      mark('cut');

      if (conn.type === 'pegs' && connectors.length) {
        applyPegs(wasm, cells, connectors, conn, scope);
        mark('pegs');
      }
      if (dovetails.length) {
        connectors = applyDovetails(wasm, cells, dovetails, conn.clearance, reach, scope).map((d) => d.conn);
        mark('dovetails');
      }

      progress('parts', 0);
      const cellKeys = [...cells.keys()];
      cellKeys.forEach((key, i) => {
        const cell = key.split(',').map(Number) as Vec3;
        const comps = cells.get(key)!.decompose();
        for (const c of comps) {
          scope.keep(c);
          const vol = c.volume();
          if (vol < MIN_PART_VOLUME) {
            dropped++;
            continue;
          }
          raw.push({ m: c, cell, volume: vol, faces: gridFaces(cell, bounds) });
        }
        progress('parts', (i + 1) / cellKeys.length);
      });
    }
    if (dropped) warnings.push({ code: 'dropped_slivers', params: { count: dropped } });
    const mergedInto = new Map<number, number>();
    // Dovetails slide: no crumb crosses a dovetail joint, and no crumb in the way of a dovetail (its tongue, groove or
    // the groove's open run) is glued to either of its parts, where it would block the slide.
    const tails = conn.type === 'dovetail' ? connectors.filter((c) => c.dovetail) : [];
    const zones = new Map<Connector, Manifold>();
    const zoneOf = (c: Connector) => zones.get(c) ?? zones.set(c, scope.keep(dovetailZone(wasm, c, conn.clearance, reach))).get(c)!;
    const locked = tails.length
      ? (f: { m: Manifold; cell: Vec3 }, into: { cell: Vec3 }) => {
          if (tails.some((c) => (sameCell(c.lo, f.cell) && sameCell(c.hi, into.cell)) || (sameCell(c.hi, f.cell) && sameCell(c.lo, into.cell)))) return true;
          const b = f.m.boundingBox();
          return tails.some((c) => {
            if (![f.cell, into.cell].some((cell) => sameCell(c.lo, cell) || sameCell(c.hi, cell))) return false;
            const z = zoneOf(c);
            const zb = z.boundingBox();
            if (![0, 1, 2].every((i) => b.min[i] <= zb.max[i] && zb.min[i] <= b.max[i])) return false;
            const x = z.intersect(f.m);
            const hit = x.volume() > 0.01;
            x.delete();
            return hit;
          });
        }
      : undefined;
    const merged = mergeFragments(wasm, raw, params, scope, natural, (f, n) => mergedInto.set(f.cell[0], n.cell[0]), locked);
    if (merged) warnings.push({ code: 'merged_fragments', params: { count: merged } });
    mark('fragments');
    if (natural) {
      // Bottom to top, then front to back: the order parts are usually assembled in.
      const lo = (r: (typeof raw)[number]) => r.m.boundingBox().min;
      raw.sort((a, b) => lo(a)[2] - lo(b)[2] || lo(a)[1] - lo(b)[1] || lo(a)[0] - lo(b)[0]);
    } else raw.sort((a, b) => a.cell[2] - b.cell[2] || a.cell[1] - b.cell[1] || a.cell[0] - b.cell[0] || b.volume - a.volume);

    const pad = raw.length >= 100 ? 3 : 2;
    const parts: PartResult[] = [];
    const tooBig: string[] = [];
    let unlabeled = 0;
    raw.forEach((r, i) => {
      const id = 'P' + String(i + 1).padStart(pad, '0');
      let labeled: boolean | undefined;
      if (params.labels) {
        const engraved = engraveLabel(wasm, r.m, id, r.cell, r.faces, connectors, conn.type === 'pegs', scope, conn.type === 'dovetail');
        labeled = !!engraved;
        if (engraved) r.m = engraved;
        else unlabeled++;
      }
      const mesh = extractMesh(r.m);
      const bb = r.m.boundingBox();
      const partSize: Vec3 = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]];
      const partConnectors = connectors.filter((c) => sameCell(c.lo, r.cell) || sameCell(c.hi, r.cell)).length;
      const part: PartResult = {
        id, cell: r.cell, mesh, size: partSize, printSize: partSize, volume: r.volume, fits: true, downFace: null, connectors: partConnectors, labeled,
      };
      const placement = choosePlacement(mesh, r.cell, partSize, params, connectors);
      part.fits = placement.fits;
      part.downFace = placement.downFace;
      part.printSize = placement.dims;
      if (!placement.fits) tooBig.push(id);
      if (opts.forExport) {
        const rotated = rotatePositions(mesh.positions, placement.rotation);
        const off: Vec3 = [(params.bed[0] - rotated.size[0]) / 2, (params.bed[1] - rotated.size[1]) / 2, 0];
        for (let k = 0; k < rotated.positions.length; k += 3) {
          rotated.positions[k] += off[0];
          rotated.positions[k + 1] += off[1];
        }
        let indices = mesh.indices;
        if (Math.round(detOf(placement.rotation)) < 0) indices = flipWinding(indices);
        part.printMesh = { positions: rotated.positions, indices };
      }
      parts.push(part);
      progress('orient', (i + 1) / raw.length);
    });
    if (tooBig.length) warnings.push({ code: 'part_too_big', params: { ids: tooBig.join(', ') } });
    if (unlabeled) warnings.push({ code: 'unlabeled_parts', params: { count: unlabeled } });
    mark('orient');

    const pins: PinGroup[] = [];
    if (conn.type === 'pins') {
      const groups = new Map<string, PinGroup>();
      for (const c of connectors) {
        const length = Math.max(c.diameter, c.depthNeg + c.depthPos - 2 * PIN_END_GAP);
        const key = c.diameter + '|' + length + (c.shape ? '|' + c.shape : '');
        const g = groups.get(key);
        if (g) g.count++;
        else groups.set(key, { diameter: c.diameter, length, count: 1, ...(c.shape ? { shape: c.shape } : {}) });
      }
      for (const g of groups.values()) {
        if (opts.forExport) g.mesh = pinMesh(wasm, g.diameter, g.length, scope, g.shape);
        pins.push(g);
      }
      pins.sort((a, b) => b.count - a.count);
    }
    mark('pins');

    const coupon = !opts.forExport || !connectors.length
      ? undefined
      : conn.type === 'pins' || conn.type === 'magnets'
        ? fitCoupon(wasm, conn, connectors[0].diameter, scope)
        : conn.type === 'dovetail'
          ? dovetailCoupon(wasm, conn, connectors[0], scope)
          : undefined;
    if (joins) {
      // Pieces were numbered before sorting: name the joints with the final part IDs.
      const idOf = new Map(raw.map((r, i) => [r.cell[0], parts[i].id]));
      const final = (i: number): number => (mergedInto.has(i) ? final(mergedInto.get(i)!) : i);
      for (const j of joins) {
        j.lo = idOf.get(final(Number(j.lo))) ?? j.lo;
        j.hi = idOf.get(final(Number(j.hi))) ?? j.hi;
      }
      joins = joins.filter((j) => j.lo !== j.hi);
    }
    return { mode: natural ? 'natural' : 'grid', joins, parts, coupon, connectors, pins, warnings, modelSize: size, cuts, grid, volume, triangles, timings };
  } finally {
    scope.free();
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Cut faces of a grid cell: the planes on each side that are cuts, not the model's bounds. */
function gridFaces(cell: Vec3, bounds: number[][]): CutFace[] {
  const out: CutFace[] = [];
  for (const a of [0, 1, 2] as Axis[]) {
    if (cell[a] > 0) out.push({ a, side: -1, plane: bounds[a][cell[a]] });
    if (cell[a] + 1 < bounds[a].length - 1) out.push({ a, side: 1, plane: bounds[a][cell[a] + 1] });
  }
  return out;
}

interface NaturalPair {
  a: Axis;
  at: number;
  /** Indices of the pieces below and above the plane. */
  lo: number;
  hi: number;
  /** Face they share, in the plane's (u, v) coordinates. */
  region: CrossSection;
  loLen: number;
  hiLen: number;
}

/** Pieces of a natural split that meet on each cut plane, with the face they share. */
function naturalPairs(pieces: { m: Manifold }[], cuts: NaturalCut[], scope: Scope): NaturalPair[] {
  const out: NaturalPair[] = [];
  const seen = new Set<string>();
  const boxes = pieces.map((p) => p.m.boundingBox());
  for (const c of cuts) {
    const key = c.a + ':' + c.at.toFixed(6);
    if (seen.has(key)) continue;
    seen.add(key);
    const ua = (c.a + 1) % 3, va = (c.a + 2) % 3;
    const below = pieces.map((_, i) => i).filter((i) => Math.abs(boxes[i].max[c.a] - c.at) < 0.02);
    const above = pieces.map((_, i) => i).filter((i) => Math.abs(boxes[i].min[c.a] - c.at) < 0.02);
    if (!below.length || !above.length) continue;
    const sliceOf = (i: number, w: number) => {
      const t = pieces[i].m.transform(cycMat(c.a));
      const cs = t.slice(w);
      t.delete();
      return scope.keep(cs);
    };
    const low = new Map(below.map((i) => [i, sliceOf(i, c.at - 0.05)]));
    for (const j of above) {
      let high: CrossSection | null = null;
      for (const i of below) {
        const bi = boxes[i], bj = boxes[j];
        if (bi.max[ua] < bj.min[ua] || bj.max[ua] < bi.min[ua] || bi.max[va] < bj.min[va] || bj.max[va] < bi.min[va]) continue;
        high ??= sliceOf(j, c.at + 0.05);
        const region = scope.keep(low.get(i)!.intersect(high));
        if (region.isEmpty() || region.area() < 1) continue;
        out.push({ a: c.a, at: c.at, lo: i, hi: j, region, loLen: c.at - bi.min[c.a], hiLen: bj.max[c.a] - c.at });
      }
    }
  }
  return out;
}

/** Connectors on every shared face of a natural split, placed like the grid's (same sizes, depths and spacing). */
function naturalConnectors(model: Manifold, pairs: NaturalPair[], opt: ConnectorOptions, warnings: Warning[], progress: ProgressFn): Connector[] {
  const out: Connector[] = [];
  const diameters = [opt.diameter];
  const small = Math.round(opt.diameter * 0.6 * 10) / 10;
  if (opt.type !== 'magnets' && small >= 2 && small < opt.diameter) diameters.push(small);
  let facesWithout = 0;
  pairs.forEach((p, k) => {
    let placed: Connector[] = [];
    for (const d of diameters) {
      placed = connectorsForRegion(model, p.region, p.a, p.at, p.loLen, p.hiLen, d, opt, [p.lo, 0, 0], [p.hi, 0, 0]);
      if (placed.length) break;
    }
    if (!placed.length && p.region.area() > 25) facesWithout++;
    out.push(...placed);
    progress('connectors', (k + 1) / pairs.length);
  });
  if (facesWithout) warnings.push({ code: 'faces_without_connectors', params: { count: facesWithout } });
  return out;
}

/** Dovetails on every shared face of a natural split, the tongue on the piece below each plane. */
function naturalDovetails(
  wasm: ManifoldToplevel, model: Manifold, pieces: { m: Manifold; cell: Vec3; faces: CutFace[] }[], pairs: NaturalPair[], opt: ConnectorOptions, warnings: Warning[],
  progress: ProgressFn, scope: Scope,
): DovetailPlan[] {
  const { CrossSection } = wasm;
  const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
  const turned = new Map<string, Manifold>();
  const turnedOf = (i: number, a: Axis) => {
    const key = i + ':' + a;
    let t = turned.get(key);
    if (!t) turned.set(key, (t = scope.keep((i < 0 ? model : pieces[i].m).transform(cycMat(a)))));
    return t;
  };
  const margin = dovetailMargin(opt.clearance);
  const box = (u0: number, v0: number, u1: number, v1: number) => keep(keep(CrossSection.square([u1 - u0, v1 - v0])).translate([u0, v0]));
  const out: DovetailPlan[] = [];
  let skipped = 0;
  const seen: NaturalPair[] = [];
  pairs.forEach((p, k) => {
    // The same plane reached from two branches of the cut tree is listed twice: one dovetail per joint.
    if (seen.some((q) => q.lo === p.lo && q.hi === p.hi && q.a === p.a && Math.abs(q.at - p.at) < 1e-3)) return;
    seen.push(p);
    const slice = (w: number) => turnedOf(w < p.at ? p.lo : p.hi, p.a).slice(w);
    // Keep clear of the two pieces' other cut planes, where other joints come in.
    const ua = (p.a + 1) % 3, va = (p.a + 2) % 3;
    const rb = p.region.bounds();
    const [u0, v0] = [rb.min[0] - 20, rb.min[1] - 20], [u1, v1] = [rb.max[0] + 20, rb.max[1] + 20];
    const bands = [...pieces[p.lo].faces, ...pieces[p.hi].faces]
      .filter((f) => f.a !== p.a)
      .map((f) => (f.a === ua ? box(f.plane - margin, v0, f.plane + margin, v1) : f.a === va ? box(u0, f.plane - margin, u1, f.plane + margin) : null))
      .filter((b): b is CrossSection => !!b);
    const allowed = bands.length ? keep(box(u0, v0, u1, v1).subtract(keep(CrossSection.union(bands)))) : null;
    // What a groove would cut through: the whole model around the upper piece.
    const obstacles = (w: number) => {
      const hb = keep(slice(w)).bounds();
      return keep(turnedOf(-1, p.a).slice(w)).intersect(box(hb.min[0] - margin, hb.min[1] - margin, hb.max[0] + margin, hb.max[1] + margin));
    };
    const plans = planDovetails(wasm, p.region, p.a, p.at, p.loLen, p.hiLen, opt.clearance, slice, [p.lo, 0, 0], [p.hi, 0, 0], keep, { allowed, obstacles });
    if (plans === null) skipped++;
    else out.push(...plans);
    progress('connectors', (k + 1) / pairs.length);
  });
  if (skipped) warnings.push({ code: 'dovetail_skipped', params: { count: skipped } });
  return out;
}

/** Dovetails on every face of a grid split: one per face region, more when a face falls in separate islands. */
function placeDovetails(
  wasm: ManifoldToplevel, model: Manifold, bounds: number[][], opt: ConnectorOptions, warnings: Warning[], progress: ProgressFn, scope: Scope,
): DovetailPlan[] {
  const { CrossSection } = wasm;
  const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
  const out: DovetailPlan[] = [];
  const totalPlanes = bounds.reduce((n, b) => n + b.length - 2, 0);
  let planesDone = 0;
  let skipped = 0;
  const margin = dovetailMargin(opt.clearance);
  const box = (u0: number, v0: number, u1: number, v1: number) => scope.keep(scope.keep(CrossSection.square([u1 - u0, v1 - v0])).translate([u0, v0]));
  for (const a of [0, 1, 2] as Axis[]) {
    const nCuts = bounds[a].length - 2;
    if (nCuts <= 0) continue;
    const ua = ((a + 1) % 3) as Axis, va = ((a + 2) % 3) as Axis;
    const rotated = scope.keep(model.transform(cycMat(a)));
    const slices = new Map<number, CrossSection>();
    const sliceAt = (w: number) => {
      const key = Math.round(w * 1000);
      let cs = slices.get(key);
      if (!cs) slices.set(key, (cs = scope.keep(rotated.slice(w))));
      return cs;
    };
    for (let ci = 0; ci < nCuts; ci++) {
      const at = bounds[a][ci + 1];
      const loLen = at - bounds[a][ci];
      const hiLen = bounds[a][ci + 2] - at;
      const cs = sliceAt(at);
      if (!cs.isEmpty())
        for (let iu = 0; iu < bounds[ua].length - 1; iu++)
          for (let iv = 0; iv < bounds[va].length - 1; iv++) {
            const u0 = bounds[ua][iu], u1 = bounds[ua][iu + 1], v0 = bounds[va][iv], v1 = bounds[va][iv + 1];
            const rect = scope.keep(scope.keep(CrossSection.square([u1 - u0, v1 - v0])).translate([u0, v0]));
            const region = scope.keep(cs.intersect(rect));
            if (region.isEmpty() || region.area() < 1) continue;
            const lo = [0, 0, 0] as Vec3;
            lo[a] = ci;
            lo[ua] = iu;
            lo[va] = iv;
            const hi = [...lo] as Vec3;
            hi[a] = ci + 1;
            // Tongues keep clear of the cell's other cut planes (not of the model's outside, where grooves open).
            const inner = (b: number[], i: number) => [b[i] + (i > 0 ? margin : 0), b[i + 1] - (i + 2 < b.length ? margin : 0)];
            const [au0, au1] = inner(bounds[ua], iu), [av0, av1] = inner(bounds[va], iv);
            if (au1 - au0 < 1 || av1 - av0 < 1) {
              if (region.area() >= 40) skipped++;
              continue;
            }
            const allowed = box(au0, av0, au1, av1);
            // A groove opening towards a neighbouring cell would cut through it: count that as material in the way.
            const around = box(u0 - margin, v0 - margin, u1 + margin, v1 + margin);
            const plans = planDovetails(wasm, region, a, at, loLen, hiLen, opt.clearance, (w) => sliceAt(w).intersect(rect), lo, hi, keep, {
              allowed,
              obstacles: (w) => sliceAt(w).intersect(around),
            });
            if (plans === null) skipped++;
            else out.push(...plans);
          }
      planesDone++;
      progress('connectors', planesDone / totalPlanes);
    }
  }
  if (skipped) warnings.push({ code: 'dovetail_skipped', params: { count: skipped } });
  return out;
}

/** Adds each tongue to the part below its plane and cuts its groove into the part above. Returns the joints built. */
function applyDovetails(wasm: ManifoldToplevel, cells: Map<string, Manifold>, plans: DovetailPlan[], clearance: number, reach: number, scope: Scope): DovetailPlan[] {
  const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
  const add = new Map<string, Manifold[]>();
  const sub = new Map<string, Manifold[]>();
  const push = (m: Map<string, Manifold[]>, k: string, v: Manifold) => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  const built: DovetailPlan[] = [];
  for (const p of plans) {
    const lo = p.conn.lo.join(','), hi = p.conn.hi.join(',');
    if (!cells.has(lo) || !cells.has(hi)) continue;
    const { tongue, groove } = dovetailSolids(wasm, p, clearance, reach, keep);
    if (tongue.isEmpty() || tongue.volume() < 1) continue;
    push(add, lo, tongue);
    push(sub, hi, groove);
    built.push(p);
  }
  for (const [key, cell] of cells) {
    let m = cell;
    const a = add.get(key);
    if (a) m = scope.keep(m.add(scope.keep(wasm.Manifold.union(a))));
    const s = sub.get(key);
    if (s) m = scope.keep(m.subtract(scope.keep(wasm.Manifold.union(s))));
    cells.set(key, m);
  }
  return built;
}

function sameCell(a: Vec3, b: Vec3) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function detOf(m: Mat3) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function flipWinding(idx: Uint32Array): Uint32Array {
  const out = idx.slice();
  for (let t = 0; t < out.length; t += 3) {
    out[t + 1] = idx[t + 2];
    out[t + 2] = idx[t + 1];
  }
  return out;
}

/** Cylinder along `axis`, centred on (u, v) in the plane, spanning [w0, w1] along the axis. */
function axialCylinder(wasm: ManifoldToplevel, a: Axis, u: number, v: number, w0: number, w1: number, r: number, rTop = r): Manifold {
  const c = wasm.Manifold.cylinder(w1 - w0, r, rTop, SEGMENTS, false);
  const t = c.translate([u, v, w0]);
  c.delete();
  const out = t.transform(invCycMat(a));
  t.delete();
  return out;
}

function splitCells(model: Manifold, bounds: number[][], scope: Scope, progress: ProgressFn): Map<string, Manifold> {
  let current: { m: Manifold; idx: Vec3 }[] = [{ m: model, idx: [0, 0, 0] }];
  const totalCuts = bounds.reduce((n, b) => n + b.length - 2, 0);
  let done = 0;
  for (const a of [0, 1, 2] as Axis[]) {
    const cuts = bounds[a].slice(1, -1);
    if (!cuts.length) continue;
    const normal: Vec3 = [0, 0, 0];
    normal[a] = 1;
    const next: typeof current = [];
    for (const item of current) {
      let rest = item.m;
      for (let i = 0; i < cuts.length; i++) {
        const [above, below] = rest.splitByPlane(normal, cuts[i]);
        scope.keep(above);
        scope.keep(below);
        if (!below.isEmpty()) {
          const idx = [...item.idx] as Vec3;
          idx[a] = i;
          next.push({ m: below, idx });
        }
        rest = above;
      }
      if (!rest.isEmpty()) {
        const idx = [...item.idx] as Vec3;
        idx[a] = cuts.length;
        next.push({ m: rest, idx });
      }
      done += cuts.length / Math.max(1, current.length);
      progress('cutting', Math.min(1, done / totalCuts));
    }
    current = next;
  }
  const out = new Map<string, Manifold>();
  for (const c of current) out.set(c.idx.join(','), c.m);
  return out;
}

function applyPegs(wasm: ManifoldToplevel, cells: Map<string, Manifold>, connectors: Connector[], conn: ConnectorOptions, scope: Scope) {
  const add = new Map<string, Manifold[]>();
  const sub = new Map<string, Manifold[]>();
  const push = (m: Map<string, Manifold[]>, k: string, v: Manifold) => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  for (const c of connectors) {
    const r = c.diameter / 2;
    const ch = Math.min(0.6, r * 0.3);
    const tip = c.at + c.depthPos - PIN_END_GAP;
    if (isShaped(c.shape)) {
      // Hexagonal or D-shaped peg: its socket follows the outline with the radial clearance.
      const shaft = scope.keep(shapedPrism(wasm, c.shape, c.diameter, 0, c.axis, c.u, c.v, c.at - 1, tip - ch));
      const cone = scope.keep(shapedPrism(wasm, c.shape, c.diameter, 0, c.axis, c.u, c.v, tip - ch, tip, 1, (r - ch) / r));
      push(add, c.lo.join(','), scope.keep(shaft.add(cone)));
      const k = (r + conn.clearance + CHAMFER) / (r + conn.clearance);
      const socket = scope.keep(shapedPrism(wasm, c.shape, c.diameter, conn.clearance, c.axis, c.u, c.v, c.at - 1, c.at + c.depthPos));
      const mouth = scope.keep(shapedPrism(wasm, c.shape, c.diameter, conn.clearance, c.axis, c.u, c.v, c.at - 0.01, c.at + CHAMFER, k, 1));
      push(sub, c.hi.join(','), scope.keep(socket.add(mouth)));
      continue;
    }
    const shaft = scope.keep(axialCylinder(wasm, c.axis, c.u, c.v, c.at - 1, tip - ch, r));
    const cone = scope.keep(axialCylinder(wasm, c.axis, c.u, c.v, tip - ch, tip, r, r - ch));
    push(add, c.lo.join(','), scope.keep(shaft.add(cone)));
    const socket = scope.keep(axialCylinder(wasm, c.axis, c.u, c.v, c.at - 1, c.at + c.depthPos, r + conn.clearance));
    const mouth = scope.keep(axialCylinder(wasm, c.axis, c.u, c.v, c.at - 0.01, c.at + CHAMFER, r + conn.clearance + CHAMFER, r + conn.clearance));
    push(sub, c.hi.join(','), scope.keep(socket.add(mouth)));
  }
  for (const [key, cell] of cells) {
    let m = cell;
    const a = add.get(key);
    if (a) m = scope.keep(m.add(scope.keep(wasm.Manifold.union(a))));
    const s = sub.get(key);
    if (s) m = scope.keep(m.subtract(scope.keep(wasm.Manifold.union(s))));
    cells.set(key, m);
  }
}

function placeConnectors(
  wasm: ManifoldToplevel, model: Manifold, bounds: number[][], opt: ConnectorOptions, warnings: Warning[], progress: ProgressFn,
): Connector[] {
  const { CrossSection } = wasm;
  const out: Connector[] = [];
  const diameters = [opt.diameter];
  // A thinner pin fits narrow faces; magnets come in one size.
  const small = Math.round(opt.diameter * 0.6 * 10) / 10;
  if (opt.type !== 'magnets' && small >= 2 && small < opt.diameter) diameters.push(small);
  const totalPlanes = bounds.reduce((n, b) => n + b.length - 2, 0);
  let planesDone = 0;
  let facesWithout = 0;

  for (const a of [0, 1, 2] as Axis[]) {
    const nCuts = bounds[a].length - 2;
    if (nCuts <= 0) continue;
    const ua = ((a + 1) % 3) as Axis, va = ((a + 2) % 3) as Axis;
    const rotated = model.transform(cycMat(a));
    try {
      for (let ci = 0; ci < nCuts; ci++) {
        const at = bounds[a][ci + 1];
        const loLen = at - bounds[a][ci];
        const hiLen = bounds[a][ci + 2] - at;
        const cs = rotated.slice(at);
        try {
          if (cs.isEmpty()) continue;
          for (let iu = 0; iu < bounds[ua].length - 1; iu++)
            for (let iv = 0; iv < bounds[va].length - 1; iv++) {
              const u0 = bounds[ua][iu], u1 = bounds[ua][iu + 1], v0 = bounds[va][iv], v1 = bounds[va][iv + 1];
              const sq = CrossSection.square([u1 - u0, v1 - v0]);
              const rect = sq.translate([u0, v0]);
              sq.delete();
              const region = cs.intersect(rect);
              rect.delete();
              try {
                const area = region.area();
                if (region.isEmpty() || area < 1) continue;
                const lo = [0, 0, 0] as Vec3;
                lo[a] = ci;
                lo[ua] = iu;
                lo[va] = iv;
                const hi = [...lo] as Vec3;
                hi[a] = ci + 1;
                let placed: Connector[] = [];
                for (const d of diameters) {
                  placed = connectorsForRegion(model, region, a, at, loLen, hiLen, d, opt, lo, hi);
                  if (placed.length) break;
                }
                if (!placed.length && area > 25) facesWithout++;
                out.push(...placed);
              } finally {
                region.delete();
              }
            }
        } finally {
          cs.delete();
          planesDone++;
          progress('connectors', planesDone / totalPlanes);
        }
      }
    } finally {
      rotated.delete();
    }
  }
  if (facesWithout) warnings.push({ code: 'faces_without_connectors', params: { count: facesWithout } });
  return out;
}

function connectorsForRegion(
  model: Manifold, region: CrossSection, a: Axis, at: number, loLen: number, hiLen: number,
  d: number, opt: ConnectorOptions, lo: Vec3, hi: Vec3,
): Connector[] {
  const shape: ConnectorShape | undefined = opt.type === 'pins' || opt.type === 'pegs' ? opt.shape : undefined;
  const shaped = isShaped(shape) ? { shape } : {};
  const holeR = (isShaped(shape) ? shapeRadius(shape, d) : d / 2) + opt.clearance;
  const wall = Math.max(1.2, 0.3 * d);
  const endWall = Math.max(0.8, 0.2 * d);
  const minDepth = Math.max(2, Math.min(opt.depth, Math.max(d, 0.5 * opt.depth)));
  const eroded = region.offset(-(holeR + wall), 'Round', 2, 24);
  const found: Connector[] = [];
  try {
    if (eroded.isEmpty()) return found;
    const comps = eroded.decompose();
    comps.sort((x, y) => y.area() - x.area());
    for (const comp of comps) {
      try {
        if (found.length >= MAX_CONNECTORS_PER_FACE) continue;
        const b = comp.bounds();
        const pts = pickPoints(comp.toPolygons() as Pt[][], b.min as Pt, b.max as Pt, d);
        for (const [u, v] of pts) {
          if (found.length >= MAX_CONNECTORS_PER_FACE) break;
          const probeR = holeR + 0.5 * wall;
          const wantNeg = Math.min(opt.depth, loLen - endWall);
          const wantPos = Math.min(opt.depth, hiLen - endWall);
          const depthPos = ladder(Math.min(wantPos, probe(model, a, at, u, v, 1, wantPos + endWall, probeR) - endWall), opt.depth, minDepth);
          if (opt.type === 'magnets') {
            // Same pocket on both sides, as deep as the magnet plus a little, with material behind it.
            const pocket = opt.depth + MAGNET_EXTRA;
            if (loLen - endWall < pocket || hiLen - endWall < pocket) continue;
            if (probe(model, a, at, u, v, 1, pocket + endWall, probeR) < pocket + endWall - 1e-6) continue;
            if (probe(model, a, at, u, v, -1, pocket + endWall, probeR) < pocket + endWall - 1e-6) continue;
            found.push({ axis: a, at, u, v, diameter: d, depthNeg: pocket, depthPos: pocket, lo, hi });
          } else if (opt.type === 'pins') {
            const depthNeg = ladder(Math.min(wantNeg, probe(model, a, at, u, v, -1, wantNeg + endWall, probeR) - endWall), opt.depth, minDepth);
            const depth = Math.min(depthNeg, depthPos);
            if (depth < minDepth) continue;
            found.push({ axis: a, at, u, v, diameter: d, depthNeg: depth, depthPos: depth, lo, hi, ...shaped });
          } else {
            if (depthPos < minDepth) continue;
            found.push({ axis: a, at, u, v, diameter: d, depthNeg: 0, depthPos, lo, hi, ...shaped });
          }
        }
      } finally {
        comp.delete();
      }
    }
  } finally {
    eroded.delete();
  }
  return found;
}

/** Snaps an available depth down to a few standard depths so pins come in few lengths. */
function ladder(available: number, depth: number, minDepth: number): number {
  for (const f of [1, 0.75, 0.5]) {
    const step = Math.max(minDepth, Math.floor(depth * f * 2) / 2);
    if (available >= step) return step;
  }
  return 0;
}

/** Distance from the plane to the first surface crossed along the axis, sampled on a circle of radius r. */
function probe(model: Manifold, a: Axis, at: number, u: number, v: number, side: 1 | -1, maxLen: number, r: number): number {
  if (maxLen <= 0) return 0;
  const ua = (a + 1) % 3, va = (a + 2) % 3;
  let best = maxLen;
  const samples: Pt[] = [[0, 0]];
  for (let k = 0; k < 8; k++) samples.push([Math.cos((k * Math.PI) / 4) * r, Math.sin((k * Math.PI) / 4) * r]);
  for (const [du, dv] of samples) {
    const o: Vec3 = [0, 0, 0];
    o[a] = at + side * 0.01;
    o[ua] = u + du;
    o[va] = v + dv;
    const e: Vec3 = [...o];
    e[a] = at + side * maxLen;
    for (const h of model.rayCast(o, e)) {
      const dist = Math.abs(h.position[a] - at);
      if (dist < best) best = dist;
    }
  }
  return best;
}

/** Picks well-spread points inside a polygon set, preferring points far from its boundary. */
export function pickPoints(polys: Pt[][], bmin: Pt, bmax: Pt, d: number): Pt[] {
  const w = bmax[0] - bmin[0], h = bmax[1] - bmin[1];
  const diag = Math.hypot(w, h);
  const target = Math.min(4, 1 + Math.floor(diag / (8 * d)));
  const cands: { p: Pt; bd: number }[] = [];
  const step = Math.max(diag / 28, 0.25);
  for (let x = bmin[0] + step / 2; x < bmax[0]; x += step)
    for (let y = bmin[1] + step / 2; y < bmax[1]; y += step)
      if (insideEvenOdd(polys, x, y)) cands.push({ p: [x, y], bd: edgeDistance(polys, x, y) });
  let total = 0;
  for (const c of polys) total += c.length;
  const stride = Math.max(1, Math.floor(total / 150));
  for (const c of polys) for (let k = 0; k < c.length; k += stride) cands.push({ p: c[k], bd: 0 });
  if (!cands.length) return [];
  let first = cands[0];
  for (const c of cands) if (c.bd > first.bd) first = c;
  const chosen: Pt[] = [first.p];
  const minSpacing = Math.max(3 * d, diag / (target + 1));
  while (chosen.length < target) {
    let best: Pt | null = null;
    let bestScore = -Infinity;
    for (const c of cands) {
      let md = Infinity;
      for (const q of chosen) md = Math.min(md, Math.hypot(c.p[0] - q[0], c.p[1] - q[1]));
      if (md < minSpacing) continue;
      const score = md + 0.5 * Math.min(c.bd, d);
      if (score > bestScore) {
        bestScore = score;
        best = c.p;
      }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen;
}

function insideEvenOdd(polys: Pt[][], x: number, y: number): boolean {
  let inside = false;
  for (const poly of polys)
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  return inside;
}

function edgeDistance(polys: Pt[][], x: number, y: number): number {
  let best = Infinity;
  for (const poly of polys)
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[j], [bx, by] = poly[i];
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      if (d < best) best = d;
    }
  return best;
}

const DIRS: { axis: Axis; side: 1 | -1 }[] = [
  { axis: 2, side: -1 }, { axis: 2, side: 1 }, { axis: 0, side: -1 }, { axis: 0, side: 1 }, { axis: 1, side: -1 }, { axis: 1, side: 1 },
];

/** Per bed direction: flat area touching the bed, and steep overhang area that would need supports. */
export function orientationScores(mesh: MeshData): { contact: number[]; overhang: number[] } {
  const p = mesh.positions, idx = mesh.indices;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let r = 0; r < 3; r++) {
      if (p[i + r] < min[r]) min[r] = p[i + r];
      if (p[i + r] > max[r]) max[r] = p[i + r];
    }
  const contact = [0, 0, 0, 0, 0, 0], overhang = [0, 0, 0, 0, 0, 0];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len === 0) continue;
    const area = len / 2;
    DIRS.forEach((d, k) => {
      const dot = (d.side * n[d.axis]) / len;
      if (dot <= 0.707) return;
      const ext = d.side > 0 ? max[d.axis] : min[d.axis];
      const onBed =
        dot > 0.995 && Math.abs(p[a + d.axis] - ext) < 0.05 && Math.abs(p[b + d.axis] - ext) < 0.05 && Math.abs(p[c + d.axis] - ext) < 0.05;
      if (onBed) contact[k] += area;
      else overhang[k] += area;
    });
  }
  return { contact, overhang };
}

/** Chooses the rotation with the most bed contact and the least overhang that still fits the printer. */
function choosePlacement(
  mesh: MeshData, cell: Vec3, size: Vec3, params: SplitParams, connectors: Connector[],
): { rotation: Mat3; dims: Vec3; fits: boolean; downFace: string | null } {
  const { contact, overhang } = orientationScores(mesh);
  const order = DIRS.map((d, k) => {
    // Integrated pegs and dovetail tongues stick out of the +side face of the lower cell: never put that face down.
    const pegged = (params.connector.type === 'pegs' || params.connector.type === 'dovetail') && d.side > 0 && connectors.some((c) => c.axis === d.axis && sameCell(c.lo, cell));
    const keepUp = !params.orient && !(d.axis === 2 && d.side === -1);
    return { d, score: contact[k] - overhang[k] + (k === 0 ? 1e-3 : 0), skip: pegged || keepUp };
  })
    .filter((o) => !o.skip)
    .sort((x, y) => y.score - x.score);
  const strict = params.bed.map((b) => b - params.margin) as Vec3;
  for (const box of [strict, params.bed]) {
    for (const { d } of order) {
      let best: { R: Mat3; dims: Vec3 } | null = null;
      for (const R of AXIS_ROTATIONS) {
        if (R[6 + d.axis] !== -d.side) continue; // must map d to -Z
        const dims = [0, 1, 2].map((r) => Math.abs(R[r * 3]) * size[0] + Math.abs(R[r * 3 + 1]) * size[1] + Math.abs(R[r * 3 + 2]) * size[2]) as Vec3;
        if (dims[0] > box[0] + 1e-6 || dims[1] > box[1] + 1e-6 || dims[2] > box[2] + 1e-6) continue;
        best = { R, dims };
        break;
      }
      if (best) return { rotation: best.R, dims: best.dims, fits: true, downFace: (d.side > 0 ? '+' : '-') + AXIS_NAMES[d.axis] };
    }
  }
  if (!params.orient) return choosePlacement(mesh, cell, size, { ...params, orient: true }, connectors);
  return { rotation: AXIS_ROTATIONS[0], dims: size, fits: false, downFace: null };
}

/** A pin lying along X with a small flat underneath so it prints without supports. */
function pinMesh(wasm: ManifoldToplevel, d: number, length: number, scope: Scope, shape?: ConnectorShape): MeshData {
  if (isShaped(shape)) return extractMesh(shapedPin(wasm, shape, d, length, (x) => scope.keep(x)));
  const { Manifold } = wasm;
  const r = d / 2;
  const ch = Math.min(0.5, r * 0.3);
  const body = scope.keep(Manifold.cylinder(length - 2 * ch, r, r, SEGMENTS).translate([0, 0, ch]));
  const bottom = scope.keep(Manifold.cylinder(ch, r - ch, r, SEGMENTS));
  const top = scope.keep(Manifold.cylinder(ch, r, r - ch, SEGMENTS).translate([0, 0, length - ch]));
  const pin = scope.keep(Manifold.union([body, bottom, top]));
  const lying = scope.keep(pin.rotate([0, 90, 0]));
  const flat = scope.keep(lying.trimByPlane([0, 0, 1], -r + Math.max(0.3, 0.12 * d)));
  const bb = flat.boundingBox();
  const placed = scope.keep(flat.translate([-bb.min[0], -bb.min[1], -bb.min[2]]));
  return extractMesh(placed);
}

/** Pin hole through both sides of the cut, with a small chamfer at the mouth on each side. */
function pinHole(wasm: ManifoldToplevel, c: Connector, clearance: number): Manifold {
  if (isShaped(c.shape)) {
    const k = (c.diameter / 2 + clearance + CHAMFER) / (c.diameter / 2 + clearance);
    const parts = [
      shapedPrism(wasm, c.shape, c.diameter, clearance, c.axis, c.u, c.v, c.at - c.depthNeg, c.at + c.depthPos),
      shapedPrism(wasm, c.shape, c.diameter, clearance, c.axis, c.u, c.v, c.at - CHAMFER, c.at, 1, k),
      shapedPrism(wasm, c.shape, c.diameter, clearance, c.axis, c.u, c.v, c.at, c.at + CHAMFER, k, 1),
    ];
    const out = wasm.Manifold.union(parts);
    for (const p of parts) p.delete();
    return out;
  }
  const r = c.diameter / 2 + clearance;
  const bore = axialCylinder(wasm, c.axis, c.u, c.v, c.at - c.depthNeg, c.at + c.depthPos, r);
  const lower = axialCylinder(wasm, c.axis, c.u, c.v, c.at - CHAMFER, c.at, r, r + CHAMFER);
  const upper = axialCylinder(wasm, c.axis, c.u, c.v, c.at, c.at + CHAMFER, r + CHAMFER, r);
  const out = wasm.Manifold.union([bore, lower, upper]);
  bore.delete();
  lower.delete();
  upper.delete();
  return out;
}

// 7-segment glyphs on a 4 x 7 grid, stroke width 1: [x0, y0, x1, y1] per segment.
const SEGMENTS_7: Record<string, [number, number, number, number]> = {
  a: [0, 6, 4, 7], b: [3, 3.5, 4, 7], c: [3, 0, 4, 3.5], d: [0, 0, 4, 1], e: [0, 0, 1, 3.5], f: [0, 3.5, 1, 7], g: [0, 3, 4, 4],
};
const GLYPHS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', P: 'abefg',
};

/** Text as a CrossSection of height h, centred on the origin. Returns its width too. */
export function textSection(wasm: ManifoldToplevel, text: string, h: number): { cs: CrossSection; width: number } {
  const unit = h / 7;
  const rects: CrossSection[] = [];
  let x = 0;
  for (const ch of text) {
    for (const seg of GLYPHS[ch] ?? '') {
      const [x0, y0, x1, y1] = SEGMENTS_7[seg];
      const sq = wasm.CrossSection.square([(x1 - x0) * unit, (y1 - y0) * unit]);
      rects.push(sq.translate([(x + x0) * unit, y0 * unit]));
      sq.delete();
    }
    x += 5.5;
  }
  const width = (x - 1.5) * unit;
  const all = wasm.CrossSection.union(rects);
  for (const r of rects) r.delete();
  const cs = all.translate([-width / 2, -h / 2]);
  all.delete();
  return { cs, width };
}

/**
 * Engraves the part ID into up to two cut faces (largest first). Tries several text sizes and a
 * 90° turn for narrow walls; the text must fit entirely inside the face and clear connector holes.
 */
function engraveLabel(
  wasm: ManifoldToplevel, m: Manifold, id: string, cell: Vec3, cutFaces: CutFace[], connectors: Connector[], pegs: boolean, scope: Scope, dovetail = false,
): Manifold | null {
  const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
  /** Dovetails on a face (either side): the label keeps clear of their tongue or groove. */
  const tailsOn = (a: Axis, plane: number, lowerOnly: boolean) =>
    dovetail ? connectors.filter((c) => c.dovetail && c.axis === a && Math.abs(c.at - plane) < 1e-6 && (sameCell(c.lo, cell) || (!lowerOnly && sameCell(c.hi, cell)))) : [];
  const bb = m.boundingBox();
  const faces: { a: Axis; side: 1 | -1; plane: number; cs: CrossSection; area: number }[] = [];
  for (const { a, side, plane } of cutFaces) {
    {
      const touches = side < 0 ? bb.min[a] <= plane + 0.01 : bb.max[a] >= plane - 0.01;
      let crosses = side < 0 ? bb.min[a] < plane - 0.05 : bb.max[a] > plane + 0.05;
      if (crosses && pegs && side > 0) {
        // Only the pegs stick out past this face? Then it is still a flat face around them.
        const own = connectors.filter((c) => c.axis === a && Math.abs(c.at - plane) < 1e-6 && sameCell(c.lo, cell));
        if (own.length) {
          const tt = m.transform(cycMat(a));
          const out = tt.slice(plane + 0.3);
          const pegArea = own.reduce((s, c) => s + Math.PI * (c.diameter / 2) ** 2, 0);
          crosses = out.area() > pegArea * 1.3 + 0.5;
          out.delete();
          tt.delete();
        }
      }
      if (crosses && side > 0 && tailsOn(a, plane, true).length) {
        // Only the tongues stick out past this face? Then it is still a flat face beside them.
        const tt = m.transform(cycMat(a));
        const out = keep(tt.slice(plane + 0.3));
        tt.delete();
        const zones = keep(wasm.CrossSection.union(tailsOn(a, plane, true).map((c) => dovetailKeepOut(wasm, c, keep))));
        crosses = keep(out.subtract(zones)).area() > 0.5;
      }
      if (!touches || crosses) continue;
      const t = m.transform(cycMat(a));
      const cs = scope.keep(t.slice(plane - side * 0.05));
      t.delete();
      const area = cs.area();
      if (area > 15) faces.push({ a, side, plane, cs, area });
    }
  }
  faces.sort((x, y) => y.area - x.area);
  const cuts: Manifold[] = [];
  for (const f of faces) {
    if (cuts.length >= 2) break;
    const holes = connectors
      .filter((c) => !c.dovetail && c.axis === f.a && Math.abs(c.at - f.plane) < 1e-6 && (sameCell(c.lo, cell) || sameCell(c.hi, cell)))
      .map((c) => ({ u: c.u, v: c.v, r: (c.shape === 'hex' ? shapeRadius('hex', c.diameter) : c.diameter / 2) + 1.2 }));
    let inner = scope.keep(f.cs.offset(-0.8, 'Round', 2, 16));
    const tails = tailsOn(f.a, f.plane, false);
    if (tails.length) inner = keep(inner.subtract(keep(wasm.CrossSection.union(tails.map((c) => dovetailKeepOut(wasm, c, keep))))));
    if (inner.isEmpty()) continue;
    const b = f.cs.bounds();
    const span = Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]);
    const heights = [...new Set([Math.min(10, Math.max(4, span * 0.18)), 6, 4.5, 3.2].map((h) => Math.round(h * 10) / 10))].sort((x, y) => y - x);
    let placed: CrossSection | null = null;
    search: for (const h of heights) {
      const text = textSection(wasm, id, h);
      scope.keep(text.cs);
      for (const turn of [0, 90]) {
        const shaped = turn ? scope.keep(text.cs.rotate(90)) : text.cs;
        const tw = turn ? h : text.width, th = turn ? text.width : h;
        const room = scope.keep(inner.offset(-Math.min(tw, th) / 2, 'Round', 2, 16));
        if (room.isEmpty()) continue;
        const rb = room.bounds();
        const polys = room.toPolygons() as Pt[][];
        const step = Math.max(0.4, Math.hypot(rb.max[0] - rb.min[0], rb.max[1] - rb.min[1]) / 32);
        const cands: { p: Pt; score: number }[] = [];
        const consider = (p: Pt) => {
          let clear = Infinity;
          for (const hole of holes) {
            // Distance from the hole centre to the text rectangle, minus the hole radius.
            const dx = Math.max(Math.abs(p[0] - hole.u) - tw / 2, 0), dy = Math.max(Math.abs(p[1] - hole.v) - th / 2, 0);
            clear = Math.min(clear, Math.hypot(dx, dy) - hole.r);
          }
          if (clear < 0.4) return;
          cands.push({ p, score: Math.min(clear, 15) + 0.3 * edgeDistance(polys, p[0], p[1]) });
        };
        for (let x = rb.min[0] + step / 2; x < rb.max[0]; x += step)
          for (let y = rb.min[1] + step / 2; y < rb.max[1]; y += step) if (insideEvenOdd(polys, x, y)) consider([x, y]);
        for (const poly of polys) for (let k = 0; k < poly.length; k += Math.max(1, Math.floor(poly.length / 40))) consider(poly[k]);
        cands.sort((x, y) => y.score - x.score);
        const textArea = shaped.area();
        for (const c of cands.slice(0, 24)) {
          const moved = scope.keep(shaped.translate(c.p));
          const outside = scope.keep(moved.subtract(inner));
          if (outside.area() <= textArea * 0.002) {
            placed = moved;
            break search;
          }
        }
      }
    }
    if (!placed) continue;
    // Readable from outside the face: mirror when the outward normal is -axis.
    const oriented = f.side < 0 ? scope.keep(placed.mirror([1, 0])) : placed;
    const solid = scope.keep(oriented.extrude(LABEL_DEPTH + 0.05));
    const w0 = f.side > 0 ? f.plane - LABEL_DEPTH : f.plane - 0.05;
    cuts.push(scope.keep(scope.keep(solid.translate([0, 0, w0])).transform(invCycMat(f.a))));
  }
  if (!cuts.length) return null;
  return scope.keep(m.subtract(scope.keep(wasm.Manifold.union(cuts))));
}

/** Three small blocks (tighter / chosen / looser clearance, marked 1-2-3) and one test pin. */
function fitCoupon(wasm: ManifoldToplevel, conn: ConnectorOptions, d: number, scope: Scope): MeshData {
  const { Manifold } = wasm;
  const magnets = conn.type === 'magnets';
  const depth = magnets ? conn.depth + MAGNET_EXTRA : Math.min(conn.depth, 10);
  const side = d + 8;
  const blocks: Manifold[] = [];
  const shape = !magnets && isShaped(conn.shape) ? conn.shape : undefined;
  [-0.05, 0, 0.05].forEach((delta, i) => {
    const r = d / 2 + Math.max(0, conn.clearance + delta);
    const block = scope.keep(Manifold.cube([side, side, depth + 2]));
    const g = r - d / 2;
    const hole = shape
      ? scope.keep(shapedPrism(wasm, shape, d, g, 2, side / 2, side / 2, 1.01, depth + 2.01))
      : scope.keep(Manifold.cylinder(depth + 1, r, r, SEGMENTS).translate([side / 2, side / 2, 1.01]));
    const mouth = shape
      ? scope.keep(shapedPrism(wasm, shape, d, g, 2, side / 2, side / 2, depth + 2 - CHAMFER + 0.001, depth + 2.001, 1, (r + CHAMFER) / r))
      : scope.keep(Manifold.cylinder(CHAMFER, r, r + CHAMFER, SEGMENTS).translate([side / 2, side / 2, depth + 2 - CHAMFER + 0.001]));
    let b = scope.keep(block.subtract(scope.keep(hole.add(mouth))));
    // Mark the block number on its front face (y = 0).
    const text = textSection(wasm, String(i + 1), Math.min(5, depth));
    scope.keep(text.cs);
    const mark = scope.keep(scope.keep(text.cs.extrude(LABEL_DEPTH + 0.05)).rotate([90, 0, 0]).translate([side / 2, LABEL_DEPTH, (depth + 2) / 2]));
    b = scope.keep(b.subtract(mark));
    blocks.push(scope.keep(b.translate([i * (side + 4), 0, 0])));
  });
  const body = extractMesh(scope.keep(Manifold.union(blocks)));
  if (magnets) return body;
  const pin = pinMesh(wasm, d, Math.max(d, 2 * depth - 2 * PIN_END_GAP), scope, shape);
  const nv = body.positions.length / 3;
  const positions = new Float32Array(body.positions.length + pin.positions.length);
  positions.set(body.positions);
  for (let k = 0; k < pin.positions.length; k += 3) {
    positions[body.positions.length + k] = pin.positions[k];
    positions[body.positions.length + k + 1] = pin.positions[k + 1] + side + 4;
    positions[body.positions.length + k + 2] = pin.positions[k + 2];
  }
  const indices = new Uint32Array(body.indices.length + pin.indices.length);
  indices.set(body.indices);
  for (let k = 0; k < pin.indices.length; k++) indices[body.indices.length + k] = pin.indices[k] + nv;
  return { positions, indices };
}

/**
 * Dovetail fit test: three blocks with the groove at tighter / chosen / looser clearance (marked 1-2-3), grooves open
 * on top, and one plate carrying a tongue of the same size, to slide into each.
 */
function dovetailCoupon(wasm: ManifoldToplevel, conn: ConnectorOptions, first: Connector, scope: Scope): MeshData {
  const { Manifold } = wasm;
  const b = Math.min(first.dovetail?.width ?? 8, 12);
  const h = Math.min(first.dovetail?.height ?? 4, 6);
  const bt = b + 2 * h * DOVETAIL_TAN;
  const L = 16, W = Math.round(bt + 2 * conn.clearance + 12), H = h + conn.clearance + 4;
  const parts: Manifold[] = [];
  [-0.05, 0, 0.05].forEach((delta, i) => {
    const c = Math.max(0, conn.clearance + delta);
    const block = scope.keep(Manifold.cube([L, W, H]));
    // Groove along X, open on the top face: local (x, y, z) -> (x, W/2 - y, H - z).
    const groove = scope.keep(scope.keep(dovetailProfile(wasm, 0, b, h, c, true)).extrude(L + 2));
    const placed = scope.keep(groove.transform([0, -1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, -1, W / 2, H, 1]));
    let blk = scope.keep(block.subtract(placed));
    const text = textSection(wasm, String(i + 1), Math.min(5, H - 2));
    scope.keep(text.cs);
    const mark = scope.keep(scope.keep(text.cs.extrude(LABEL_DEPTH + 0.05)).rotate([90, 0, 0]).translate([L / 2, LABEL_DEPTH, H / 2]));
    blk = scope.keep(blk.subtract(mark));
    parts.push(scope.keep(blk.translate([i * (L + 4), 0, 0])));
  });
  // The tongue, on a 3 mm plate: (P, Q, R) -> (R, P + W/2, Q + 3).
  const base = scope.keep(Manifold.cube([L, W, 3]));
  const tongue = scope.keep(scope.keep(scope.keep(dovetailProfile(wasm, 0, b, h, 0, false)).extrude(L)).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, W / 2, 3, 1]));
  parts.push(scope.keep(scope.keep(base.add(tongue)).translate([0, W + 4, 0])));
  return extractMesh(scope.keep(Manifold.union(parts)));
}

/**
 * Re-attaches crumbs that a cut sliced off thin features (spire tips, poles, wall ends) to the
 * neighbouring part they were connected to, when the merged part still fits the printer.
 * Returns how many fragments were merged; `raw` is updated in place.
 */
function mergeFragments<T extends { m: Manifold; cell: Vec3; volume: number }>(
  wasm: ManifoldToplevel, raw: T[], params: SplitParams, scope: Scope, natural = false, onMerge?: (fragment: T, into: T) => void,
  locked?: (fragment: T, into: T) => boolean,
): number {
  if (raw.length < 2) return 0;
  const avg = raw.reduce((s, r) => s + r.volume, 0) / raw.length;
  const limit = Math.max(20, 0.02 * avg);
  const box = (m: Manifold) => m.boundingBox();
  const fits = (m: Manifold) => {
    const b = box(m);
    const dims = [0, 1, 2].map((i) => b.max[i] - b.min[i]) as Vec3;
    const eff = params.bed.map((v) => v - params.margin) as Vec3;
    if (!params.orient) return dims[0] <= eff[0] && dims[1] <= eff[1] && dims[2] <= eff[2];
    const d = [...dims].sort((x, y) => x - y), e = [...eff].sort((x, y) => x - y);
    return d[0] <= e[0] && d[1] <= e[1] && d[2] <= e[2];
  };
  const touching = (a: { min: number[]; max: number[] }, b: { min: number[]; max: number[] }) =>
    [0, 1, 2].every((i) => a.min[i] <= b.max[i] + 0.05 && b.min[i] <= a.max[i] + 0.05);
  const fragments = raw.filter((r) => r.volume < limit).sort((x, y) => x.volume - y.volume);
  const absorbed = new Set<(typeof raw)[number]>();
  for (const f of fragments) {
    const fb = box(f.m);
    const neighbours = raw
      .filter((r) => r !== f && !absorbed.has(r) && r.volume >= f.volume)
      // Grid: only the next cell over. Natural split: any piece it touches (pieces have no grid position).
      .filter((r) => natural || Math.abs(r.cell[0] - f.cell[0]) + Math.abs(r.cell[1] - f.cell[1]) + Math.abs(r.cell[2] - f.cell[2]) === 1)
      .filter((r) => touching(fb, box(r.m)) && !locked?.(f, r))
      .sort((x, y) => y.volume - x.volume);
    for (const n of neighbours) {
      const u = scope.keep(n.m.add(f.m));
      const comps = u.decompose();
      const single = comps.length === 1;
      for (const c of comps) c.delete();
      if (!single || !fits(u)) continue;
      n.m = u;
      n.volume += f.volume;
      absorbed.add(f);
      onMerge?.(f, n);
      break;
    }
  }
  if (!absorbed.size) return 0;
  const kept = raw.filter((r) => !absorbed.has(r));
  raw.length = 0;
  raw.push(...kept);
  return absorbed.size;
}
