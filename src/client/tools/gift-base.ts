// Gift figurine: puts a figure on a base (round, oval or rectangular) with a name in raised letters in front of it.
// Runs in the browser with manifold-3d: the figure is trimmed where it enters the base, so the parts never overlap and the
// 3MF can print base, figure and name in three colours.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { buildManifold } from '../../shared/engine';
import { manifold, toManifold, toSoup } from './manifold';
import { extrude, loadFont, textShapes } from './text3d';

export interface BaseOptions {
  shape: 'round' | 'oval' | 'rect';
  /** Largest dimension of the figure, mm (any STL is scaled to it, whatever its units). */
  figureSize: number;
  /** Base height, mm. */
  height: number;
  /** Room around the figure, mm. */
  margin: number;
  name: string;
  font: string;
  /** Cap height of the name, mm. */
  textSize: number;
}

export interface GiftBodies {
  base: Float32Array;
  figure: Float32Array;
  name: Float32Array | null;
  /** Overall size, mm. */
  size: [number, number, number];
}

const SINK = 0.8; // the figure goes this deep into the base, so it holds once printed
const BEVEL = 1.2;
const TEXT_DEPTH = 1.2;

let figureCache: { soup: Float32Array; size: number; m: Manifold } | null = null;

/** The figure as a solid at the chosen size, feet at z = 0 and centred on X/Y (cached while soup and size stay the same). */
function figureSolid(w: ManifoldToplevel, soup: Float32Array, size: number): Manifold {
  if (figureCache?.soup === soup && figureCache.size === size) return figureCache.m;
  figureCache?.m.delete();
  let m: Manifold;
  try {
    m = toManifold(w, soup);
  } catch {
    // Any STL from a user: weld, fix and keep the closed shells.
    m = buildManifold(w, soup, []);
  }
  const b = m.boundingBox();
  const k = size / Math.max(1e-6, b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  const moved = m.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]);
  m.delete();
  const placed = moved.scale(k);
  moved.delete();
  figureCache = { soup, size, m: placed };
  return placed;
}

/** Half-sizes of the figure's footprint: its feet, widened to most of its silhouette so it stands steadily. */
function footprint(m: Manifold): [number, number] {
  const b = m.boundingBox();
  const h = b.max[2] - b.min[2];
  const feet = m.trimByPlane([0, 0, -1], -Math.max(2, 0.15 * h));
  const fb = feet.isEmpty() ? b : feet.boundingBox();
  feet.delete();
  const hx = Math.max(Math.abs(fb.min[0]), Math.abs(fb.max[0]), 0.6 * Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])));
  const hy = Math.max(Math.abs(fb.min[1]), Math.abs(fb.max[1]), 0.6 * Math.max(Math.abs(b.min[1]), Math.abs(b.max[1])));
  return [hx, hy];
}

export async function composeGift(figureSoup: Float32Array, o: BaseOptions): Promise<GiftBodies> {
  const w = await manifold();
  const fig = figureSolid(w, figureSoup, o.figureSize);
  const [fx, fy] = footprint(fig);
  const name = o.name.trim().slice(0, 40);
  const band = name ? o.textSize * 1.8 + 4 : 0;
  // Outline centred on the origin; the name band is in front of the figure (−Y, the side the figure faces).
  let ax = fx + o.margin, ay = fy + o.margin;
  if (o.shape === 'round') ax = ay = Math.max(Math.hypot(fx, fy) + o.margin, fy + o.margin + band);
  else ay += band / 2;
  const cy = o.shape === 'round' ? 0 : -band / 2;
  const outline =
    o.shape === 'rect'
      ? w.CrossSection.square([2 * ax - 2 * Math.min(6, ax / 3), 2 * ay - 2 * Math.min(6, ay / 3)], true).offset(Math.min(6, ax / 3, ay / 3), 'Round', 2, 32)
      : w.CrossSection.circle(1, 128).scale([ax, ay]);
  // Slight bevel on the top edge.
  const scale: [number, number] = [Math.max(0.5, 1 - BEVEL / ax), Math.max(0.5, 1 - BEVEL / ay)];
  const baseRaw = outline.extrude(o.height, 0, 0, scale);
  const base = baseRaw.translate([0, cy, 0]);
  baseRaw.delete();
  outline.delete();
  const lifted = fig.translate([0, 0, o.height - SINK]);
  const figure = lifted.subtract(base);
  lifted.delete();

  let nameSoup: Float32Array | null = null;
  if (name) {
    const font = await loadFont(o.font);
    const { shapes, box } = textShapes(font, name, o.textSize);
    const tw = box.max.x - box.min.x, th = box.max.y - box.min.y;
    // Centre of the band in front of the figure, and the width available there.
    const ty = -(fy + band / 2);
    // Width available at the front edge of the text (the outline narrows towards the front on an oval or a disc).
    const front = ty - band / 2 + 2;
    const half = o.shape === 'rect' ? ax - 4 : ax * Math.sqrt(Math.max(0, 1 - ((front - cy) / ay) ** 2)) - 3;
    const k = Math.min(1, (2 * half) / Math.max(1, tw));
    const raw = extrude(shapes, TEXT_DEPTH, 0, 6);
    for (let i = 0; i < raw.length; i += 3) {
      raw[i] = (raw[i] - (box.min.x + box.max.x) / 2) * k;
      raw[i + 1] = (raw[i + 1] - (box.min.y + box.max.y) / 2) * k + ty;
      raw[i + 2] += o.height - 0.01;
    }
    void th;
    const text = buildManifold(w, raw, []);
    nameSoup = toSoup(text);
    text.delete();
  }
  const bb = base.boundingBox(), fb = figure.boundingBox();
  const size: [number, number, number] = [
    Math.max(bb.max[0], fb.max[0]) - Math.min(bb.min[0], fb.min[0]),
    Math.max(bb.max[1], fb.max[1]) - Math.min(bb.min[1], fb.min[1]),
    Math.max(fb.max[2], o.height + (name ? TEXT_DEPTH : 0)),
  ];
  const out: GiftBodies = { base: toSoup(base), figure: toSoup(figure), name: nameSoup, size };
  base.delete();
  figure.delete();
  return out;
}

/** Everything as one solid, for a single-colour STL. */
export async function mergeGift(b: GiftBodies): Promise<Float32Array> {
  const w = await manifold();
  const parts = [b.base, b.figure, ...(b.name ? [b.name] : [])].map((s) => buildManifold(w, s, []));
  const all = w.Manifold.union(parts);
  const soup = toSoup(all);
  all.delete();
  parts.forEach((p) => p.delete());
  return soup;
}
