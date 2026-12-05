// Lithophane light box: a square lamp with four flat panels (1 to 4 photos, plain panels on the other sides).
//   - Frame: a base with a cavity for an LED puck or tea light (a strip can go round it) and a cable notch underneath,
//     and four corner posts. Each side has a groove (posts and base) the panel slides down into, with a clearance.
//   - Panels: flat lithophanes sized to the grooves, printed lying down. In the box the smooth back faces outwards,
//     so the photo is mirrored in the relief and reads the right way from outside.
//   - Lid: a plate with the same grooves underneath, holding the tops of the panels; printed upside down.
// The frame and the lid are a few boxes and a cylinder, built with manifold-3d booleans; the panels are heightmaps.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { lithophaneMesh, samplePicture, thicknessOf, type Heightmap, type Picture } from './lithophane';

/** Groove depth in the posts, groove depth in the base and the lid, lid plate, floor under the light, cable notch. */
export const BOX = { groove: 3, bottom: 2, top: 2, lid: 3, floor: 2, notchW: 8, notchH: 5, wall: 1.2, minW: 60, minH: 30, minBase: 12 };

export interface LightBoxOptions {
  /** Outer width of the square box, mm. */
  W: number;
  /** Visible height of the panels (base top to lid), mm. */
  H: number;
  tmin: number;
  tmax: number;
  /** Play between a panel and its groove, on every side, mm. */
  clearance: number;
  /** Height of the base, mm. */
  baseH: number;
  /** Diameter of the LED light, mm. */
  light: number;
  /** Solid frame inside the visible window of each photo panel, mm. */
  border: number;
  /** Sample spacing, mm. */
  res: number;
  /** Samples per photo panel. */
  maxSamples: number;
  /** Photo of each side (front, right, back, left), sampled over the visible window; null = plain panel. */
  photos: (((cols: number, rows: number) => Picture) | null)[];
}

export interface BoxDims {
  W: number;
  H: number;
  hb: number;
  cl: number;
  /** Corner post side, groove width, distance from the outer face to the panel plane (groove centre). */
  post: number;
  groove: number;
  inset: number;
  /** Panel width and height. */
  Wp: number;
  Hp: number;
  /** Visible window of a panel (from its left edge and from its bottom edge), mm. */
  win: { x0: number; x1: number; y0: number; y1: number };
  /** Lid thickness and the light cavity's diameter (clamped to fit). */
  lidT: number;
  light: number;
  lightMax: number;
  /** Assembled height (base + panels + lid). */
  total: number;
}

export function boxDims(o: Pick<LightBoxOptions, 'W' | 'H' | 'tmax' | 'clearance' | 'baseH' | 'light'>): BoxDims {
  const cl = Math.min(1, Math.max(0.05, o.clearance));
  const g = o.tmax + 2 * cl;
  const d = BOX.groove;
  const post = 2 * (d + g / 2 + BOX.wall);
  const W = Math.max(BOX.minW, o.W, 2 * post + 20), H = Math.max(BOX.minH, o.H);
  const hb = Math.max(BOX.minBase, o.baseH, BOX.floor + BOX.notchH + BOX.bottom + 2);
  const inset = post / 2;
  const Wp = W - 2 * post + 2 * d - 2 * cl;
  const Hp = H + BOX.bottom + BOX.top - cl;
  const side = d - cl;
  const lightMax = 2 * (W / 2 - inset - g / 2 - 1.5) - 1;
  const lidT = BOX.top + BOX.lid;
  return {
    W, H, hb, cl, post, groove: g, inset, Wp, Hp,
    win: { x0: side, x1: Wp - side, y0: BOX.bottom, y1: BOX.bottom + H },
    lidT,
    light: Math.max(10, Math.min(o.light, lightMax)),
    lightMax,
    total: hb + H + lidT,
  };
}

export interface BoxPart {
  name: string;
  kind: 'frame' | 'panel' | 'lid';
  /** In print orientation, resting on z = 0. */
  soup: Float32Array;
  /** In place in the assembled box. */
  placed: Float32Array;
}

export interface LightBox {
  dims: BoxDims;
  parts: BoxPart[];
  /** Thickness map of each photo panel as seen from outside (for the backlit preview). */
  light: Heightmap[];
}

/** Manifolds made along the way, freed together (they live in WASM memory). */
type Owned = Manifold[];
const keep = (own: Owned, m: Manifold) => (own.push(m), m);
const cube = (w: ManifoldToplevel, own: Owned, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  keep(own, keep(own, w.Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0]));

/** The four grooves (one per side, through the posts' faces), between heights z0 and z1. */
function grooves(w: ManifoldToplevel, own: Owned, D: BoxDims, z0: number, z1: number): Manifold {
  const { W, post, groove: g, inset: c } = D, d = BOX.groove;
  const sides = [
    cube(w, own, post - d, c - g / 2, z0, W - post + d, c + g / 2, z1),
    cube(w, own, W - c - g / 2, post - d, z0, W - c + g / 2, W - post + d, z1),
    cube(w, own, post - d, W - c - g / 2, z0, W - post + d, W - c + g / 2, z1),
    cube(w, own, c - g / 2, post - d, z0, c + g / 2, W - post + d, z1),
  ];
  return keep(own, w.Manifold.union(sides));
}

function toSoup(m: Manifold): Float32Array {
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

/** Frame (base and posts) and lid, assembled: the lid rests on the posts. */
export function boxShell(w: ManifoldToplevel, D: BoxDims, own: Owned): { frame: Manifold; lid: Manifold } {
  const { W, H, hb, post } = D;
  const base = cube(w, own, 0, 0, 0, W, W, hb);
  const posts = [
    [0, 0],
    [W - post, 0],
    [W - post, W - post],
    [0, W - post],
  ].map(([x, y]) => cube(w, own, x, y, hb - 1, x + post, y + post, hb + H));
  const solid = keep(own, w.Manifold.union([base, ...posts]));
  const segs = Math.max(48, Math.round(D.light * 1.5));
  const cavity = keep(own, keep(own, w.Manifold.cylinder(hb - BOX.floor + 1, D.light / 2 + 0.5, D.light / 2 + 0.5, segs)).translate([W / 2, W / 2, BOX.floor]));
  const notch = cube(w, own, W / 2 - BOX.notchW / 2, W / 2, -1, W / 2 + BOX.notchW / 2, W + 1, BOX.floor + BOX.notchH);
  const frame = keep(own, solid.subtract(keep(own, w.Manifold.union([grooves(w, own, D, hb - BOX.bottom, hb + H + 1), cavity, notch]))));
  const lid = keep(own, cube(w, own, 0, 0, hb + H, W, W, hb + H + D.lidT).subtract(grooves(w, own, D, hb + H - 1, hb + H + BOX.top)));
  return { frame, lid };
}

/** Thickness map of one panel (relief up, row 0 = top). The photo is mirrored: you look at the panel's back. */
export function panelHeightmap(D: BoxDims, o: Pick<LightBoxOptions, 'tmin' | 'tmax' | 'border' | 'res' | 'maxSamples'>, photo: ((cols: number, rows: number) => Picture) | null): { hm: Heightmap; light: Heightmap | null } {
  const tmin = Math.max(0.2, o.tmin), tmax = Math.max(tmin + 0.2, o.tmax);
  if (!photo) {
    // Plain panel: an even glow halfway between the thin and the thick areas.
    const t = (tmin + tmax) / 2;
    return { hm: { cols: 8, rows: 8, W: D.Wp, H: D.Hp, thick: new Float32Array(64).fill(t) }, light: null };
  }
  let step = Math.max(0.1, o.res);
  let cols = Math.max(8, Math.round(D.Wp / step) + 1), rows = Math.max(8, Math.round(D.Hp / step) + 1);
  if (cols * rows > o.maxSamples) {
    const k = Math.sqrt(o.maxSamples / (cols * rows));
    cols = Math.max(8, Math.round(cols * k));
    rows = Math.max(8, Math.round(rows * k));
  }
  step = D.Wp / (cols - 1);
  const { x0, x1, y0, y1 } = D.win;
  const winW = x1 - x0, winH = y1 - y0;
  const pic = photo(Math.max(2, Math.round(winW / step)), Math.max(2, Math.round(winH / step)));
  const border = Math.max(0, o.border);
  const thick = new Float32Array(cols * rows);
  const lc = Math.round(winW / step) + 1, lr = Math.round(winH / step) + 1;
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      const x = (q * D.Wp) / (cols - 1), y = D.Hp - (r * D.Hp) / (rows - 1);
      const edge = Math.min(x - x0, x1 - x, y - y0, y1 - y);
      thick[r * cols + q] = edge < border ? tmax : thicknessOf(samplePicture(pic, 1 - (x - x0) / winW, (y1 - y) / winH), tmin, tmax);
    }
  // The window as seen from outside (not mirrored), for the preview.
  const light = new Float32Array(lc * lr);
  for (let r = 0; r < lr; r++)
    for (let q = 0; q < lc; q++) {
      const x = (q / (lc - 1)) * winW, y = (r / (lr - 1)) * winH;
      const edge = Math.min(x, winW - x, y, winH - y);
      light[r * lc + q] = edge < border ? tmax : thicknessOf(samplePicture(pic, x / winW, y / winH), tmin, tmax);
    }
  return { hm: { cols, rows, W: D.Wp, H: D.Hp, thick }, light: { cols: lc, rows: lr, W: winW, H: winH, thick: light } };
}

/** Panel soup (print orientation) → its place on side k (0 front, 1 right, 2 back, 3 left), back facing outwards. */
export function placePanel(D: BoxDims, soup: Float32Array, k: number): Float32Array {
  const out = new Float32Array(soup.length);
  const x0 = D.post - BOX.groove + D.cl, y0 = D.inset - D.groove / 2 + D.cl, z0 = D.hb - BOX.bottom;
  const c = D.W / 2;
  for (let i = 0; i < soup.length; i += 3) {
    let X = x0 + soup[i], Y = y0 + soup[i + 2];
    for (let r = 0; r < k; r++) [X, Y] = [2 * c - Y, X];
    out[i] = X;
    out[i + 1] = Y;
    out[i + 2] = z0 + soup[i + 1];
  }
  // The map is a rotation composed with a reflection (y ↔ z): flip the triangles to keep them facing out.
  for (let i = 0; i < out.length; i += 9)
    for (let k2 = 0; k2 < 3; k2++) {
      const t = out[i + 3 + k2];
      out[i + 3 + k2] = out[i + 6 + k2];
      out[i + 6 + k2] = t;
    }
  return out;
}

/** Every part of the box: frame, four panels (photo or plain), lid. */
export function lightBox(w: ManifoldToplevel, o: LightBoxOptions): LightBox {
  const D = boxDims(o);
  const own: Owned = [];
  try {
    const { frame, lid } = boxShell(w, D, own);
    const parts: BoxPart[] = [];
    const frameSoup = toSoup(frame);
    parts.push({ name: 'Frame', kind: 'frame', soup: frameSoup, placed: frameSoup });
    const light: Heightmap[] = [];
    for (let k = 0; k < 4; k++) {
      const { hm, light: l } = panelHeightmap(D, o, o.photos[k] ?? null);
      if (l) light.push(l);
      const soup = lithophaneMesh(hm, 'flat');
      parts.push({ name: `Panel ${k + 1}`, kind: 'panel', soup, placed: placePanel(D, soup, k) });
    }
    const lidPlaced = toSoup(lid);
    // Upside down for printing: the grooves face up.
    const flipped = keep(own, lid.rotate([180, 0, 0]));
    const b = flipped.boundingBox();
    const lidPrint = keep(own, flipped.translate([-b.min[0], -b.min[1], -b.min[2]]));
    parts.push({ name: 'Lid', kind: 'lid', soup: toSoup(lidPrint), placed: lidPlaced });
    return { dims: D, parts, light };
  } finally {
    for (const m of own) m.delete();
  }
}

/** Lays the parts out for printing, left to right in rows `width` mm wide, `gap` mm apart (positions in mm). */
export function arrange(parts: { soup: Float32Array }[], width = 250, gap = 8): Float32Array[] {
  let x = 0, y = 0, rowH = 0;
  return parts.map(({ soup }) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let i = 0; i < soup.length; i += 3) {
      for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k], soup[i + k]);
      for (let k = 0; k < 2; k++) hi[k] = Math.max(hi[k], soup[i + k]);
    }
    const w = hi[0] - lo[0], d = hi[1] - lo[1];
    if (x > 0 && x + w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    const out = new Float32Array(soup.length);
    for (let i = 0; i < soup.length; i += 3) {
      out[i] = soup[i] - lo[0] + x;
      out[i + 1] = soup[i + 1] - lo[1] + y;
      out[i + 2] = soup[i + 2] - lo[2];
    }
    x += w + gap;
    rowH = Math.max(rowH, d);
    return out;
  });
}
