// Text → extruded solids, from the TTF fonts in /public/fonts (OFL), using opentype.js and three's extrusion.
import * as THREE from 'three';
import opentype from 'opentype.js';

const cache = new Map<string, Promise<opentype.Font>>();

export function loadFont(file: string): Promise<opentype.Font> {
  let p = cache.get(file);
  if (!p) {
    p = fetch(`/fonts/${file}`)
      .then((r) => {
        if (!r.ok) throw new Error('font');
        return r.arrayBuffer();
      })
      .then((b) => opentype.parse(b));
    cache.set(file, p);
  }
  return p;
}

/** Shapes of `text` (lines centred, first line on top), cap height ≈ `capHeight` mm, y up. */
export function textShapes(font: opentype.Font, text: string, capHeight: number): { shapes: THREE.Shape[]; box: THREE.Box2 } {
  const os2 = (font.tables as { os2?: { sCapHeight?: number } }).os2;
  const capRatio = os2?.sCapHeight ? os2.sCapHeight / font.unitsPerEm : 0.7;
  const size = capHeight / capRatio;
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l, i, a) => l || i < a.length - 1);
  const lineGap = size * 1.2;
  // One ShapePath per glyph: script fonts overlap letters, which must not be read as holes.
  const shapes: THREE.Shape[] = [];
  lines.forEach((line, i) => {
    const width = font.getAdvanceWidth(line, size);
    for (const p of font.getPaths(line, -width / 2, i * lineGap, size)) {
      const path = new THREE.ShapePath();
      for (const c of p.commands) {
        if (c.type === 'M') path.moveTo(c.x, -c.y);
        else if (c.type === 'L') path.lineTo(c.x, -c.y);
        else if (c.type === 'Q') path.quadraticCurveTo(c.x1, -c.y1, c.x, -c.y);
        else if (c.type === 'C') path.bezierCurveTo(c.x1, -c.y1, c.x2, -c.y2, c.x, -c.y);
      }
      shapes.push(...path.toShapes());
    }
  });
  const box = new THREE.Box2();
  for (const s of shapes) for (const pt of s.getPoints()) box.expandByPoint(pt);
  return { shapes, box };
}

/** Extrudes shapes between z0 and z0 + depth into a triangle soup. */
export function extrude(shapes: THREE.Shape[], depth: number, z0 = 0, segments = 6): Float32Array {
  if (!shapes.length) return new Float32Array(0);
  const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: segments });
  const ng = g.index ? g.toNonIndexed() : g;
  const pos = ng.getAttribute('position').array as Float32Array;
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = pos[i];
    out[i + 1] = pos[i + 1];
    out[i + 2] = pos[i + 2] + z0;
  }
  g.dispose();
  return out;
}

/** Rounded rectangle centred on (cx, cy). */
export function roundedRect(cx: number, cy: number, w: number, h: number, r: number): THREE.Shape {
  r = Math.max(0, Math.min(r, w / 2 - 0.01, h / 2 - 0.01));
  const x = cx - w / 2, y = cy - h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  if (r) s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  if (r) s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  if (r) s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  if (r) s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Regular polygon (or circle when sides = 0) as a hole path, clockwise. */
export function polygonPath(cx: number, cy: number, radius: number, sides: number, rotation = 0): THREE.Path {
  const p = new THREE.Path();
  const n = sides || 48;
  for (let i = 0; i <= n; i++) {
    const a = rotation - (i / n) * Math.PI * 2;
    const x = cx + radius * Math.cos(a), y = cy + radius * Math.sin(a);
    i ? p.lineTo(x, y) : p.moveTo(x, y);
  }
  return p;
}
