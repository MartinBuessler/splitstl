// Colour lithophane for multi-filament printers (Bambu AMS, Prusa MMU…), the CMYW technique: a white lithophane
// carries the brightness (thick = dark, as usual) and thin cyan, magenta, yellow (and optionally black) layers in
// front of it carry the colour, each from 0 to `layer` mm thick per pixel, stacked in a fixed order.
//
// - Flat panels print lying down, colour layers first on the bed: you look at the smooth bed side, the white relief
//   faces the light. The picture is mirrored so that it reads the right way from that side.
// - Curved panels and cylinders print standing: white relief inside (towards the light), colour layers outside.
//
// Every body is a closed solid on its own. Neighbouring bodies share their touching surface vertex for vertex, so
// they touch without overlapping. Where a colour is absent its layer is COLOR_EPS thick (well under half a print
// layer, so slicers print nothing there): the body keeps a volume everywhere instead of pinching to zero.
// The colour layers use a grid `f` times coarser than the white relief: the eye needs far less detail in colour than in
// brightness (the chroma subsampling of JPEG), and it keeps the 3MF small. Every coarse sample is also a fine sample
// and both grids split their cells along the same diagonal, so a fine triangle never straddles a coarse one.
import { LAMP, type LampBase } from './lithophane';
import type { MeshData } from './types';

export type ColorShape = 'flat' | 'curved' | 'cylinder';
export type FilamentKey = 'white' | 'cyan' | 'magenta' | 'yellow' | 'black';

/** Slicer filament slot (1-based), name in the 3MF and display colour of each filament. */
export const FILAMENTS: Record<FilamentKey, { slot: number; name: string; color: string }> = {
  white: { slot: 1, name: 'White', color: '#FFFFFF' },
  cyan: { slot: 2, name: 'Cyan', color: '#00AEEF' },
  magenta: { slot: 3, name: 'Magenta', color: '#EC008C' },
  yellow: { slot: 4, name: 'Yellow', color: '#FFF200' },
  black: { slot: 5, name: 'Black', color: '#000000' },
};

/** Thickness of a colour layer where its colour is absent, mm. */
export const COLOR_EPS = 0.01;
/** Target spacing of the colour grid, mm (a nozzle and a half); it is at least twice as coarse as the white relief. */
export const COLOR_STEP = 0.6;
/** Below this brightness the optional black layer starts. */
const BLACK_FROM = 0.12;

/** The photo in colour: r, g, b in 0..1 per sample, row 0 = top, column 0 = left. */
export interface RGBPicture {
  cols: number;
  rows: number;
  rgb: Float32Array;
}

/**
 * Splits a pixel into the brightness the white body carries (the HSV value: the colour layers already take away the
 * other channels) and the optical density 0..1 of each colour layer. A cyan layer of density d lets 10^-d of the red
 * through, so the layers reproduce the colour at full brightness; densities stop at 1 (10 % left).
 * The colour fades out in the darkest pixels, where noise would otherwise turn into strong colour.
 */
export function separate(r: number, g: number, b: number, black: boolean) {
  const v = Math.max(r, g, b);
  const fade = Math.min(1, Math.max(0, (v - 0.03) / 0.09));
  const density = (ch: number) => (v <= 0 ? 0 : Math.min(1, -Math.log10(Math.max(0.1, 1 - fade * (1 - ch / v)))));
  return { value: v, c: density(r), m: density(g), y: density(b), k: black ? Math.min(1, Math.max(0, 1 - v / BLACK_FROM)) : 0 };
}

export interface ColorGrid {
  /** Fine (white) grid. */
  cols: number;
  rows: number;
  /** Coarse (colour) grid. */
  ccols: number;
  crows: number;
  /** Fine steps per coarse step. */
  f: number;
  /** Cylinder: columns wrap round (no sample at u = 1). */
  periodic: boolean;
  /** Height of the picture, mm. */
  H: number;
}

/** Fine and coarse grids over a W-wide picture, every coarse sample on a fine one, at most `maxSamples` fine samples. */
export function colorGrid(W: number, aspect: number, res: number, periodic: boolean, maxSamples: number): ColorGrid {
  const H = W / aspect;
  let step = Math.max(0.1, res);
  for (;;) {
    const f = Math.max(2, Math.round(COLOR_STEP / step));
    const cu = Math.max(periodic ? 8 : 2, Math.round(W / (f * step)));
    const cv = Math.max(2, Math.round(H / (f * step)));
    const cols = periodic ? f * cu : f * cu + 1, rows = f * cv + 1;
    if (cols * rows <= maxSamples || step > 4) return { cols, rows, ccols: periodic ? cu : cu + 1, crows: cv + 1, f, periodic, H };
    step *= Math.sqrt((cols * rows) / maxSamples) * 1.01;
  }
}

export interface ColorOptions {
  shape: ColorShape;
  /** Width of the picture, mm (the arc length of a curved panel, the circumference of a cylinder). */
  W: number;
  arcDeg: number;
  /** White body thickness for light and dark areas, mm. */
  tmin: number;
  tmax: number;
  /** Maximum thickness of each colour layer, mm. */
  layer: number;
  black: boolean;
  /** Solid white frame without colour, mm (cylinder: top and bottom only). */
  border: number;
  /** Fine sample spacing, mm. */
  res: number;
  maxSamples: number;
  /** Width / height of the photo. */
  aspect: number;
  picture: (cols: number, rows: number) => RGBPicture;
  /** Cylinder only: night-light base, as a separate white part under the tube. */
  base?: LampBase | null;
}

export interface ColorBody {
  key: FilamentKey | 'base';
  name: string;
  color: string;
  slot: number;
  mesh: MeshData;
}

export interface ColorLithophane {
  bodies: ColorBody[];
  grid: ColorGrid;
  /** White thickness per fine sample, colour thickness per coarse sample (grid order, mm). */
  white: Float32Array;
  layers: { key: FilamentKey; thick: Float32Array }[];
  layerMax: number;
  /** Bounding box of all bodies, mm. */
  size: [number, number, number];
  /** Opening of the base (cylinder lamp), mm. */
  opening: number;
  /** What it looks like against a warm white light, as seen by the viewer (RGBA, fine grid). */
  preview: { cols: number; rows: number; rgba: Uint8ClampedArray };
  /**
   * For the 3D view only: a thin coloured sheet just outside the viewing side (under a flat panel, outside a curved
   * one), each vertex in the colour the layers let through there. Not part of the print.
   */
  skin: () => { soup: Float32Array; colors: Float32Array };
}

const TAU = 2 * Math.PI;

/** A surface of the stack: an offset per sample of the fine or coarse grid, or a constant offset (few triangles). */
type Surface = { fine: boolean; off: Float64Array } | { fine: false; off: number };
type Chain = { s: number; id: number }[];

/** Builds the white body, the colour layers and (cylinder lamp) the base. */
export function colorLithophane(o: ColorOptions): ColorLithophane {
  const periodic = o.shape === 'cylinder', mirror = o.shape === 'flat';
  const tmin = Math.max(0.2, o.tmin), tmax = Math.max(tmin + 0.2, o.tmax);
  const layerMax = Math.min(2, Math.max(0.1, o.layer));
  const W = Math.max(20, o.W);
  const grid = colorGrid(W, o.aspect, o.res, periodic, o.maxSamples);
  const { cols, rows, ccols, crows, f, H } = grid;
  const den = periodic ? cols : cols - 1, cden = periodic ? ccols : ccols - 1;
  const border = Math.max(0, o.border);
  const inBorder = (a: number, b: number) => {
    const x = a * W, y = b * H;
    return (periodic ? Math.min(y, H - y) : Math.min(x, W - x, y, H - y)) < border;
  };
  // Pictures in image order; the grid column q shows image column q, or its mirror for a flat panel.
  const fine = o.picture(cols, rows), coarse = o.picture(ccols, crows);
  const at = (p: RGBPicture, q: number, r: number) => (r * p.cols + (mirror ? p.cols - 1 - q : q)) * 3;

  const white = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      const i = at(fine, q, r);
      const v = Math.max(fine.rgb[i], fine.rgb[i + 1], fine.rgb[i + 2]);
      white[r * cols + q] = inBorder(q / den, r / (rows - 1)) ? tmax : tmin + (1 - v) * (tmax - tmin);
    }
  const keys: FilamentKey[] = o.black ? ['cyan', 'magenta', 'yellow', 'black'] : ['cyan', 'magenta', 'yellow'];
  const layers = keys.map((key) => ({ key, thick: new Float32Array(ccols * crows) }));
  for (let r = 0; r < crows; r++)
    for (let q = 0; q < ccols; q++) {
      if (inBorder(q / cden, r / (crows - 1))) continue;
      const i = at(coarse, q, r);
      const s = separate(coarse.rgb[i], coarse.rgb[i + 1], coarse.rgb[i + 2], o.black);
      const d = [s.c, s.m, s.y, s.k];
      layers.forEach((l, k) => (l.thick[r * ccols + q] = layerMax * d[k]));
    }

  // Stacked offsets along the stacking direction: S[0] = 0, S[k] = S[k-1] + COLOR_EPS + thickness of layer k.
  const S: Float64Array[] = [new Float64Array(ccols * crows)];
  for (const l of layers) {
    const prev = S[S.length - 1], next = new Float64Array(ccols * crows);
    for (let i = 0; i < next.length; i++) next[i] = prev[i] + COLOR_EPS + l.thick[i];
    S.push(next);
  }
  const top = S[S.length - 1];
  /** A coarse field at a fine sample, linear on the coarse triangle that holds it. */
  const interp = (F: ArrayLike<number>, q: number, r: number) => {
    const Q = Math.min(Math.floor(q / f), ccols - (periodic ? 1 : 2)), R = Math.min(Math.floor(r / f), crows - 2);
    const a = (q - Q * f) / f, b = (r - R * f) / f;
    const Q1 = periodic ? (Q + 1) % ccols : Q + 1;
    const s00 = F[R * ccols + Q], s10 = F[R * ccols + Q1], s01 = F[(R + 1) * ccols + Q], s11 = F[(R + 1) * ccols + Q1];
    return a + b <= 1 ? s00 + a * (s10 - s00) + b * (s01 - s00) : s11 + (1 - a) * (s01 - s11) + (1 - b) * (s10 - s11);
  };

  // Parameter space: a across the picture (grid columns), b down the picture, d along the stacking direction (up for
  // a flat panel, outwards for curved shapes).
  const arc = o.shape === 'flat' ? 0 : periodic ? TAU : (Math.min(300, Math.max(30, o.arcDeg)) * Math.PI) / 180;
  const Rad = arc ? W / arc : 0;
  // Curved shapes carry the white relief inside the radius: it needs room.
  if (arc && Rad < tmax + 2) throw new Error('color_too_small');
  const withBase = periodic && !!o.base;
  const z0 = withBase ? LAMP.height : 0;
  const place = (a: number, b: number, d: number): [number, number, number] => {
    if (!arc) return [a * W, H - b * H, d];
    const th = -Math.PI / 2 - arc / 2 + a * arc, rad = Rad + d;
    return [rad * Math.cos(th), rad * Math.sin(th), H - b * H + z0];
  };

  /** One closed body between two surfaces (lower = towards the start of the stack). */
  const body = (lower: Surface, upper: Surface): MeshData => {
    const P: number[] = [], T: number[] = [];
    const v = (a: number, b: number, d: number) => {
      const p = place(a, b, d);
      P.push(p[0], p[1], p[2]);
      return P.length / 3 - 1;
    };
    const tri = (x: number, y: number, z: number, flip: boolean) => (flip ? T.push(x, z, y) : T.push(x, y, z));
    // Returns the boundary chains of a surface: b = 0 and b = 1 (along a), a = 0 and a = 1 (along b).
    const surface = (s: Surface, up: boolean) => {
      const flip = !up;
      if (typeof s.off === 'number') {
        const d = s.off;
        if (!arc) {
          const c00 = v(0, 0, d), c10 = v(1, 0, d), c01 = v(0, 1, d), c11 = v(1, 1, d);
          tri(c01, c10, c11, flip);
          tri(c01, c00, c10, flip);
          return { b0: [{ s: 0, id: c00 }, { s: 1, id: c10 }], b1: [{ s: 0, id: c01 }, { s: 1, id: c11 }], a0: [{ s: 0, id: c00 }, { s: 1, id: c01 }], a1: [{ s: 0, id: c10 }, { s: 1, id: c11 }] };
        }
        // Constant offset on a curved shape: vertical strips, one per coarse column.
        const tops: number[] = [], bots: number[] = [];
        for (let q = 0; q < ccols; q++) {
          tops.push(v(q / cden, 0, d));
          bots.push(v(q / cden, 1, d));
        }
        const last = periodic ? ccols : ccols - 1;
        for (let q = 0; q < last; q++) {
          const q1 = (q + 1) % ccols;
          tri(bots[q], tops[q1], bots[q1], flip);
          tri(bots[q], tops[q], tops[q1], flip);
        }
        const along = (ids: number[]): Chain => {
          const c = ids.map((id, q) => ({ s: q / cden, id }));
          if (periodic) c.push({ s: 1, id: ids[0] });
          return c;
        };
        return { b0: along(tops), b1: along(bots), a0: [{ s: 0, id: tops[0] }, { s: 1, id: bots[0] }], a1: [{ s: 0, id: tops[ccols - 1] }, { s: 1, id: bots[ccols - 1] }] };
      }
      const nc = s.fine ? cols : ccols, nr = s.fine ? rows : crows, dn = s.fine ? den : cden;
      const off = s.off;
      const ids = new Int32Array(nc * nr);
      for (let r = 0; r < nr; r++) for (let q = 0; q < nc; q++) ids[r * nc + q] = v(q / dn, r / (nr - 1), off[r * nc + q]);
      const last = periodic ? nc : nc - 1;
      for (let r = 0; r < nr - 1; r++)
        for (let q = 0; q < last; q++) {
          const q1 = (q + 1) % nc;
          const A = ids[r * nc + q], B = ids[r * nc + q1], C = ids[(r + 1) * nc + q1], D = ids[(r + 1) * nc + q];
          tri(D, B, C, flip);
          tri(D, A, B, flip);
        }
      const row = (r: number): Chain => {
        const c: Chain = [];
        for (let q = 0; q < nc; q++) c.push({ s: q / dn, id: ids[r * nc + q] });
        if (periodic) c.push({ s: 1, id: ids[r * nc] });
        return c;
      };
      const col = (q: number): Chain => Array.from({ length: nr }, (_, r) => ({ s: r / (nr - 1), id: ids[r * nc + q] }));
      return { b0: row(0), b1: row(nr - 1), a0: col(0), a1: col(nc - 1) };
    };
    const lo = surface(lower, false), hi = surface(upper, true);
    // Side wall between the two boundary chains of one side.
    const wall = (l: Chain, h: Chain, flip: boolean) => {
      let i = 0, j = 0;
      while (i < l.length - 1 || j < h.length - 1) {
        if (j >= h.length - 1 || (i < l.length - 1 && l[i + 1].s <= h[j + 1].s)) {
          tri(l[i].id, l[i + 1].id, h[j].id, flip);
          i++;
        } else {
          tri(l[i].id, h[j + 1].id, h[j].id, flip);
          j++;
        }
      }
    };
    wall(lo.b0, hi.b0, false);
    wall(lo.b1, hi.b1, true);
    if (!periodic) {
      wall(lo.a0, hi.a0, true);
      wall(lo.a1, hi.a1, false);
    }
    return oriented({ positions: new Float32Array(P), indices: new Uint32Array(T) });
  };

  const bodies: ColorBody[] = [];
  const add = (key: FilamentKey, mesh: MeshData) => bodies.push({ key, ...FILAMENTS[key], mesh });
  const zero: Surface = { fine: false, off: 0 };
  if (!arc) {
    // Flat: colour layers from the bed up, then the white relief on top of them.
    const wTop = new Float64Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) wTop[r * cols + q] = interp(top, q, r) + white[r * cols + q];
    add('white', body({ fine: false, off: top }, { fine: true, off: wTop }));
    layers.forEach((l, k) => add(l.key, body(k ? { fine: false, off: S[k] } : zero, { fine: false, off: S[k + 1] })));
  } else {
    // Curved: the white relief inside, then the colour layers outwards.
    const wIn = new Float64Array(cols * rows);
    for (let i = 0; i < wIn.length; i++) wIn[i] = -white[i];
    add('white', body({ fine: true, off: wIn }, zero));
    layers.forEach((l, k) => add(l.key, body(k ? { fine: false, off: S[k] } : zero, { fine: false, off: S[k + 1] })));
  }
  let opening = 0;
  if (withBase) {
    let outer = 0;
    for (let i = 0; i < top.length; i++) outer = Math.max(outer, top[i]);
    const Rp = Math.max(1, Math.min(o.base!.light / 2, Rad - tmax - LAMP.wall));
    opening = 2 * Rp;
    bodies.push({ key: 'base', name: 'Base', color: FILAMENTS.white.color, slot: FILAMENTS.white.slot, mesh: lampBase(Rad + outer + LAMP.lip, Rp, o.base!.mode, Math.max(96, Math.min(720, Math.round((W + 40) / 0.6)))) });
  }

  // Bounding box and backlit preview.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies)
    for (let i = 0; i < b.mesh.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], b.mesh.positions[i + k]);
        hi[k] = Math.max(hi[k], b.mesh.positions[i + k]);
      }
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  const kw = 1.3, ea = Math.exp(-kw * tmin), eb = Math.exp(-kw * tmax);
  for (let r = 0; r < rows; r++)
    for (let q = 0; q < cols; q++) {
      const lum = Math.max(0, Math.min(1, (Math.exp(-kw * white[r * cols + q]) - eb) / (ea - eb)));
      const t = layers.map((l) => interp(l.thick, q, r) / layerMax);
      const kk = o.black ? Math.pow(10, -3 * t[3]) : 1;
      const x = mirror ? cols - 1 - q : q, p = (r * cols + x) * 4;
      rgba[p] = 255 * lum * kk * Math.pow(10, -t[0]);
      rgba[p + 1] = 247 * lum * kk * Math.pow(10, -t[1]);
      rgba[p + 2] = 232 * lum * kk * Math.pow(10, -t[2]);
      rgba[p + 3] = 255;
    }
  return {
    bodies,
    grid,
    white,
    layers,
    layerMax,
    size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
    opening,
    preview: { cols, rows, rgba },
    skin: () => {
      const n = ccols * crows;
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      for (let r = 0; r < crows; r++)
        for (let q = 0; q < ccols; q++) {
          const i = r * ccols + q;
          pos.set(place(q / cden, r / (crows - 1), arc ? top[i] + 0.03 : -0.03), i * 3);
          const t = layers.map((l) => l.thick[i] / layerMax);
          const kk = o.black ? Math.pow(10, -3 * t[3]) : 1;
          col.set([kk * Math.pow(10, -t[0]), kk * Math.pow(10, -t[1]), kk * Math.pow(10, -t[2])], i * 3);
        }
      const last = periodic ? ccols : ccols - 1;
      const soup = new Float32Array(last * (crows - 1) * 18), colors = new Float32Array(soup.length);
      let k = 0;
      const put = (i: number) => {
        soup.set(pos.subarray(i * 3, i * 3 + 3), k);
        colors.set(col.subarray(i * 3, i * 3 + 3), k);
        k += 3;
      };
      for (let r = 0; r < crows - 1; r++)
        for (let q = 0; q < last; q++) {
          const q1 = (q + 1) % ccols;
          const A = r * ccols + q, B = r * ccols + q1, C = (r + 1) * ccols + q1, D = (r + 1) * ccols + q;
          [D, B, C, D, A, B].forEach(put);
        }
      return { soup, colors };
    },
  };
}

/** Flips every triangle of an indexed mesh if it encloses a negative volume, so normals point outwards. */
function oriented(m: MeshData): MeshData {
  const p = m.positions, t = m.indices;
  let vol = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  if (vol < 0)
    for (let i = 0; i < t.length; i += 3) {
      const x = t[i + 1];
      t[i + 1] = t[i + 2];
      t[i + 2] = x;
    }
  return m;
}

/**
 * Night-light base for the colour cylinder: a disc of radius Rb, LAMP.height thick, with a recess (closed bottom) or a
 * hole of radius Rp for an LED tea light. The tube stands on its top face, as a separate white part.
 */
export function lampBase(Rb: number, Rp: number, mode: 'recess' | 'hole', n: number): MeshData {
  const P: number[] = [], T: number[] = [];
  const hb = LAMP.height, dp = mode === 'recess' ? LAMP.recess : hb;
  const ring = (r: number, z: number) =>
    Array.from({ length: n }, (_, k) => {
      P.push(r * Math.cos((k * TAU) / n), r * Math.sin((k * TAU) / n), z);
      return P.length / 3 - 1;
    });
  const oTop = ring(Rb, hb), oBot = ring(Rb, 0), iTop = ring(Rp, hb), iBot = ring(Rp, hb - dp);
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    T.push(oBot[k], oBot[k1], oTop[k1], oBot[k], oTop[k1], oTop[k]); // outer wall
    T.push(iTop[k], oTop[k1], iTop[k1], iTop[k], oTop[k], oTop[k1]); // top ring
    T.push(iBot[k], iTop[k1], iBot[k1], iBot[k], iTop[k], iTop[k1]); // recess or hole wall
  }
  if (mode === 'recess') {
    P.push(0, 0, hb - dp, 0, 0, 0);
    const cf = P.length / 3 - 2, cb = cf + 1;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      T.push(cf, iBot[k], iBot[k1]); // recess floor, facing up
      T.push(cb, oBot[k1], oBot[k]); // bottom, facing down
    }
  } else
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      T.push(iBot[k], oBot[k1], oBot[k], iBot[k], iBot[k1], oBot[k1]); // bottom ring, facing down
    }
  return oriented({ positions: new Float32Array(P), indices: new Uint32Array(T) });
}
