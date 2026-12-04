// The colour split painting in a real slicer: PrusaSlicer's command line slices a 20 mm cube whose faces are painted
// only through sub-triangles (12 big triangles; the texture has an off-centre block and a diagonal band, neither of
// which survives a mirrored or rotated sub-triangle), with two extruders. Every external-perimeter move of the
// G-code on the side faces is compared with the texture colour at that point of the surface.
//   node scripts/build-server.mjs
//   node dist-server/scripts/check-colorsplit-slicer.mjs "C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe" [work dir]
// Needs an installed PrusaSlicer 2.4 or newer (2.9 read for this format). Not run yet: written 3 Dec 2026, when no
// slicer was installed on the build PC.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { paint, place, prepare, quantize, sample, srgbToLab, write3mf, type ColorPart, type RGB } from '../src/shared/colorsplit';

const exe = process.argv[2];
if (!exe) throw new Error('usage: check-colorsplit-slicer.mjs <prusa-slicer-console.exe> [work dir]');
const dir = resolve(process.argv[3] || 'dist-server/slicer-check');
mkdirSync(dir, { recursive: true });

const A: RGB = [222, 222, 214], B: RGB = [30, 60, 200];
const isB = (u: number, v: number) => (u < 0.35 && v > 0.55) || Math.abs(u - v - 0.1) < 0.08;
const W = 128;
const img = new Uint8Array(W * W * 4);
for (let y = 0; y < W; y++)
  for (let x = 0; x < W; x++) img.set([...(isB((x + 0.5) / W, (y + 0.5) / W) ? B : A), 255], (y * W + x) * 4);

type V3 = [number, number, number];
// Faces of a unit cube, Z up: normal n, axes a and b with a × b = n; u runs along a, v along b.
const FACES: [V3, V3, V3][] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
];
const pos: number[] = [], uv: number[] = [], idx: number[] = [];
FACES.forEach(([n, a, b], f) => {
  [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].forEach(([sa, sb, u, v]) => {
    for (let r = 0; r < 3; r++) pos.push(0.5 * (n[r] + sa * a[r] + sb * b[r]));
    uv.push(u, v);
  });
  const o = f * 4;
  // Alternate the diagonal so both corner orders are exercised.
  idx.push(...(f % 2 ? [o, o + 1, o + 2, o, o + 2, o + 3] : [o + 1, o + 2, o + 3, o + 1, o + 3, o]));
});
const part: ColorPart = {
  positions: new Float32Array(pos), uvs: new Float32Array(uv), indices: new Uint32Array(idx),
  texture: { image: { width: W, height: W, data: img }, flipY: false, wrapS: 'clamp', wrapT: 'clamp' },
};
const model = prepare([part]);
const placed = place(model, { scale: 20, up: 'z' });
const s = sample(placed, model.parts, { cellMm: 0.3, maxDepth: 6 });
const q = quantize(s.rgb, s.area, 2);
const pt = paint(s, q.labels, 2);
const lab = (c: RGB) => srgbToLab(...c);
const dist = (x: RGB, y: RGB) => Math.hypot(...lab(x).map((v, i) => v - lab(y)[i]));
const filamentOf = (c: RGB) => (dist(c, q.palette[0]) < dist(c, q.palette[1]) ? 0 : 1);
const fA = filamentOf(A), fB = filamentOf(B);
const file = join(dir, 'cube-subtriangles.3mf');
writeFileSync(file, write3mf(placed, pt, q.palette, { title: 'colour split slicer check' }));
console.log(`3MF: 12 triangles, ${pt.nodes} painted areas, depth ${s.cap}, filament ${fA + 1} = light, ${fB + 1} = blue`);

const gcode = join(dir, 'cube.gcode');
const args = [
  '--datadir', join(dir, 'datadir'), '--export-gcode', '--output', gcode,
  '--nozzle-diameter', '0.4,0.4', '--filament-diameter', '1.75,1.75', '--temperature', '215,215', '--first-layer-temperature', '215,215',
  '--layer-height', '0.2', '--first-layer-height', '0.2', '--perimeters', '2', '--fill-density', '0%', '--no-wipe-tower', '--center', '100,100', file,
];
console.log(execFileSync(exe, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').slice(-3).join('\n'));

// Walk the G-code: tool, height, extrusions of the external perimeter.
let tool = 0, x = 0, y = 0, z = 0, e = 0, type = '';
let match = 0, total = 0, mirrored = 0, rotated = 0;
const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
const pts: [number, number, number, number][] = [];
for (const line of readFileSync(gcode, 'utf8').split('\n')) {
  if (line.startsWith(';TYPE:')) type = line.slice(6).trim();
  const t = /^T(\d+)/.exec(line);
  if (t) tool = Number(t[1]);
  if (!line.startsWith('G1 ')) continue;
  const val = (k: string) => {
    const m = new RegExp(`\\b${k}(-?[\\d.]+)`).exec(line.split(';')[0]);
    return m ? Number(m[1]) : null;
  };
  const nx = val('X') ?? x, ny = val('Y') ?? y, nz = val('Z') ?? z, ne = val('E');
  const extrudes = ne !== null && ne > e && (nx !== x || ny !== y);
  if (extrudes && type === 'External perimeter') {
    const len = Math.hypot(nx - x, ny - y), steps = Math.max(1, Math.round(len / 0.4));
    for (let k = 0; k <= steps; k++) pts.push([x + ((nx - x) * k) / steps, y + ((ny - y) * k) / steps, nz, tool]);
    bounds.minX = Math.min(bounds.minX, nx);
    bounds.maxX = Math.max(bounds.maxX, nx);
    bounds.minY = Math.min(bounds.minY, ny);
    bounds.maxY = Math.max(bounds.maxY, ny);
  }
  if (ne !== null) e = ne;
  x = nx;
  y = ny;
  z = nz;
}
const cx = (bounds.minX + bounds.maxX) / 2, cy = (bounds.minY + bounds.maxY) / 2;
for (const [gx, gy, gz, tl] of pts) {
  // Unit-cube coordinates of the point (the cube is 20 mm, standing on the bed).
  const p: V3 = [(gx - cx) / 20, (gy - cy) / 20, (gz - 0.1 - 10) / 20];
  if (Math.abs(p[2]) > 0.4) continue; // away from the top and bottom
  const side: V3 = Math.abs(p[0]) >= Math.abs(p[1]) ? [Math.sign(p[0]), 0, 0] : [0, Math.sign(p[1]), 0];
  const face = FACES.find(([n]) => n[0] === side[0] && n[1] === side[1] && n[2] === side[2]);
  if (!face) continue;
  const [, a, b] = face;
  const u = (2 * (p[0] * a[0] + p[1] * a[1] + p[2] * a[2]) + 1) / 2, v = (2 * (p[0] * b[0] + p[1] * b[1] + p[2] * b[2]) + 1) / 2;
  const d = 0.04; // stay clear of colour boundaries, which slicers smooth
  const here = isB(u, v);
  if ([[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, -d], [d, -d], [-d, d]].some(([du, dv]) => isB(u + du, v + dv) !== here)) continue;
  total++;
  if ((here ? fB : fA) === tl) match++;
  if ((isB(1 - u, v) ? fB : fA) === tl) mirrored++;
  if ((isB(v, u) ? fB : fA) === tl) rotated++;
}
const pc = (n: number) => `${((n / Math.max(1, total)) * 100).toFixed(1)} %`;
console.log(`external perimeter points checked: ${total}; tool = texture colour on ${pc(match)} (a mirrored texture would match ${pc(mirrored)}, a transposed one ${pc(rotated)})`);
const ok = total > 1000 && match / total > 0.97 && mirrored / total < 0.9 && rotated / total < 0.9;
console.log(ok ? 'PASS PrusaSlicer paints the sub-triangles where the texture has the colours' : 'FAIL');
process.exit(ok ? 0 : 1);
