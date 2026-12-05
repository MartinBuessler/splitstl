// QR code plates and signs for 3D printing: the QR payloads (Wi-Fi, vCard, e-mail, phone, URL) and the plate
// geometry (manifold-3d cross-sections, extruded). Raised marks give a plate + code pair of bodies (two colours,
// one object each in the 3MF); inset marks give a dark base + a light face with the marks cut through it, so a
// single filament change at the top of the base prints the code. Everything is in mm, y up, plate centred on 0.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';

export type Pt = [number, number];
export type Ring = Pt[];

// ---------------------------------------------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------------------------------------------

export interface WifiContent {
  kind: 'wifi';
  ssid: string;
  password: string;
  security: 'WPA' | 'WEP' | 'nopass';
  hidden: boolean;
}
export interface VCardContent {
  kind: 'vcard';
  first: string;
  last: string;
  org: string;
  title: string;
  phone: string;
  email: string;
  url: string;
  street: string;
  city: string;
  zip: string;
  country: string;
}
export type QrContent =
  | { kind: 'url'; text: string }
  | WifiContent
  | VCardContent
  | { kind: 'email'; to: string; subject: string; body: string }
  | { kind: 'phone'; number: string };

/** Wi-Fi fields escape \ ; , : and " with a backslash (ZXing "WIFI:" format, read by iOS and Android cameras). */
const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
/** vCard 3.0 text values escape \ , ; and newlines. */
const vEsc = (s: string) => s.trim().replace(/([\\,;])/g, '\\$1').replace(/\r?\n/g, '\\n');

/** The text stored in the QR code. */
export function qrPayload(c: QrContent): string {
  switch (c.kind) {
    case 'url':
      return c.text.trim();
    case 'wifi': {
      const t = c.security === 'nopass' ? 'nopass' : c.security;
      const pass = c.security === 'nopass' ? '' : `P:${wifiEsc(c.password)};`;
      return `WIFI:T:${t};S:${wifiEsc(c.ssid)};${pass}${c.hidden ? 'H:true;' : ''};`;
    }
    case 'vcard': {
      const name = [c.first, c.last].map((s) => s.trim()).filter(Boolean).join(' ');
      const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(c.last)};${vEsc(c.first)};;;`, `FN:${vEsc(name || c.org)}`];
      if (c.org.trim()) lines.push(`ORG:${vEsc(c.org)}`);
      if (c.title.trim()) lines.push(`TITLE:${vEsc(c.title)}`);
      if (c.phone.trim()) lines.push(`TEL;TYPE=CELL:${c.phone.replace(/[^\d+]/g, '')}`);
      if (c.email.trim()) lines.push(`EMAIL:${c.email.trim()}`);
      if (c.url.trim()) lines.push(`URL:${c.url.trim()}`);
      if (c.street.trim() || c.city.trim() || c.zip.trim() || c.country.trim()) lines.push(`ADR:;;${vEsc(c.street)};${vEsc(c.city)};;${vEsc(c.zip)};${vEsc(c.country)}`);
      lines.push('END:VCARD');
      return lines.join('\r\n');
    }
    case 'email': {
      const q = [c.subject.trim() && `subject=${encodeURIComponent(c.subject.trim())}`, c.body.trim() && `body=${encodeURIComponent(c.body.trim())}`].filter(Boolean);
      return `mailto:${c.to.trim()}${q.length ? '?' + q.join('&') : ''}`;
    }
    case 'phone':
      return `tel:${c.number.replace(/[^\d+*#]/g, '')}`;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Plate layout and geometry
// ---------------------------------------------------------------------------------------------------------------

export interface PlateOptions {
  mode: 'qr' | 'sign';
  /** QR modules, row by row from the top (1 = dark), `size` × `size`. Required in qr mode. */
  matrix?: { size: number; dark: Uint8Array };
  /** Quiet zone around the code, in modules. */
  quiet: number;
  /** QR mode: plate width (code + quiet zone), mm. */
  width: number;
  shape: 'rect' | 'tag';
  radius: number;
  thickness: number;
  /** Height of raised marks, or depth of inset marks. */
  relief: number;
  style: 'raised' | 'inset';
  /** Outlines of the text (one entry per glyph shape: outer ring then holes), at the wanted size. */
  text: Ring[][] | null;
  textPos: 'above' | 'below';
  icon: 'none' | 'wifi';
  mount: 'none' | 'hole' | 'stand';
  holeD: number;
  /** Sign mode: width of the raised border (0 = none). */
  border: number;
  /** Sign mode: text height (cap height) used to size the icon and the padding. */
  cap?: number;
}

export interface PlateBody {
  name: string;
  soup: Float32Array;
  color: string;
}

export interface PlateResult {
  /** 3MF bodies: plate + marks (raised) or base + face (inset), then the stand if any. */
  bodies: PlateBody[];
  /** One closed solid per part, for STL: the plate with its marks, then the stand. */
  solids: Float32Array[];
  size: [number, number, number];
  /** QR mode: module size, mm. */
  module: number;
  /** Height where the second colour starts (filament change for single-nozzle printers). */
  swapZ: number;
  /** Text was scaled down to fit the plate (factor < 1). */
  textScale: number;
  /** Plate width needed for 1.2 mm modules (QR mode). */
  minWidth: number;
  /** QR mode: top-left corner of the code (first module), mm. */
  code: { left: number; top: number } | null;
}

/** Smallest module a 0.4 mm nozzle prints cleanly enough to scan. */
export const MIN_MODULE = 1.2;
const LIGHT = '#e9e4d8';
const DARK = '#1f2a36';
const STAND = '#b9ab8f';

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

function ringArea(r: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}

function ringsBox(rings: Ring[][]): { min: Pt; max: Pt } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of rings) for (const r of s) for (const [x, y] of r) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return x0 === Infinity ? null : { min: [x0, y0], max: [x1, y1] };
}

/** Glyph rings scaled by `s` and moved so their box centre lands on (cx, cy). */
function placeRings(rings: Ring[][], s: number, cx: number, cy: number): Ring[][] {
  const b = ringsBox(rings)!;
  const ox = (b.min[0] + b.max[0]) / 2, oy = (b.min[1] + b.max[1]) / 2;
  return rings.map((shape) => shape.map((r) => r.map(([x, y]) => [cx + (x - ox) * s, cy + (y - oy) * s] as Pt)));
}

function textSection(w: ManifoldToplevel, scope: Scope, rings: Ring[][]): CrossSection | null {
  const parts = rings.filter((s) => s.length && s[0].length >= 3).map((s) => scope.keep(new w.CrossSection(s, 'EvenOdd')));
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : scope.keep(w.CrossSection.union(parts));
}

function roundedRect(w: ManifoldToplevel, scope: Scope, cx: number, cy: number, width: number, height: number, r: number): CrossSection {
  r = Math.max(0, Math.min(r, width / 2 - 0.01, height / 2 - 0.01));
  const core = scope.keep(w.CrossSection.square([width - 2 * r, height - 2 * r], true));
  const out = r > 0.01 ? scope.keep(core.offset(r, 'Round', 2, 48)) : core;
  return scope.keep(out.translate(cx, cy));
}

function circle(w: ManifoldToplevel, scope: Scope, cx: number, cy: number, r: number, seg = 48): CrossSection {
  return scope.keep(scope.keep(w.CrossSection.circle(r, seg)).translate(cx, cy));
}

/** Wi-Fi symbol (a dot and three arcs with round ends), `size` mm tall, bottom centre at (cx, y0). */
export function wifiRings(cx: number, y0: number, size: number): Ring[][] {
  // Unit design: dot radius 0.12, ring width 0.14, gaps 0.15, arcs over 90°; total height 1.11 → scaled to `size`.
  const k = size / 1.11;
  const c: Pt = [cx, y0 + 0.12 * k];
  const shapes: Ring[][] = [];
  const disc = (x: number, y: number, r: number): Ring => Array.from({ length: 32 }, (_, i) => [x + r * Math.cos((i / 32) * 2 * Math.PI), y + r * Math.sin((i / 32) * 2 * Math.PI)] as Pt);
  shapes.push([disc(c[0], c[1], 0.12 * k)]);
  for (let i = 0; i < 3; i++) {
    const ri = (0.27 + i * 0.29) * k, ro = ri + 0.14 * k;
    const ring: Ring = [];
    const n = 24;
    for (let j = 0; j <= n; j++) {
      const a = Math.PI / 4 + (j / n) * (Math.PI / 2);
      ring.push([c[0] + ro * Math.cos(a), c[1] + ro * Math.sin(a)]);
    }
    for (let j = n; j >= 0; j--) {
      const a = Math.PI / 4 + (j / n) * (Math.PI / 2);
      ring.push([c[0] + ri * Math.cos(a), c[1] + ri * Math.sin(a)]);
    }
    shapes.push([ring]);
    const rm = (ri + ro) / 2, rr = (ro - ri) / 2;
    for (const a of [Math.PI / 4, (3 * Math.PI) / 4]) shapes.push([disc(c[0] + rm * Math.cos(a), c[1] + rm * Math.sin(a), rr)]);
  }
  return shapes;
}
/** Width of the Wi-Fi symbol for a height. */
export const wifiWidth = (size: number) => 2 * (0.27 + 2 * 0.29 + 0.14) * Math.cos(Math.PI / 4) * (size / 1.11) + 0.14 * (size / 1.11);

/** Dark modules as rectangles (row runs merged down identical columns), slightly grown so diagonal neighbours overlap. */
function moduleRects(size: number, dark: Uint8Array, left: number, top: number, m: number, grow: number): Ring[] {
  const open = new Map<string, { x0: number; x1: number; y0: number; y1: number }>();
  const out: Ring[] = [];
  const close = (r: { x0: number; x1: number; y0: number; y1: number }) => {
    const ax = left + r.x0 * m - grow, bx = left + r.x1 * m + grow;
    const ay = top - r.y1 * m - grow, by = top - r.y0 * m + grow;
    out.push([[ax, ay], [bx, ay], [bx, by], [ax, by]]);
  };
  for (let y = 0; y <= size; y++) {
    const runs = new Set<string>();
    if (y < size) {
      for (let x = 0; x < size; ) {
        if (!dark[y * size + x]) {
          x++;
          continue;
        }
        let e = x;
        while (e < size && dark[y * size + e]) e++;
        const key = `${x},${e}`;
        runs.add(key);
        const r = open.get(key);
        if (r) r.y1 = y + 1;
        else open.set(key, { x0: x, x1: e, y0: y, y1: y + 1 });
        x = e;
      }
    }
    for (const [key, r] of open) if (!runs.has(key)) {
      close(r);
      open.delete(key);
    }
  }
  return out;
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
  if (m.status() !== 'NoError' || m.isEmpty()) throw new Error(`${what}_failed`);
  return m;
}

/**
 * Builds the plate. QR mode: the code fills `width` (module = width / (size + 2 quiet)); an optional text line
 * (and Wi-Fi icon) sits in a band above or below. Sign mode: the plate grows around the text (and icon), with an
 * optional raised border. Both: rounded rectangle or keychain tag, hanging hole band, or a separate slot stand.
 */
export function buildPlate(w: ManifoldToplevel, o: PlateOptions): PlateResult {
  const scope = new Scope();
  try {
    return build(w, scope, o);
  } finally {
    scope.free();
  }
}

function build(w: ManifoldToplevel, scope: Scope, o: PlateOptions): PlateResult {
  const T = Math.max(0.8, o.thickness);
  const relief = Math.max(0.2, Math.min(o.relief, o.style === 'inset' ? T - 0.4 : 20));
  const holeD = Math.max(2, o.holeD);
  const holeWall = Math.max(2, holeD * 0.5);
  const mount = o.shape === 'tag' ? 'none' : o.mount;
  const marks: Ring[][] = []; // every dark mark except the QR modules: text, icon, border
  let qrRects: Ring[] = [];
  let W: number, H: number, m = 0, textScale = 1, minWidth = 0;
  let code: { left: number; top: number } | null = null;
  const hb = mount === 'hole' ? holeD + 2 * holeWall : 0;
  const textBox = o.text && o.text.length ? ringsBox(o.text) : null;
  const textW = textBox ? textBox.max[0] - textBox.min[0] : 0;
  const textH = textBox ? textBox.max[1] - textBox.min[1] : 0;
  let holeY = 0;

  if (o.mode === 'qr') {
    if (!o.matrix) throw new Error('no_matrix');
    const N = o.matrix.size, q = Math.max(0, o.quiet);
    W = Math.max(10, o.width);
    m = W / (N + 2 * q);
    minWidth = MIN_MODULE * (N + 2 * q);
    const qz = q * m;
    const margin = Math.max(qz, 2);
    // The text line (with the icon on its left) must fit inside the margins.
    const hasIcon = o.icon === 'wifi';
    let lineH = textBox ? textH : hasIcon ? Math.max(6, W * 0.12) : 0;
    const iconH = textBox ? lineH * 1.25 : lineH;
    const gap = textBox && hasIcon ? lineH * 0.45 : 0;
    const lineW = (hasIcon ? wifiWidth(iconH) : 0) + gap + textW;
    const avail = W - 2 * margin;
    if (lineW > avail && lineW > 0) {
      textScale = avail / lineW;
      lineH *= textScale;
    }
    const iconHs = iconH * textScale;
    const bandH = lineH || iconHs ? Math.max(lineH, iconHs) + margin : 0;
    H = W + bandH + hb;
    const top = H / 2;
    let y = top - hb;
    if (hb) holeY = top - hb / 2;
    let lineCY = 0;
    if (bandH && o.textPos === 'above') {
      lineCY = y - margin - Math.max(lineH, iconHs) / 2;
      y -= bandH;
    }
    const codeTop = y - qz, codeLeft = -W / 2 + qz;
    code = { left: codeLeft, top: codeTop };
    y -= W;
    // Below: the band under the code region (its quiet zone already separates the caption from the code).
    if (bandH && o.textPos !== 'above') lineCY = y - Math.max(lineH, iconHs) / 2;
    qrRects = moduleRects(N, o.matrix.dark, codeLeft, codeTop, m, Math.min(0.02, m * 0.02));
    if (bandH) {
      const iw = hasIcon ? wifiWidth(iconHs) : 0;
      const total = iw + gap * textScale + textW * textScale;
      let x = -total / 2;
      if (hasIcon) {
        marks.push(...wifiRings(x + iw / 2, lineCY - iconHs / 2, iconHs));
        x += iw + gap * textScale;
      }
      if (textBox) marks.push(...placeRings(o.text!, textScale, x + (textW * textScale) / 2, lineCY));
    }
  } else {
    // Sign: content = icon + text block, then padding, border gap and border.
    const cap = o.cap ?? Math.max(5, textH * 0.6);
    const hasIcon = o.icon === 'wifi';
    const iconH = hasIcon ? (textBox ? Math.min(textH, cap * 2) : cap * 2) : 0;
    const gap = hasIcon && textBox ? cap * 0.6 : 0;
    const iw = hasIcon ? wifiWidth(iconH) : 0;
    const contentW = iw + gap + textW, contentH = Math.max(textH, iconH);
    if (!contentW) throw new Error('empty_sign');
    const pad = Math.max(3, cap * 0.3);
    const b = Math.max(0, o.border), bGap = b ? Math.max(1.5, Math.min(4, cap * 0.12)) : 0;
    W = contentW + 2 * (pad + b + bGap);
    const innerH = contentH + 2 * (pad + b + bGap);
    H = innerH + hb;
    const top = H / 2;
    if (hb) holeY = top - hb / 2;
    const cy = top - hb - innerH / 2;
    let x = -contentW / 2;
    if (hasIcon) {
      marks.push(...wifiRings(x + iw / 2, cy - iconH / 2, iconH));
      x += iw + gap;
    }
    if (textBox) marks.push(...placeRings(o.text!, 1, x + textW / 2, cy));
    if (b) {
      const r = Math.max(0, o.radius - bGap);
      const outer = roundedRect(w, scope, 0, cy, W - 2 * bGap, innerH - 2 * bGap, r);
      const inner = roundedRect(w, scope, 0, cy, W - 2 * bGap - 2 * b, innerH - 2 * bGap - 2 * b, Math.max(0, r - b));
      const ring = scope.keep(outer.subtract(inner));
      marks.push(ring.toPolygons().map((poly) => poly.map((p) => [p[0], p[1]] as Pt)));
    }
  }

  // Plate outline (+ tag tab) and its hole.
  let r = o.radius;
  // QR mode: a corner radius under 1.7 modules keeps every quiet-zone module (centre 0.5 module from the edge) on the plate.
  if (o.mode === 'qr') r = Math.min(r, Math.max(0.5, 1.7 * m));
  let outline = roundedRect(w, scope, 0, 0, W, H, r);
  let hole: CrossSection | null = null;
  if (o.shape === 'tag') {
    const R = holeD / 2 + holeWall;
    const cy = H / 2 + R * 0.55;
    const neck = scope.keep(scope.keep(w.CrossSection.square([2 * R, R * 0.55 + Math.min(H / 2, R)], false)).translate(-R, H / 2 - Math.min(H / 2, R)));
    outline = scope.keep(w.CrossSection.union([outline, circle(w, scope, 0, cy, R), neck]));
    hole = circle(w, scope, 0, cy, holeD / 2);
  } else if (mount === 'hole') hole = circle(w, scope, 0, holeY, holeD / 2);
  if (hole) outline = scope.keep(outline.subtract(hole));

  // Dark marks as one cross-section (clipped to the plate so nothing hangs over an edge or a hole).
  const parts: CrossSection[] = [];
  if (qrRects.length) parts.push(scope.keep(new w.CrossSection(qrRects.map((q) => (ringArea(q) < 0 ? [...q].reverse() : q)), 'Positive')));
  const ts = marks.length ? textSection(w, scope, marks) : null;
  if (ts) parts.push(ts);
  if (!parts.length) throw new Error('empty_sign');
  let markSec = parts.length === 1 ? parts[0] : scope.keep(w.CrossSection.union(parts));
  markSec = scope.keep(markSec.intersect(outline));

  const ext = (cs: CrossSection, h: number, z0: number) => scope.keep(scope.keep(cs.extrude(h)).translate([0, 0, z0]));
  const bodies: PlateBody[] = [];
  const solids: Float32Array[] = [];
  let swapZ: number;
  if (o.style === 'raised') {
    const plate = checked(ext(outline, T, 0), 'plate');
    const code = checked(ext(markSec, relief, T), 'marks');
    bodies.push({ name: 'plate', soup: soupOf(plate), color: LIGHT }, { name: o.mode === 'qr' ? 'code' : 'text', soup: soupOf(code), color: DARK });
    solids.push(soupOf(checked(scope.keep(w.Manifold.union([plate, code])), 'union')));
    swapZ = T;
  } else {
    const base = checked(ext(outline, T - relief, 0), 'base');
    const faceSec = scope.keep(outline.subtract(markSec));
    const face = checked(ext(faceSec, relief, T - relief), 'face');
    bodies.push({ name: 'base', soup: soupOf(base), color: DARK }, { name: 'face', soup: soupOf(face), color: LIGHT });
    solids.push(soupOf(checked(scope.keep(w.Manifold.union([base, face])), 'union')));
    swapZ = T - relief;
  }
  const top = o.style === 'raised' ? T + relief : T;
  const box = outline.bounds();
  const plateH = box.max[1] - box.min[1];

  if (mount === 'stand') {
    const stand = checked(standSolid(w, scope, Math.min(Math.max(W * 0.7, 40), W), top + 0.4), 'stand');
    const sb = stand.boundingBox();
    const moved = scope.keep(stand.translate([0, box.min[1] - 8 - sb.max[1], 0]));
    const s = soupOf(moved);
    bodies.push({ name: 'stand', soup: s, color: STAND });
    solids.push(s);
  }
  return { bodies, solids, size: [W, plateH, top], module: m, swapZ, textScale, minWidth, code };
}

/**
 * A slot stand printed on its side: a block with a slot leaning back 15°, as wide as `slot` (the plate thickness
 * with its marks and some clearance), `length` mm long. Profile drawn in (depth, height), extruded along x.
 */
function standSolid(w: ManifoldToplevel, scope: Scope, length: number, slot: number): Manifold {
  const keep = <T extends { delete(): void }>(x: T) => scope.keep(x);
  const D = 34, Hs = 13, dep = 8.5, lean = (15 * Math.PI) / 180;
  const s = slot / Math.cos(lean); // horizontal width of the slanted slot
  const a = 10; // slot opening, from the front
  const dy = -dep * Math.tan(lean);
  const profile: Pt[] = [
    [0, 0],
    [D, 0],
    [D, Hs - 3],
    [D - 3, Hs],
    [a + s, Hs],
    [a + s + dy, Hs - dep],
    [a + dy, Hs - dep],
    [a, Hs],
    [3, Hs],
    [0, Hs - 3],
  ];
  const cs = keep(new w.CrossSection([profile], 'Positive'));
  const solid = keep(cs.extrude(length));
  // (depth, height, along) → (x = along, y = depth, z = height), centred on x.
  return keep(keep(solid.rotate([90, 0, 90])).translate([-length / 2, -D / 2, 0]));
}

/** Rings of THREE-like shapes (`extractPoints`), for text outlines from opentype through three's ShapePath. */
export function shapeRings(shapes: { extractPoints(divisions: number): { shape: { x: number; y: number }[]; holes: { x: number; y: number }[][] } }[], divisions = 6): Ring[][] {
  const clean = (pts: { x: number; y: number }[]): Ring => {
    const r: Ring = pts.map((p) => [p.x, p.y] as Pt);
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    return r;
  };
  return shapes.map((s) => {
    const { shape, holes } = s.extractPoints(divisions);
    return [clean(shape), ...holes.map(clean)].filter((r) => r.length >= 3);
  });
}
