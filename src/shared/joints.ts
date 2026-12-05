import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { invCycMat, type Mat4 } from './frames';
import type { Axis, Connector, ConnectorShape, Vec3 } from './types';

/**
 * Connector geometry beyond round pins: hexagonal and D-shaped pins / pegs (a single one cannot turn), and dovetail
 * joints (a trapezoid tongue on one part sliding into the matching groove of the other, parallel to the cut plane, like
 * the "dovetail" cut of PrusaSlicer, Bambu Studio and OrcaSlicer).
 */

type Keep = <T extends { delete(): void }>(x: T) => T;
type Pt = [number, number];

const SEGMENTS = 32;
/** Flat of a D-shaped pin, from its centre, as a fraction of the radius. */
const D_FLAT = 0.6;
/** Dovetail flank angle from the normal of the cut plane: the tongue widens by tan(15°) per mm of height. */
const DOVETAIL_ANGLE = (15 * Math.PI) / 180;
export const DOVETAIL_TAN = Math.tan(DOVETAIL_ANGLE);
const DOVETAIL_COS = Math.cos(DOVETAIL_ANGLE);
/** Tongue height limits (mm); the maximum is kept free on the printer for the tongue that sticks out. */
export const DOVETAIL_MIN_HEIGHT = 2.5;
export const DOVETAIL_MAX_HEIGHT = 8;
/** Tongue root width limits (mm). */
const DOVETAIL_MIN_WIDTH = 4;
const DOVETAIL_MAX_WIDTH = 20;
/** Smallest face (mm²) that gets a dovetail, and most tongues on one face. */
const DOVETAIL_MIN_AREA = 40;
const DOVETAIL_MAX_PER_FACE = 3;

/**
 * Distance tongues keep from the other cut planes of their parts: a tongue or groove coming through a neighbouring face
 * reaches at most this far, so two joints of one part never meet at its edges.
 */
export const dovetailMargin = (clearance: number) => DOVETAIL_MAX_HEIGHT + clearance + 1;

const round05 = (v: number) => Math.round(v * 2) / 2;
const floor05 = (v: number) => Math.floor(v * 2) / 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** True for the shapes that need their own geometry (round pins keep the original cylinders). */
export function isShaped(shape: ConnectorShape | undefined): shape is 'hex' | 'd' {
  return shape === 'hex' || shape === 'd';
}

/** Outer radius of a pin of nominal size d: a hexagon is d across flats, so its corners reach d/√3. */
export function shapeRadius(shape: ConnectorShape | undefined, d: number): number {
  return shape === 'hex' ? d / Math.sqrt(3) : d / 2;
}

/**
 * Outline of a hexagonal (d across flats) or D-shaped (round, one flat at 0.6 r) pin centred on the origin, grown by
 * `grow` all round (the radial clearance of a hole). Flats face ±v (hexagon) or +v (D); `flatX` turns them to face ±x / +x.
 */
export function shapeOutline(wasm: ManifoldToplevel, shape: 'hex' | 'd', d: number, grow: number, flatX = false): CrossSection {
  const r = d / 2 + grow;
  if (shape === 'hex') {
    const R = r / Math.cos(Math.PI / 6);
    const start = flatX ? Math.PI / 6 : 0;
    const pts: Pt[] = [];
    for (let k = 0; k < 6; k++) pts.push([R * Math.cos(start + (k * Math.PI) / 3), R * Math.sin(start + (k * Math.PI) / 3)]);
    return new wasm.CrossSection([pts], 'NonZero');
  }
  const circle = wasm.CrossSection.circle(r, SEGMENTS);
  const flat = (D_FLAT * d) / 2 + grow;
  const box = wasm.CrossSection.square(flatX ? [r + 1 + flat, 2 * r + 2] : [2 * r + 2, r + 1 + flat]);
  const placed = box.translate([-(r + 1), -(r + 1)]);
  const out = circle.intersect(placed);
  circle.delete();
  box.delete();
  placed.delete();
  return out;
}

/**
 * Shaped prism along axis `a` at (u, v) of the plane, from w0 to w1, its outline grown by `grow`, scaled by `sBottom`
 * at w0 and `sTop` at w1 around its centre (chamfers and tips).
 */
export function shapedPrism(
  wasm: ManifoldToplevel, shape: 'hex' | 'd', d: number, grow: number, a: Axis, u: number, v: number, w0: number, w1: number, sBottom = 1, sTop = 1,
): Manifold {
  const base = shapeOutline(wasm, shape, d, grow);
  const cs = sBottom === 1 ? base : base.scale([sBottom, sBottom]);
  const k = sTop / sBottom;
  const m = cs.extrude(w1 - w0, 0, 0, [k, k]);
  if (cs !== base) cs.delete();
  base.delete();
  const t = m.translate([u, v, w0]);
  m.delete();
  const out = t.transform(invCycMat(a));
  t.delete();
  return out;
}

/** A hexagonal or D-shaped pin lying along X on one of its flats (prints without supports), min corner at the origin. */
export function shapedPin(wasm: ManifoldToplevel, shape: 'hex' | 'd', d: number, length: number, keep: Keep): Manifold {
  const r = d / 2;
  const ch = Math.min(0.5, r * 0.3);
  const k0 = (r - ch) / r;
  const outline = keep(shapeOutline(wasm, shape, d, 0, true));
  const body = keep(keep(outline.extrude(length - 2 * ch)).translate([0, 0, ch]));
  const bottom = keep(keep(outline.scale([k0, k0])).extrude(ch, 0, 0, [1 / k0, 1 / k0]));
  const top = keep(keep(outline.extrude(ch, 0, 0, [k0, k0])).translate([0, 0, length - ch]));
  const pin = keep(wasm.Manifold.union([body, bottom, top]));
  // +x (the flat) goes down to -Z, the pin axis (z) along +X.
  const lying = keep(pin.transform([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]));
  const bb = lying.boundingBox();
  return keep(lying.translate([-bb.min[0], -bb.min[1], -bb.min[2]]));
}

// ---------------------------------------------------------------- dovetails

/** One dovetail joint, ready to be built once the parts exist. */
export interface DovetailPlan {
  conn: Connector;
  /** Local frame (x along the slide, y across it, z out of the tongue part's face) to world, column-major. */
  frame: Mat4;
  /** Tongue centre line (y), root width, top width, height. */
  y0: number;
  b: number;
  bt: number;
  h: number;
  /** Tongue footprint on the cut plane, in the local frame. */
  foot: CrossSection;
  /** Tongue extent along the slide. */
  x0: number;
  x1: number;
  /** The groove is open towards -x (-1) or +x (+1): the side the tongue slides in from. */
  side: 1 | -1;
}

interface Moments {
  area: number;
  cx: number;
  cy: number;
  sxx: number;
  syy: number;
  sxy: number;
}

/** Area, centroid and central second moments of a polygon set (holes wound the other way). */
export function moments(polys: Pt[][]): Moments {
  let A = 0, Sx = 0, Sy = 0, Ixx = 0, Iyy = 0, Ixy = 0;
  for (const poly of polys)
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
      const cr = x0 * y1 - x1 * y0;
      A += cr;
      Sx += (x0 + x1) * cr;
      Sy += (y0 + y1) * cr;
      Iyy += (x0 * x0 + x0 * x1 + x1 * x1) * cr;
      Ixx += (y0 * y0 + y0 * y1 + y1 * y1) * cr;
      Ixy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * cr;
    }
  A /= 2;
  if (Math.abs(A) < 1e-12) return { area: 0, cx: 0, cy: 0, sxx: 0, syy: 0, sxy: 0 };
  const cx = Sx / (6 * A), cy = Sy / (6 * A);
  const sign = A < 0 ? -1 : 1;
  return {
    area: Math.abs(A),
    cx,
    cy,
    sxx: sign * (Iyy / 12) - Math.abs(A) * cx * cx,
    syy: sign * (Ixx / 12) - Math.abs(A) * cy * cy,
    sxy: sign * (Ixy / 24) - Math.abs(A) * cx * cy,
  };
}

/** Direction (degrees, -90..90) of a face's longest extent: its principal axis, snapped to u / v when close. */
export function slideAngle(polys: Pt[][], bmin: Pt, bmax: Pt): number {
  const m = moments(polys);
  const mean = (m.sxx + m.syy) / 2;
  const dev = Math.hypot((m.sxx - m.syy) / 2, m.sxy);
  // Nearly round sections have no clear long axis: follow the longer side of the bounding box.
  if (mean <= 0 || dev < 0.08 * mean) return bmax[0] - bmin[0] >= bmax[1] - bmin[1] ? 0 : 90;
  let deg = (0.5 * Math.atan2(2 * m.sxy, m.sxx - m.syy) * 180) / Math.PI;
  for (const snap of [-90, 0, 90]) if (Math.abs(deg - snap) < 3) deg = snap;
  if (deg <= -90) deg += 180;
  return Math.round(deg * 100) / 100;
}

/** Length of the line y = y0 inside a polygon set (even-odd). */
function lineLength(polys: Pt[][], y: number): number {
  const xs: number[] = [];
  for (const poly of polys)
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
  xs.sort((a, b) => a - b);
  let len = 0;
  for (let k = 0; k + 1 < xs.length; k += 2) len += xs[k + 1] - xs[k];
  return len;
}

/** Column-major 4x4: extruded (P, Q, R) -> local (x = R + x0, y = P, z = Q). */
function alongX(x0: number): Mat4 {
  return [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0, 0, 0, 1];
}

/**
 * Plans the dovetails of one cut face. `region` is the face (in the plane's u, v coordinates), `slice(w)` the material
 * of the part below (w < at) or above (w > at) the plane at height w, in the same coordinates. The tongue goes on the
 * part below (`lo`), along the face's longest extent, centred where the face is widest across, and spans the face so it
 * slides in from the edge. Returns [] for a negligible face, null when the face is too thin or small for a dovetail.
 * Options: `allowed` limits the tongues (u, v) to keep clear of the parts' other cut planes; `obstacles(w)` is all the
 * material a groove would have to cut through at height w (the upper part and its neighbours), so the groove opens on
 * the side with the least of it, ideally onto the outside.
 */
export function planDovetails(
  wasm: ManifoldToplevel, region: CrossSection, a: Axis, at: number, loLen: number, hiLen: number, clearance: number,
  slice: (w: number) => CrossSection, lo: Vec3, hi: Vec3, keep: Keep,
  opts: { allowed?: CrossSection | null; obstacles?: (w: number) => CrossSection } = {},
): DovetailPlan[] | null {
  if (region.isEmpty() || region.area() < 25) return [];
  if (loLen < 1.5 || hiLen < DOVETAIL_MIN_HEIGHT + clearance + 2) return null;
  const rb = region.bounds();
  const theta = slideAngle(region.toPolygons() as Pt[][], rb.min as Pt, rb.max as Pt);
  const whole = moments(region.toPolygons() as Pt[][]);
  const cu = whole.cx, cv = whole.cy;
  const t = (theta * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
  // (u, v) -> local (x, y): turn by -theta around the face's centroid. Column-major 3x3.
  const toLocal: [number, number, number, number, number, number, number, number, number] = [
    cos, -sin, 0, sin, cos, 0, -(cos * cu + sin * cv), sin * cu - cos * cv, 1,
  ];
  const local = (cs: CrossSection) => keep(cs.transform(toLocal));
  const slices = new Map<number, CrossSection>();
  const sliceLocal = (w: number) => {
    const key = Math.round(w * 1000);
    let s = slices.get(key);
    if (!s) slices.set(key, (s = local(keep(slice(w)))));
    return s;
  };
  const allowed = opts.allowed ? local(opts.allowed) : null;
  if (allowed?.isEmpty()) return null;
  const span = Math.hypot(rb.max[0] - rb.min[0], rb.max[1] - rb.min[1]) + 25;
  const comps = region
    .decompose()
    .map(keep)
    .filter((c) => c.area() >= DOVETAIL_MIN_AREA)
    .sort((x, y) => y.area() - x.area())
    .slice(0, DOVETAIL_MAX_PER_FACE);
  const found: Omit<DovetailPlan, 'conn' | 'frame' | 'side'>[] = [];
  /** Bands across the slide already used: a second tongue in the same band would sit in the first one's groove. */
  const taken: [number, number][] = [];
  for (const comp of comps) {
    const cl = local(comp);
    const usable = allowed ? keep(cl.intersect(allowed)) : cl;
    if (usable.isEmpty()) continue;
    const bb = cl.bounds();
    const width = bb.max[1] - bb.min[1];
    const cy = moments(cl.toPolygons() as Pt[][]).cy;
    const b0 = clamp(round05(0.3 * width), DOVETAIL_MIN_WIDTH, DOVETAIL_MAX_WIDTH);
    const widths = [...new Set([b0, round05(b0 * 0.75), round05(b0 * 0.5)])].filter((b) => b >= DOVETAIL_MIN_WIDTH);
    for (const b of widths) {
      const h = Math.min(clamp(round05(0.5 * b), DOVETAIL_MIN_HEIGHT, DOVETAIL_MAX_HEIGHT), floor05(hiLen - clearance - 2));
      if (h < DOVETAIL_MIN_HEIGHT) continue;
      const bt = b + 2 * h * DOVETAIL_TAN;
      const wall = Math.max(1.6, 0.25 * b);
      // Where the groove keeps a wall on both sides: the face shrunk by half the groove plus the wall.
      const shrunk = keep(cl.offset(-(bt / 2 + clearance + wall), 'Round', 2, 16));
      const room = allowed ? keep(shrunk.intersect(allowed)) : shrunk;
      if (room.isEmpty()) continue;
      const polys = room.toPolygons() as Pt[][];
      const rbb = room.bounds();
      let best: { y: number; len: number } | null = null;
      const n = 24;
      for (let k = 0; k <= n; k++) {
        const y = rbb.min[1] + ((rbb.max[1] - rbb.min[1]) * (k + 0.5)) / (n + 1);
        const half = bt / 2 + clearance + 1;
        if (taken.some(([y0, y1]) => y - half < y1 && y + half > y0)) continue;
        const len = lineLength(polys, y);
        if (!best || len > best.len * 1.05 || (len > best.len * 0.95 && Math.abs(y - cy) < Math.abs(best.y - cy))) best = { y, len };
      }
      if (!best || best.len < Math.max(2 * b, 6)) continue;
      const y0 = best.y;
      // The tongue keeps to where both parts have material: the face, the lower part just under it, the upper part
      // above the groove's ceiling.
      const foot = keep(keep(usable.intersect(sliceLocal(at - 1))).intersect(sliceLocal(at + h + clearance + 1.2)));
      const strip = keep(keep(wasm.CrossSection.square([2 * span, bt])).translate([-span, y0 - bt / 2]));
      const tongue = keep(foot.intersect(strip));
      const full = keep(usable.intersect(strip));
      if (tongue.isEmpty() || tongue.area() < 0.6 * full.area()) continue;
      const tb0 = tongue.bounds();
      if (tb0.max[0] - tb0.min[0] < Math.max(2 * b, 6)) continue;
      const tb = tongue.bounds();
      found.push({ y0, b, bt, h, foot: tongue, x0: tb.min[0], x1: tb.max[0] });
      taken.push([y0 - bt / 2 - clearance - 1, y0 + bt / 2 + clearance + 1]);
      break;
    }
  }
  if (!found.length) return comps.length || region.area() >= DOVETAIL_MIN_AREA ? null : [];
  // All tongues of a face slide the same way, in from the side where the groove cuts the least extra material.
  let left = 0, right = 0;
  const obstacles = new Map<number, CrossSection>();
  const obstacleLocal = (w: number) => {
    if (!opts.obstacles) return sliceLocal(w);
    const key = Math.round(w * 1000);
    let s = obstacles.get(key);
    if (!s) obstacles.set(key, (s = local(keep(opts.obstacles(w)))));
    return s;
  };
  for (const f of found) {
    const mid = obstacleLocal(at + f.h / 2);
    const side = (x0: number, x1: number) => {
      const sq = keep(keep(wasm.CrossSection.square([x1 - x0, f.bt])).translate([x0, f.y0 - f.bt / 2]));
      return keep(mid.intersect(sq)).area();
    };
    left += side(-span, f.x0);
    right += side(f.x1, span);
  }
  const side: 1 | -1 = left <= right ? -1 : 1;
  // Local (x, y, z) -> (u, v, w) -> world.
  const ua = (a + 1) % 3, va = (a + 2) % 3;
  const frame = new Array(16).fill(0) as Mat4;
  frame[0 * 4 + ua] = cos;
  frame[1 * 4 + ua] = -sin;
  frame[12 + ua] = cu;
  frame[0 * 4 + va] = sin;
  frame[1 * 4 + va] = cos;
  frame[12 + va] = cv;
  frame[2 * 4 + a] = 1;
  frame[12 + a] = at;
  frame[15] = 1;
  return found.map((f) => {
    const xm = (f.x0 + f.x1) / 2;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const conn: Connector = {
      axis: a, at, u: cu + cos * xm - sin * f.y0, v: cv + sin * xm + cos * f.y0, diameter: f.b, depthNeg: 0, depthPos: f.h, lo, hi,
      dovetail: { angle: theta, width: f.b, top: Math.round(f.bt * 100) / 100, height: f.h, length: r1(f.x1 - f.x0), open: side },
    };
    return { ...f, conn, frame, side };
  });
}

/** Trapezoid profile of a tongue (clearance 0, with a 1 mm root below the face) or of its groove (grown by the clearance). */
export function dovetailProfile(wasm: ManifoldToplevel, y0: number, b: number, h: number, clearance: number, groove: boolean): CrossSection {
  const bt = b + 2 * h * DOVETAIL_TAN;
  if (!groove)
    return new wasm.CrossSection(
      [[[y0 - b / 2, -1], [y0 + b / 2, -1], [y0 + b / 2, 0], [y0 + bt / 2, h], [y0 - bt / 2, h], [y0 - b / 2, 0]]],
      'NonZero',
    );
  // Flanks moved out by the clearance (perpendicular to them), top raised by it: the gap is the clearance all round.
  const half = (z: number) => b / 2 + z * DOVETAIL_TAN + clearance / DOVETAIL_COS;
  const top = h + clearance;
  return new wasm.CrossSection([[[y0 - half(-1), -1], [y0 + half(-1), -1], [y0 + half(top), top], [y0 - half(top), top]]], 'NonZero');
}

/** Tongue (to add to the lower part) and groove (to cut from the upper part) of a planned dovetail, in world coordinates. */
export function dovetailSolids(wasm: ManifoldToplevel, p: DovetailPlan, clearance: number, reach: number, keep: Keep): { tongue: Manifold; groove: Manifold } {
  const prof = keep(dovetailProfile(wasm, p.y0, p.b, p.h, 0, false));
  const bar = keep(keep(prof.extrude(p.x1 - p.x0 + 2)).transform(alongX(p.x0 - 1)));
  const prism = keep(keep(p.foot.extrude(p.h + 1.5)).translate([0, 0, -1.25]));
  const tongue = keep(bar.intersect(prism));
  const gprof = keep(dovetailProfile(wasm, p.y0, p.b, p.h, clearance, true));
  const g0 = p.side < 0 ? -reach : p.x0 - clearance;
  const g1 = p.side < 0 ? p.x1 + clearance : reach;
  const groove = keep(keep(gprof.extrude(g1 - g0)).transform(alongX(g0)));
  return { tongue: keep(tongue.transform(p.frame)), groove: keep(groove.transform(p.frame)) };
}

/**
 * Space a dovetail needs: its tongue and groove plus the groove's open run to `reach` on the side it slides in from,
 * as a solid in world coordinates. Nothing may be glued to either part there.
 */
export function dovetailZone(wasm: ManifoldToplevel, c: Connector, clearance: number, reach: number): Manifold {
  const d = c.dovetail!;
  const th = (d.angle * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th);
  const ua = (c.axis + 1) % 3, va = (c.axis + 2) % 3;
  const half = d.length / 2 + clearance + 1;
  const x0 = d.open < 0 ? -reach : -half, x1 = d.open < 0 ? half : reach;
  const w = d.top + 2 * clearance + 2;
  const cube = wasm.Manifold.cube([x1 - x0, w, d.height + clearance + 3]);
  const local = cube.translate([x0, -w / 2, -1.5]);
  cube.delete();
  const m = new Array(16).fill(0) as Mat4;
  m[ua] = cos;
  m[va] = sin;
  m[4 + ua] = -sin;
  m[4 + va] = cos;
  m[8 + c.axis] = 1;
  m[12 + ua] = c.u;
  m[12 + va] = c.v;
  m[12 + c.axis] = c.at;
  m[15] = 1;
  const out = local.transform(m);
  local.delete();
  return out;
}

/** Keep-out zone of a dovetail on its cut face (u, v of the plane), for the engraved labels. */
export function dovetailKeepOut(wasm: ManifoldToplevel, c: Connector, keep: Keep): CrossSection {
  const d = c.dovetail!;
  const sq = keep(wasm.CrossSection.square([d.length + 3, d.top + 3], true));
  return keep(keep(sq.rotate(d.angle)).translate([c.u, c.v]));
}
