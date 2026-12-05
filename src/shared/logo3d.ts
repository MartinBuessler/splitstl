// Logo or drawing → printable 3D: colour relief / sign, cookie cutter and rubber-stamp style stamp.
// Pure geometry on manifold-3d (browser and Node). Input is vector polygons in px (y down), usually from
// src/client/tools/vectorize.ts (VTracer); the SVG parsing and stacking helpers used there live here so Node can test them.
// Every output body is a closed manifold triangle soup in mm, Z up, resting on z = 0 in its print orientation.
import type { CrossSection, FillRule, Manifold, ManifoldToplevel, Rect } from 'manifold-3d';

export type Pt = [number, number];
export type Ring = Pt[];
export type Size3 = [number, number, number];

/** One colour of a vectorized image: outer rings and holes in px (y down). Rings of a layer never overlap each other. */
export interface VectorLayer {
  color: string;
  polygons: Ring[];
  /** Covered area in px². */
  area?: number;
}

/** One path of a traced SVG, in paint order (later paths cover earlier ones). */
export interface TracedShape {
  color: string;
  rings: Ring[];
}

/** A closed body: triangle soup (x, y, z per vertex, 3 vertices per triangle), as used by writers.ts and MiniViewer. */
export interface Body {
  name: string;
  color: string;
  mesh: Float32Array;
}

export class Logo3DError extends Error {}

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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Signed shoelace area (positive = counter-clockwise with y up). */
export function ringArea(r: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}

export function normColor(c: string): string {
  let s = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// SVG (VTracer output) → rings

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

function cubicTo(out: Pt[], x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, tol: number) {
  // Wang's formula: segments needed so the polyline stays within `tol` of the curve.
  const ax = Math.abs(x0 - 2 * x1 + x2), ay = Math.abs(y0 - 2 * y1 + y2);
  const bx = Math.abs(x1 - 2 * x2 + x3), by = Math.abs(y1 - 2 * y2 + y3);
  const m = Math.hypot(Math.max(ax, bx), Math.max(ay, by));
  const n = clamp(Math.ceil(Math.sqrt((0.75 * m) / tol)), 1, 64);
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push([a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3]);
  }
}

function quadTo(out: Pt[], x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, tol: number) {
  const m = Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2);
  const n = clamp(Math.ceil(Math.sqrt((0.25 * m) / tol)), 1, 64);
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    out.push([u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2]);
  }
}

function tidyRing(r: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-9 || Math.abs(q[1] - p[1]) > 1e-9) out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-9 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-9) out.pop();
  return out;
}

/** SVG path data → closed rings (curves flattened to within `tol`), offset by (ox, oy). Arcs are replaced by chords. */
export function pathRings(d: string, tol = 0.25, ox = 0, oy = 0): Ring[] {
  const tk = d.match(TOKEN) ?? [];
  const rings: Ring[] = [];
  let ring: Pt[] = [];
  let i = 0, cmd = '', prev = '';
  let x = 0, y = 0, sx = 0, sy = 0, qx = 0, qy = 0; // qx, qy: last control point (for S / T)
  const isCmd = (s: string) => s.length === 1 && /[A-Za-z]/.test(s);
  const num = () => {
    const v = parseFloat(tk[i++]);
    if (!Number.isFinite(v)) throw new Logo3DError('bad_svg');
    return v;
  };
  const flush = () => {
    const r = tidyRing(ring);
    if (r.length >= 3) rings.push(r.map(([px, py]) => [px + ox, py + oy] as Pt));
    ring = [];
  };
  while (i < tk.length) {
    if (isCmd(tk[i])) cmd = tk[i++];
    else if (!cmd) {
      i++;
      continue;
    }
    const rel = cmd >= 'a';
    const C = cmd.toUpperCase();
    const bx = rel ? x : 0, by = rel ? y : 0;
    if (C === 'Z') {
      flush();
      x = sx;
      y = sy;
      prev = 'Z';
      cmd = '';
      continue;
    }
    if (i >= tk.length || isCmd(tk[i])) {
      // A command without its numbers: ignore it.
      continue;
    }
    switch (C) {
      case 'M':
        flush();
        x = sx = num() + bx;
        y = sy = num() + by;
        ring.push([x, y]);
        cmd = rel ? 'l' : 'L';
        break;
      case 'L':
        x = num() + bx;
        y = num() + by;
        ring.push([x, y]);
        break;
      case 'H':
        x = num() + bx;
        ring.push([x, y]);
        break;
      case 'V':
        y = num() + by;
        ring.push([x, y]);
        break;
      case 'C': {
        const x1 = num() + bx, y1 = num() + by, x2 = num() + bx, y2 = num() + by, x3 = num() + bx, y3 = num() + by;
        if (!ring.length) ring.push([x, y]);
        cubicTo(ring, x, y, x1, y1, x2, y2, x3, y3, tol);
        qx = x2;
        qy = y2;
        x = x3;
        y = y3;
        break;
      }
      case 'S': {
        const x1 = prev === 'C' || prev === 'S' ? 2 * x - qx : x, y1 = prev === 'C' || prev === 'S' ? 2 * y - qy : y;
        const x2 = num() + bx, y2 = num() + by, x3 = num() + bx, y3 = num() + by;
        if (!ring.length) ring.push([x, y]);
        cubicTo(ring, x, y, x1, y1, x2, y2, x3, y3, tol);
        qx = x2;
        qy = y2;
        x = x3;
        y = y3;
        break;
      }
      case 'Q': {
        const x1 = num() + bx, y1 = num() + by, x2 = num() + bx, y2 = num() + by;
        if (!ring.length) ring.push([x, y]);
        quadTo(ring, x, y, x1, y1, x2, y2, tol);
        qx = x1;
        qy = y1;
        x = x2;
        y = y2;
        break;
      }
      case 'T': {
        const x1 = prev === 'Q' || prev === 'T' ? 2 * x - qx : x, y1 = prev === 'Q' || prev === 'T' ? 2 * y - qy : y;
        const x2 = num() + bx, y2 = num() + by;
        if (!ring.length) ring.push([x, y]);
        quadTo(ring, x, y, x1, y1, x2, y2, tol);
        qx = x1;
        qy = y1;
        x = x2;
        y = y2;
        break;
      }
      case 'A': {
        i += 5; // rx ry rotation large-arc sweep: VTracer never writes arcs, keep the chord.
        x = num() + bx;
        y = num() + by;
        ring.push([x, y]);
        break;
      }
      default:
        i++;
    }
    prev = C;
  }
  flush();
  return rings;
}

/** Every filled <path> of an SVG string (VTracer output), in paint order, with curves flattened to within `tol` px. */
export function parseSvgShapes(svg: string, tol = 0.25): TracedShape[] {
  const out: TracedShape[] = [];
  for (const m of svg.matchAll(/<path\b[^>]*>/g)) {
    const tag = m[0];
    const d = /\sd="([^"]*)"/.exec(tag)?.[1];
    const fill = /\sfill="([^"]*)"/.exec(tag)?.[1] ?? '#000000';
    if (!d || fill === 'none') continue;
    const tr = /\stransform="translate\(\s*([-+\d.eE]+)[\s,]*([-+\d.eE]*)\s*\)"/.exec(tag);
    const rings = pathRings(d, tol, tr ? parseFloat(tr[1]) : 0, tr && tr[2] ? parseFloat(tr[2]) : 0);
    if (rings.length) out.push({ color: normColor(fill), rings });
  }
  return out;
}

const overlaps = (a: Rect, b: Rect) => a.min[0] <= b.max[0] && b.min[0] <= a.max[0] && a.min[1] <= b.max[1] && b.min[1] <= a.max[1];

/**
 * Stacked shapes (each path painted over the previous ones) → the visible region of each colour, merged per colour,
 * as non-overlapping layers that share their borders exactly. The background colour is dropped (it acts as holes).
 * Layers come in paint order of their first path (large, underlying shapes first). Rings below `minAreaPx` are dropped.
 */
export function resolveStack(wasm: ManifoldToplevel, shapes: TracedShape[], opts: { background?: string | null; minAreaPx?: number } = {}): VectorLayer[] {
  const bg = opts.background ? normColor(opts.background) : null;
  const minArea = opts.minAreaPx ?? 4;
  const scope = new Scope();
  try {
    const { CrossSection } = wasm;
    const items = shapes
      .map((s, i) => {
        // Rings of one path: outer contours and their holes (any orientation), hence even-odd.
        const cs = scope.keep(new CrossSection(s.rings, 'EvenOdd'));
        return { i, color: normColor(s.color), cs, b: cs.bounds() };
      })
      .filter((it) => !it.cs.isEmpty());
    const byColor = new Map<string, { first: number; parts: CrossSection[] }>();
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (it.color === bg) continue;
      // Shapes of the same colour above do not change this colour's union, so only other colours cut.
      const covers: CrossSection[] = [];
      for (let j = k + 1; j < items.length; j++) if (items[j].color !== it.color && overlaps(it.b, items[j].b)) covers.push(items[j].cs);
      let vis = it.cs;
      if (covers.length) vis = scope.keep(it.cs.subtract(covers.length === 1 ? covers[0] : scope.keep(CrossSection.union(covers))));
      if (vis.isEmpty()) continue;
      let e = byColor.get(it.color);
      if (!e) byColor.set(it.color, (e = { first: it.i, parts: [] }));
      e.first = Math.min(e.first, it.i);
      e.parts.push(vis);
    }
    const layers: VectorLayer[] = [];
    for (const [color, e] of [...byColor.entries()].sort((a, b) => a[1].first - b[1].first)) {
      const u = e.parts.length === 1 ? e.parts[0] : scope.keep(CrossSection.union(e.parts));
      const polygons = (u.toPolygons() as Ring[]).filter((r) => Math.abs(ringArea(r)) >= minArea);
      const area = Math.abs(polygons.reduce((s, r) => s + ringArea(r), 0));
      if (polygons.length && area >= minArea) layers.push({ color, polygons, area });
    }
    return layers;
  } finally {
    scope.free();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Shared preparation

function fillRuleOf(rings: Ring[]): FillRule {
  // Opposite orientations mean "outer + holes" by winding (and overlapping outers union); otherwise nesting decides.
  let pos = false, neg = false;
  for (const r of rings) {
    const a = ringArea(r);
    if (a > 0) pos = true;
    else if (a < 0) neg = true;
  }
  return pos && neg ? 'NonZero' : 'EvenOdd';
}

/** Drops islands and fills holes smaller than `minArea`. */
function dropSmall(wasm: ManifoldToplevel, scope: Scope, cs: CrossSection, minArea: number): CrossSection {
  const polys = cs.toPolygons() as Ring[];
  const keep = polys.filter((p) => Math.abs(ringArea(p)) >= minArea);
  if (keep.length === polys.length) return cs;
  return scope.keep(new wasm.CrossSection(keep, 'NonZero'));
}

/** Morphological opening: removes parts thinner than 2·r and rounds convex corners. */
function opening(scope: Scope, cs: CrossSection, r: number, seg = 24): CrossSection {
  if (r <= 0 || cs.isEmpty()) return cs;
  return scope.keep(scope.keep(cs.offset(-r, 'Round', 2, seg)).offset(r, 'Round', 2, seg));
}

/** Morphological closing: fills gaps narrower than 2·r and rounds concave corners. */
function closing(scope: Scope, cs: CrossSection, r: number, seg = 24): CrossSection {
  if (r <= 0 || cs.isEmpty()) return cs;
  return scope.keep(scope.keep(cs.offset(r, 'Round', 2, seg)).offset(-r, 'Round', 2, seg));
}

/**
 * Contours of one region touching each other (at a point or along a µm-long edge: two corners, a hole meeting the
 * outline, tangent curves) would make walls share an edge once written to STL. A tiny closing joins tangent contacts
 * with a neck, the opening then separates corner contacts. The final 2 µm simplification drops the sub-micron edges
 * Clipper leaves, which float32 STL coordinates would collapse into degenerate, shared edges.
 */
function unpinch(scope: Scope, cs: CrossSection): CrossSection {
  return scope.keep(opening(scope, closing(scope, cs, 0.01, 8), 0.01, 8).simplify(0.002));
}

/** True when two non-neighbouring contour points (same ring or not) are closer than float32 can tell apart. */
function hasPinch(cs: CrossSection): boolean {
  const q = 2e-5;
  const seen = new Map<string, [number, number, number]>();
  const polys = cs.toPolygons() as Ring[];
  for (let r = 0; r < polys.length; r++) {
    const n = polys[r].length;
    for (let i = 0; i < n; i++) {
      const kx = Math.round(polys[r][i][0] / q), ky = Math.round(polys[r][i][1] / q);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const o = seen.get(kx + dx + ',' + (ky + dy));
          if (!o) continue;
          const gap = Math.abs(o[1] - i);
          if (o[0] !== r || (gap > 1 && gap < o[2] - 1)) return true;
        }
      seen.set(kx + ',' + ky, [r, i, n]);
    }
  }
  return false;
}

/** Keeps only the outline of every island (holes filled). */
function fillHoles(wasm: ManifoldToplevel, scope: Scope, cs: CrossSection): CrossSection {
  const outers: Ring[] = [];
  for (const comp of cs.decompose()) {
    scope.keep(comp);
    let best: Ring | null = null, bestA = 0;
    for (const r of comp.toPolygons() as Ring[]) {
      const a = Math.abs(ringArea(r));
      if (a > bestA) {
        bestA = a;
        best = r;
      }
    }
    if (best) outers.push(ringArea(best) < 0 ? best.slice().reverse() : best);
  }
  return scope.keep(new wasm.CrossSection(outers, 'NonZero'));
}

function roundedRect(wasm: ManifoldToplevel, scope: Scope, w: number, h: number, r: number): CrossSection {
  r = clamp(r, 0, Math.min(w, h) / 2 - 0.01);
  const core = scope.keep(wasm.CrossSection.square([w - 2 * r, h - 2 * r], true));
  return r > 0 ? scope.keep(core.offset(r, 'Round', 2, 48)) : core;
}

interface Prepared {
  secs: CrossSection[];
  colors: string[];
  /** Union of every layer. */
  all: CrossSection;
  width: number;
  height: number;
}

/**
 * Layers in px (y down) → cleaned, non-overlapping CrossSections in mm (y up), centred on the origin, whose union is
 * exactly `designWidth` wide. Later layers win where layers overlap.
 */
function prepare(
  wasm: ManifoldToplevel, scope: Scope, layers: VectorLayer[], designWidth: number,
  o: { minFeatureMm: number; minAreaMm2: number; mirror?: boolean },
): Prepared {
  const { CrossSection } = wasm;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of layers)
    for (const r of l.polygons)
      for (const [x, y] of r) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Logo3DError('bad_polygons');
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (!(x1 > x0 && y1 > y0) || !(designWidth > 1)) throw new Logo3DError('empty_logo');
  const s = designWidth / (x1 - x0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const minArea = Math.max(1e-4, o.minAreaMm2);
  let secs: CrossSection[] = [];
  const colors: string[] = [];
  for (const l of layers) {
    const rings = l.polygons.filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => [(x - cx) * s, (cy - y) * s] as Pt));
    if (!rings.length) continue;
    // 15 µm simplification first: far below what prints, and it keeps the offsets below fast on noisy tracings.
    let cs = scope.keep(scope.keep(new CrossSection(rings, fillRuleOf(rings))).simplify(0.015));
    cs = opening(scope, cs, o.minFeatureMm / 2, 16);
    cs = dropSmall(wasm, scope, cs, minArea);
    if (cs.isEmpty()) continue;
    secs.push(cs);
    colors.push(normColor(l.color));
  }
  if (!secs.length) throw new Logo3DError('empty_logo');
  // The union comes from the cleaned layers themselves, so it has no hairline cracks along colour borders.
  let all = secs.length === 1 ? secs[0] : scope.keep(CrossSection.union(secs));
  // No overlaps: each layer loses what the layers above it cover (slivers left by that cut are removed, then the
  // cut is applied again so the sliver clean-up cannot creep back under a neighbour).
  if (secs.length > 1) {
    let above = secs[secs.length - 1];
    for (let i = secs.length - 2; i >= 0; i--) {
      const own = secs[i];
      let cut = opening(scope, scope.keep(own.subtract(above)), 0.03, 12);
      cut = scope.keep(cut.subtract(above));
      secs[i] = dropSmall(wasm, scope, cut, minArea);
      if (i > 0) above = scope.keep(above.add(own));
    }
  }
  // Sub-micron edges and contours touching each other would give degenerate or shared edges once written to STL
  // (float32). Only layers that have such contacts are unpinched, so shared colour borders normally stay exact.
  const finish = (c: CrossSection) => {
    const r = scope.keep(c.simplify(1e-4));
    return hasPinch(r) ? unpinch(scope, r) : r;
  };
  secs = secs.map(finish);
  all = finish(all);
  const keep = secs.map((c) => !c.isEmpty());
  secs = secs.filter((_, i) => keep[i]);
  const cols = colors.filter((_, i) => keep[i]);
  if (!secs.length) throw new Logo3DError('empty_logo');
  // Cleaning moved the extremes a little: rescale so the union is exactly designWidth wide, centred.
  const b = all.bounds();
  const f = designWidth / (b.max[0] - b.min[0]);
  const t: [number, number] = [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2];
  const fix = (c: CrossSection) => {
    let r = scope.keep(c.translate(t).scale(f));
    if (o.mirror) r = scope.keep(r.mirror([1, 0]));
    return r;
  };
  secs = secs.map(fix);
  all = fix(all);
  const nb = all.bounds();
  return { secs, colors: cols, all, width: nb.max[0] - nb.min[0], height: nb.max[1] - nb.min[1] };
}

function soupOf(m: Manifold): Float32Array {
  const mesh = m.getMesh();
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) {
    const v = tv[i] * np;
    out[i * 3] = vp[v];
    out[i * 3 + 1] = vp[v + 1];
    out[i * 3 + 2] = vp[v + 2];
  }
  return out;
}

function checked(m: Manifold, what: string): Manifold {
  if (m.status() !== 'NoError' || m.isEmpty()) throw new Logo3DError(`${what}_failed`);
  return m;
}

function sizeOf(m: Manifold): Size3 {
  const b = m.boundingBox();
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

// ---------------------------------------------------------------------------------------------------------------
// Colour relief / sign

export interface ReliefOptions {
  /** Overall plate width in mm (X). */
  widthMm: number;
  /** Plate thickness. */
  baseMm: number;
  /** Extra height per colour: colour i (paint order) rises reliefMm + i·layerMm above the plate. 0 = all colours flush. */
  layerMm: number;
  /** Raised frame along the plate edge (plate colour), as high as the tallest colour. */
  border?: boolean;
  /** Height of the first colour above the plate (default layerMm, or 1 mm when layerMm is 0). */
  reliefMm?: number;
  /** "rect": rounded rectangle (default); "outline": the logo's silhouette grown by the margin (a cut-out sign). */
  plate?: 'rect' | 'outline';
  marginMm?: number;
  cornerMm?: number;
  borderMm?: number;
  /** Colour of the plate body (default the image background, else white). */
  plateColor?: string;
  /** Details thinner than this are removed (nozzle width, default 0.4). */
  minFeatureMm?: number;
  /** Islands and holes smaller than this are dropped (default 0.3 mm²). */
  minAreaMm2?: number;
}

/**
 * A plate with each colour raised on it. Bodies: the plate first, then one closed body per colour, touching each other
 * and the plate without overlapping (ready for a multi-colour 3MF with one object per filament).
 */
export function buildRelief(wasm: ManifoldToplevel, layers: VectorLayer[], opts: ReliefOptions): { bodies: Body[]; size: Size3 } {
  const scope = new Scope();
  try {
    const { Manifold } = wasm;
    const W = clamp(opts.widthMm, 10, 2000);
    const base = clamp(opts.baseMm, 0.4, 50);
    const step = clamp(opts.layerMm, 0, 20);
    const first = clamp(opts.reliefMm ?? (step > 0 ? step : 1), 0.2, 30);
    const borderW = opts.border ? clamp(opts.borderMm ?? 0.025 * W, 0.8, 0.2 * W) : 0;
    let margin = clamp(opts.marginMm ?? clamp(0.06 * W, 2, 8), 0, 0.3 * W);
    if (opts.border) margin = Math.max(margin, borderW + 1.5);
    const prep = prepare(wasm, scope, layers, W - 2 * margin, { minFeatureMm: opts.minFeatureMm ?? 0.4, minAreaMm2: opts.minAreaMm2 ?? 0.3 });
    let plate: CrossSection;
    if (opts.plate === 'outline') {
      plate = fillHoles(wasm, scope, scope.keep(prep.all.offset(margin, 'Round', 2, 48)));
      plate = scope.keep(plate.simplify(0.004));
    } else {
      plate = roundedRect(wasm, scope, W, prep.height + 2 * margin, opts.cornerMm ?? clamp(0.05 * W, 1, 6));
    }
    const tops = prep.secs.map((_, i) => base + first + i * step);
    const topMax = Math.max(...tops);
    let baseSolid = scope.keep(plate.extrude(base));
    if (borderW > 0) {
      // Plate and frame share the outer outline: one explicit mesh. The margin keeps the logo off the frame.
      const inside = scope.keep(scope.keep(plate.offset(-borderW, 'Round', 2, 48)).simplify(1e-4));
      let framed: Manifold | null = null;
      try {
        const rm = new RingMesh(wasm);
        const P = plate.toPolygons() as Ring[], I = inside.toPolygons() as Ring[];
        const p0 = rm.at(P, 0), pT = rm.at(P, topMax), iB = rm.at(I, base), iT = rm.at(I, topMax);
        rm.cap(p0, false);
        rm.walls(p0, pT);
        rm.cap([...pT, ...reversed(iT)], true);
        rm.walls(reversed(iB), reversed(iT));
        rm.cap(iB, true);
        framed = scope.keep(rm.build());
        if (framed.status() !== 'NoError' || !(framed.volume() > 0)) framed = null;
      } catch {
        framed = null;
      }
      if (!framed) {
        const ring = scope.keep(plate.subtract(inside));
        const frame = scope.keep(scope.keep(ring.extrude(topMax - base)).translate([0, 0, base]));
        framed = scope.keep(Manifold.union([baseSolid, frame]));
      }
      baseSolid = framed;
    }
    const bodies: Body[] = [{ name: 'plate', color: normColor(opts.plateColor ?? '#ffffff'), mesh: soupOf(checked(baseSolid, 'plate')) }];
    prep.secs.forEach((cs, i) => {
      const m = scope.keep(scope.keep(cs.extrude(tops[i] - base)).translate([0, 0, base]));
      bodies.push({ name: `colour-${i + 1}`, color: prep.colors[i], mesh: soupOf(checked(m, 'colour')) });
    });
    const b = plate.bounds();
    return { bodies, size: [b.max[0] - b.min[0], b.max[1] - b.min[1], Math.max(base, topMax)] };
  } finally {
    scope.free();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Cookie cutter

export interface CutterOptions {
  /** Overall width in mm (X), flange included. */
  widthMm: number;
  /** Total height, flange included (12–25 mm). */
  heightMm: number;
  /** Blade thickness at the cutting edge (0.6–1.2 mm). */
  bladeMm: number;
  /** Width of the flange (finger rest) around the blade. */
  flangeMm: number;
  /** Also emboss the inner lines (holes and colour borders) with ridges hanging from a top plate. */
  inner?: boolean;
  /** Blade thickness next to the flange (default max(2, blade + 0.4)). */
  wallMm?: number;
  /** Flange (and plate) thickness (default 2 mm). */
  flangeThickMm?: number;
  /** Gaps narrower than this between parts of the logo are closed (default 2.5 mm). */
  gapMm?: number;
  /** Width of the embossing ridges (default 1.2 mm). */
  lineMm?: number;
  /** Ridges stop this far from the cutting edge so they mark the dough without cutting it (default 3 mm). */
  embossInsetMm?: number;
}

function islandsOf(scope: Scope, cs: CrossSection, relMin: number, absMin: number): CrossSection[] {
  const comps = cs.decompose().map((c) => scope.keep(c));
  const maxA = Math.max(0, ...comps.map((c) => c.area()));
  return comps.filter((c) => c.area() >= Math.max(absMin, relMin * maxA));
}

/** Bars joining separate islands (minimum spanning tree on the closest outline points). */
function bridges(wasm: ManifoldToplevel, scope: Scope, islands: CrossSection[], width: number): CrossSection[] {
  const pts = islands.map((c) => {
    const all = (c.toPolygons() as Ring[]).flat();
    const stride = Math.max(1, Math.floor(all.length / 400));
    return all.filter((_, i) => i % stride === 0);
  });
  const bars: CrossSection[] = [];
  const inTree = new Set([0]);
  while (inTree.size < islands.length) {
    let best = Infinity, bp: Pt | null = null, bq: Pt | null = null, bj = -1;
    for (const i of inTree)
      for (let j = 0; j < islands.length; j++) {
        if (inTree.has(j)) continue;
        for (const p of pts[i])
          for (const q of pts[j]) {
            const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
            if (d < best) {
              best = d;
              bp = p;
              bq = q;
              bj = j;
            }
          }
      }
    if (bj < 0 || !bp || !bq) break;
    inTree.add(bj);
    const dx = bq[0] - bp[0], dy = bq[1] - bp[1], len = Math.hypot(dx, dy) || 1;
    // Extend into both islands so the bar overlaps their flanges.
    const ux = dx / len, uy = dy / len, nx = (-uy * width) / 2, ny = (ux * width) / 2, e = width;
    const a: Pt = [bp[0] - ux * e, bp[1] - uy * e], b: Pt = [bq[0] + ux * e, bq[1] + uy * e];
    bars.push(scope.keep(new wasm.CrossSection([[ [a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny] ]], 'NonZero')));
  }
  return bars;
}

/** Explicit mesh made of vertex rings at given heights: quad walls between rings and triangulated flat caps. */
class RingMesh {
  private pos: number[] = [];
  private tri: number[] = [];
  constructor(private wasm: ManifoldToplevel) {}
  /** Rings at height z, with one vertex id per point. */
  at(rings: Ring[], z: number): RingSet {
    return rings.map((pts) => {
      const ids: number[] = [];
      for (const [x, y] of pts) {
        ids.push(this.pos.length / 3);
        this.pos.push(x, y, z);
      }
      return { pts, ids };
    });
  }
  /** Walls from lower rings to upper rings (same point counts); outward for CCW rings, inward for CW ones. */
  walls(lo: RingSet, hi: RingSet) {
    lo.forEach((r, k) => {
      const a = r.ids, b = hi[k].ids, n = a.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.tri.push(a[i], a[j], b[j], a[i], b[j], b[i]);
      }
    });
  }
  /** Flat cap bounded by rings (CCW outers, CW holes), facing up or down. */
  cap(rings: RingSet, up: boolean) {
    if (!rings.length) return;
    const ids = rings.flatMap((r) => r.ids);
    for (const [a, b, c] of this.wasm.triangulate(rings.map((r) => r.pts))) {
      if (up) this.tri.push(ids[a], ids[b], ids[c]);
      else this.tri.push(ids[a], ids[c], ids[b]);
    }
  }
  build(): Manifold {
    return new this.wasm.Manifold(new this.wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(this.pos), triVerts: new Uint32Array(this.tri) }));
  }
}
type RingSet = { pts: Ring; ids: number[] }[];
const reversed = (rs: RingSet): RingSet => rs.map((r) => ({ pts: r.pts.slice().reverse(), ids: r.ids.slice().reverse() }));

/** Nearest point on the outline `rings` for points within about `reach` of it (grid of segments). */
function nearestOn(rings: Ring[], reach: number): (x: number, y: number) => Pt {
  const cell = Math.max(0.25, reach);
  const seg: number[] = [];
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) seg.push(r[j][0], r[j][1], r[i][0], r[i][1]);
  const grid = new Map<number, number[]>();
  const key = (ix: number, iy: number) => (ix + 32768) * 65536 + (iy + 32768);
  for (let s = 0; s < seg.length; s += 4) {
    const x0 = Math.floor(Math.min(seg[s], seg[s + 2]) / cell), x1 = Math.floor(Math.max(seg[s], seg[s + 2]) / cell);
    const y0 = Math.floor(Math.min(seg[s + 1], seg[s + 3]) / cell), y1 = Math.floor(Math.max(seg[s + 1], seg[s + 3]) / cell);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++) {
        const k = key(ix, iy);
        const list = grid.get(k);
        if (list) list.push(s);
        else grid.set(k, [s]);
      }
  }
  return (x, y) => {
    let best = Infinity, bx = x, by = y;
    for (let r = Math.ceil((1.5 * reach) / cell), tries = 0; tries < 6 && best === Infinity; r *= 2, tries++) {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      for (let ix = cx - r; ix <= cx + r; ix++)
        for (let iy = cy - r; iy <= cy + r; iy++) {
          const list = grid.get(key(ix, iy));
          if (!list) continue;
          for (const s of list) {
            const ax = seg[s], ay = seg[s + 1], dx = seg[s + 2] - ax, dy = seg[s + 3] - ay;
            const l2 = dx * dx + dy * dy;
            const t = l2 > 0 ? clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0;
            const px = ax + t * dx, py = ay + t * dy, d = (px - x) ** 2 + (py - y) ** 2;
            if (d < best) {
              best = d;
              bx = px;
              by = py;
            }
          }
        }
    }
    return [bx, by];
  };
}

interface CutterRegions {
  /** Flange outline (blade outline grown by the flange, plus bridges), or null without flange. */
  A: CrossSection | null;
  /** Blade outline next to the flange: S grown by the wall thickness. */
  B: CrossSection;
  /** Cookie outline (inner face of the blade). */
  S: CrossSection;
  /** Embossing ridges, or null. */
  L: CrossSection | null;
  t0: number;
  t1: number;
  flT: number;
  H: number;
  /** Top of the ridges. */
  Hr: number;
  inner: boolean;
}

/**
 * The cutter as one explicit mesh, no 3D booleans: flange (or plate), a blade whose outer face goes in a straight line
 * from `t1` above the flange to `t0` at the cutting edge (each outline point moves towards its nearest cookie-outline
 * point), and the ridges.
 */
function cutterMesh(wasm: ManifoldToplevel, g: CutterRegions): Manifold {
  const rm = new RingMesh(wasm);
  const Sr = g.S.toPolygons() as Ring[], Br = g.B.toPolygons() as Ring[];
  const near = nearestOn(Sr, g.t1);
  const Tr = Br.map((r) =>
    r.map(([x, y]): Pt => {
      const [qx, qy] = near(x, y);
      const dx = x - qx, dy = y - qy, l = Math.hypot(dx, dy);
      return l > 1e-9 ? [qx + (dx / l) * g.t0, qy + (dy / l) * g.t0] : [x, y];
    }),
  );
  const top = rm.at(Tr, g.H), sTop = rm.at(Sr, g.H);
  rm.cap([...top, ...reversed(sTop)], true); // cutting edge
  const sLow = rm.at(Sr, g.inner ? g.flT : 0);
  rm.walls(reversed(sLow), reversed(sTop)); // inner face
  const bF = rm.at(Br, g.flT);
  rm.walls(bF, top); // tapered outer face
  const lF = g.inner && g.L ? rm.at(g.L.toPolygons() as Ring[], g.flT) : [];
  const plateTop = g.inner ? [...sLow, ...reversed(lF)] : [];
  if (g.A) {
    const Ar = g.A.toPolygons() as Ring[];
    const a0 = rm.at(Ar, 0), aF = rm.at(Ar, g.flT);
    rm.walls(a0, aF);
    rm.cap(g.inner ? a0 : [...a0, ...reversed(sLow)], false);
    rm.cap([...aF, ...reversed(bF), ...plateTop], true);
  } else {
    const b0 = rm.at(Br, 0);
    rm.walls(b0, bF);
    rm.cap(g.inner ? b0 : [...b0, ...reversed(sLow)], false);
    if (plateTop.length) rm.cap(plateTop, true);
  }
  if (lF.length) {
    const lTop = rm.at(lF.map((r) => r.pts), g.Hr);
    rm.walls(lF, lTop);
    rm.cap(lTop, true);
  }
  return rm.build();
}

/** Fallback with booleans: the blade as stacked slices (steps of ≤ 0.2 mm), flange, plate and ridges unioned. */
function cutterBooleans(wasm: ManifoldToplevel, scope: Scope, g: CutterRegions): Manifold {
  const { Manifold } = wasm;
  const parts: Manifold[] = [];
  parts.push(scope.keep((g.A ?? g.B).extrude(g.flT)));
  const n = clamp(Math.ceil((g.t1 - g.t0) / 0.2) + 1, 2, 12);
  const dz = (g.H - g.flT) / n;
  for (let k = 0; k < n; k++) {
    const d = g.t1 + ((g.t0 - g.t1) * k) / (n - 1);
    const slice = scope.keep(scope.keep(g.S.offset(d, 'Round', 2, 48)).extrude(dz + (k < n - 1 ? 0.001 : 0)));
    parts.push(scope.keep(slice.translate([0, 0, g.flT + k * dz])));
  }
  const z0 = g.inner ? g.flT : -1;
  const hole = scope.keep(scope.keep(g.S.extrude(g.H - z0 + 1)).translate([0, 0, z0]));
  let cutter = scope.keep(scope.keep(Manifold.union(parts)).subtract(hole));
  if (g.inner && g.L) {
    const ridges = scope.keep(scope.keep(g.L.extrude(g.Hr - g.flT + 0.01)).translate([0, 0, g.flT - 0.01]));
    cutter = scope.keep(Manifold.union([cutter, ridges]));
  }
  return cutter;
}

/**
 * Cookie cutter in print orientation: flange on the bed (z = 0), the blade rising to its cutting edge at z = heightMm,
 * tapered in a straight line from `wallMm` at the flange to `bladeMm` at the edge. Follows the outline of the union of
 * all shapes (small gaps closed, holes filled, tiny islands ignored, separate islands bridged at the flange). With
 * `inner`, a plate closes the top and ridges emboss the inner lines (holes and colour borders).
 */
export function buildCookieCutter(wasm: ManifoldToplevel, layers: VectorLayer[], opts: CutterOptions): { mesh: Float32Array; size: Size3; islands: number; method: 'mesh' | 'booleans' } {
  const scope = new Scope();
  try {
    const { CrossSection } = wasm;
    const W = clamp(opts.widthMm, 20, 400);
    const t0 = clamp(opts.bladeMm, 0.4, 3);
    const t1 = Math.max(t0, clamp(opts.wallMm ?? Math.max(2, t0 + 0.4), 0.4, 6));
    const flT = clamp(opts.flangeThickMm ?? 2, 0.8, 6);
    const H = clamp(opts.heightMm, flT + 4, 80);
    const flW = clamp(opts.flangeMm, 0, 20) >= 0.3 ? clamp(opts.flangeMm, 0, 20) : 0;
    const ext = t1 + flW;
    const designW = W - 2 * ext;
    const gap = clamp(opts.gapMm ?? 2.5, 0, 0.2 * designW);
    const prep = prepare(wasm, scope, layers, designW, { minFeatureMm: 0.4, minAreaMm2: 0.5 });

    // Silhouette: close small gaps, fill holes, round off what dough cannot follow, ignore tiny islands.
    // Holes filled first: the outline alone is far lighter to offset than every inner contour.
    const base = fillHoles(wasm, scope, scope.keep(prep.all.simplify(0.03)));
    const shape = (rc: number) => {
      let s = fillHoles(wasm, scope, closing(scope, base, rc, 24));
      s = opening(scope, s, Math.min(0.75, designW / 60), 24);
      return islandsOf(scope, s, 0.03, 4);
    };
    let rc = gap / 2;
    let islands = shape(rc);
    for (let k = 0; islands.length > 1 && k < 3; k++) {
      rc = Math.min(rc * 2.5 + 1, 0.08 * designW);
      islands = shape(rc);
    }
    if (!islands.length) throw new Logo3DError('empty_logo');
    let S = islands.length === 1 ? islands[0] : scope.keep(CrossSection.union(islands));
    S = scope.keep(S.simplify(0.01));
    // Exact width again (the closing/opening moved the extremes), and the same transform for the inner lines.
    const b = S.bounds();
    const f = designW / (b.max[0] - b.min[0]);
    const t: [number, number] = [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2];
    const fit = (c: CrossSection) => scope.keep(c.translate(t).scale(f));
    S = fit(S);
    islands = islands.map(fit);

    let A: CrossSection | null = null;
    if (flW > 0) {
      A = scope.keep(S.offset(ext, 'Round', 2, 48));
      if (islands.length > 1) A = unpinch(scope, scope.keep(CrossSection.union([A, ...bridges(wasm, scope, islands, Math.max(4, ext))])));
    }
    const B = scope.keep(scope.keep(S.offset(t1, 'Round', 2, 48)).simplify(0.005));
    let L: CrossSection | null = null;
    const inset = clamp(opts.embossInsetMm ?? 3, 0.5, H - flT - 1);
    const Hr = H - inset;
    if (opts.inner && Hr - flT > 0.4) {
      const w = clamp(opts.lineMm ?? 1.2, 0.6, 4);
      const bands = prep.secs.map((cs) => {
        const c = scope.keep(fit(cs).simplify(0.03));
        return scope.keep(scope.keep(c.offset(w / 2, 'Round', 2, 12)).subtract(scope.keep(c.offset(-w / 2, 'Round', 2, 12))));
      });
      let lines = scope.keep(CrossSection.union(bands));
      lines = scope.keep(lines.intersect(scope.keep(S.offset(-w, 'Round', 2, 32))));
      lines = unpinch(scope, dropSmall(wasm, scope, scope.keep(lines.simplify(0.005)), w * w));
      if (!lines.isEmpty()) L = lines;
    }
    const regions: CutterRegions = { A, B, S, L, t0, t1, flT, H, Hr, inner: !!opts.inner };
    let m: Manifold | null = null;
    let method: 'mesh' | 'booleans' = 'mesh';
    try {
      m = scope.keep(cutterMesh(wasm, regions));
      if (m.status() !== 'NoError' || !(m.volume() > 0)) m = null;
    } catch {
      m = null;
    }
    if (!m) {
      method = 'booleans';
      m = cutterBooleans(wasm, scope, regions);
    }
    checked(m, 'cutter');
    return { mesh: soupOf(m), size: sizeOf(m), islands: islands.length, method };
  } finally {
    scope.free();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Stamp

export interface StampOptions {
  /** Overall plate width in mm (X). */
  widthMm: number;
  /** Height of the (mirrored) relief above the plate. */
  reliefMm: number;
  /** Plate thickness. */
  baseMm: number;
  /** Adds a knob handle, printed beside the stamp, that plugs into a socket under the plate. */
  handle: boolean;
  marginMm?: number;
  cornerMm?: number;
  /** Details thinner than this are removed (default 0.5 mm). */
  minFeatureMm?: number;
  minAreaMm2?: number;
}

/**
 * Rubber-stamp style stamp in print orientation: plate on the bed, relief on top, mirrored so the print reads right.
 * With `handle`, a knob (printed standing on its grip, no support) sits beside it and plugs into a socket under the plate.
 * `size` is the whole print; `stampSize` the plate with its relief.
 */
export function buildStamp(wasm: ManifoldToplevel, layers: VectorLayer[], opts: StampOptions): { mesh: Float32Array; size: Size3; stampSize: Size3; handle?: Float32Array } {
  const scope = new Scope();
  try {
    const { Manifold, CrossSection } = wasm;
    const W = clamp(opts.widthMm, 10, 400);
    const relief = clamp(opts.reliefMm, 0.4, 20);
    const base = clamp(opts.baseMm, 1, 30);
    const margin = clamp(opts.marginMm ?? clamp(0.05 * W, 2, 5), 0, 0.3 * W);
    const prep = prepare(wasm, scope, layers, W - 2 * margin, { minFeatureMm: opts.minFeatureMm ?? 0.5, minAreaMm2: opts.minAreaMm2 ?? 0.4, mirror: true });
    const D = prep.height + 2 * margin;
    const plate = roundedRect(wasm, scope, W, D, opts.cornerMm ?? clamp(0.06 * Math.min(W, D), 1, 5));
    const pegR = clamp(0.08 * Math.min(W, D), 2, 5);
    const pegLen = clamp(base - 1.2, 0.8, 6);
    const socket = opts.handle ? scope.keep(CrossSection.circle(pegR + 0.2, 48)) : null;
    const socketH = pegLen + 0.3;
    // Plate + relief (+ socket under the plate) as one explicit mesh: the relief sits strictly inside the margin.
    let stamp: Manifold | null = null;
    try {
      const rm = new RingMesh(wasm);
      const p0 = rm.at(plate.toPolygons() as Ring[], 0), pB = rm.at(plate.toPolygons() as Ring[], base);
      const c0 = socket ? rm.at(socket.toPolygons() as Ring[], 0) : [];
      rm.cap([...p0, ...reversed(c0)], false);
      if (c0.length) {
        const cT = rm.at(c0.map((r) => r.pts), socketH);
        rm.walls(reversed(c0), reversed(cT));
        rm.cap(cT, false);
      }
      rm.walls(p0, pB);
      const R = prep.all.toPolygons() as Ring[];
      const r0 = rm.at(R, base), r1 = rm.at(R, base + relief);
      rm.cap([...pB, ...reversed(r0)], true);
      rm.walls(r0, r1);
      rm.cap(r1, true);
      stamp = scope.keep(rm.build());
      if (stamp.status() !== 'NoError' || !(stamp.volume() > 0)) stamp = null;
    } catch {
      stamp = null;
    }
    if (!stamp) {
      const plateSolid = scope.keep(plate.extrude(base));
      const reliefSolid = scope.keep(scope.keep(prep.all.extrude(relief)).translate([0, 0, base]));
      stamp = scope.keep(Manifold.union([plateSolid, reliefSolid]));
      if (socket) stamp = scope.keep(stamp.subtract(scope.keep(scope.keep(socket.extrude(socketH + 0.01)).translate([0, 0, -0.01]))));
    }
    let knob: Manifold | null = null;
    if (opts.handle) {
      const k = clamp(Math.min(W, D) / 40, 0.6, 1.5);
      // Knob profile (r, z), printed standing on its grip: walls narrow upwards or flare at 45°, so no support.
      const g = 10 * k, nk = 5 * k, fl = Math.max(pegR + 2.5, 8 * k);
      const z1 = 7 * k, z2 = z1 + (g - nk), z3 = z2 + 4 * k, z4 = z3 + (fl - nk), z5 = z4 + 1.5 * k;
      const prof: Pt[] = [[0, 0], [g - 1, 0], [g, 1], [g, z1], [nk, z2], [nk, z3], [fl, z4], [fl, z5], [pegR, z5], [pegR, z5 + pegLen], [0, z5 + pegLen]];
      const profile = scope.keep(new CrossSection([prof], 'NonZero'));
      knob = scope.keep(scope.keep(profile.revolve(64)).translate([W / 2 + 5 + g, 0, 0]));
      checked(knob, 'handle');
    }
    checked(stamp, 'stamp');
    const stampMesh = soupOf(stamp);
    const stampSize = sizeOf(stamp);
    if (!knob) return { mesh: stampMesh, size: stampSize, stampSize };
    const handle = soupOf(knob);
    const mesh = new Float32Array(stampMesh.length + handle.length);
    mesh.set(stampMesh);
    mesh.set(handle, stampMesh.length);
    const both = scope.keep(Manifold.compose([stamp, knob]));
    return { mesh, size: sizeOf(both), stampSize, handle };
  } finally {
    scope.free();
  }
}

/**
 * Silhouette of a traced logo for the "text on a model" tool: every layer joined, cleaned like the other products
 * (details under `minFeatureMm` removed), `widthMm` wide, centred, y up. Returns the rings (outer and holes).
 */
export function logoOutline(wasm: ManifoldToplevel, layers: VectorLayer[], widthMm: number, minFeatureMm = 0.4): { rings: Ring[]; width: number; height: number } {
  const scope = new Scope();
  try {
    const prep = prepare(wasm, scope, layers, clamp(widthMm, 2, 2000), { minFeatureMm, minAreaMm2: minFeatureMm * minFeatureMm });
    return { rings: prep.all.toPolygons() as Ring[], width: prep.width, height: prep.height };
  } finally {
    scope.free();
  }
}
