// Text → glyph outlines for the "text on a model" tool: the fonts and layout of the 3D text tool (text3d.ts), as plain
// rings (outer ring then its holes, y up) that the geometry worker turns into a region (src/shared/surface-text.ts).
import type opentype from 'opentype.js';
import { textShapes } from './text3d';
import type { Ring } from '../../shared/surface-text';

export function textGlyphs(font: opentype.Font, text: string, divisions = 10): Ring[][] {
  const { shapes } = textShapes(font, text, 10);
  return shapes.map((s) => {
    const { shape, holes } = s.extractPoints(divisions);
    return [shape, ...holes].map((pts) => pts.map((p) => [p.x, p.y] as [number, number]));
  });
}
