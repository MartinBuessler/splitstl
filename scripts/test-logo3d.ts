// Logo → 3D geometry tests (colour relief, cookie cutter, stamp) on synthetic polygons, plus VTracer → layers in Node.
// usage: node scripts/run-ts.mjs scripts/test-logo3d.ts   (PASS/FAIL lines, exit 1 on failure)
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { convertPixels } from '@visioncortex/vtracer';
import { buildCookieCutter, buildRelief, buildStamp, parseSvgShapes, pathRings, resolveStack, ringArea, type Pt, type Ring, type VectorLayer } from '../src/shared/logo3d';
import { meshHealth, measureSoup, soupToMesh } from '../src/shared/writers';

const wasm: ManifoldToplevel = await Module();
wasm.setup();
let failed = 0;

function check(ok: boolean, name: string, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`);
}

function toManifold(soup: Float32Array) {
  const mesh = soupToMesh(soup);
  return new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
}

/** Closed, valid solid with `parts` disconnected bodies. Returns its volume. */
function solid(name: string, soup: Float32Array, parts = 1): number {
  const h = meshHealth(soup);
  let status = 'n/a', vol = 0, n = 0;
  try {
    const m = toManifold(soup);
    status = m.status();
    vol = m.volume();
    const d = m.decompose();
    n = d.length;
    d.forEach((x) => x.delete());
    m.delete();
  } catch (e) {
    status = String(e);
  }
  const size = measureSoup(soup).size.map((v) => v.toFixed(2)).join('×');
  check(h.watertight && status === 'NoError' && vol > 0 && n === parts, `${name} closed`, `${soup.length / 9} tris, ${size} mm, open=${h.openEdges} nonManifold=${h.nonManifoldEdges} manifold=${status} vol=${(vol / 1000).toFixed(2)}cm3 parts=${n}/${parts}`);
  return vol;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const time = <T>(f: () => T): [T, number] => {
  const t = performance.now();
  const r = f();
  return [r, performance.now() - t];
};

// ---------------------------------------------------------------------------------------------------------------
// Synthetic polygons (px, y down)

function heart(cx: number, cy: number, s: number, n = 240): Ring {
  const r: Ring = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3, y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    r.push([cx + s * x, cy - s * y]);
  }
  return r;
}
function star(cx: number, cy: number, ro: number, ri: number, points = 5): Ring {
  const r: Ring = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points, rr = i % 2 ? ri : ro;
    r.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  return r;
}
function circle(cx: number, cy: number, rad: number, n = 96, reverse = false): Ring {
  const r: Ring = [];
  for (let i = 0; i < n; i++) {
    const a = ((reverse ? -1 : 1) * i * Math.PI * 2) / n;
    r.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return r;
}
const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const HEART: VectorLayer[] = [{ color: '#e6283c', polygons: [heart(300, 300, 15)] }];
// Hole with the same orientation as the outer ring (even-odd input).
const STAR_HOLE: VectorLayer[] = [{ color: '#fac814', polygons: [star(300, 300, 250, 110), circle(300, 300, 60)] }];
// Two colours: a blue badge with a round window, an orange disc in it, and an orange dot overlapping the badge (later wins).
const TWO: VectorLayer[] = [
  { color: '#1e5aa0', polygons: [rect(100, 100, 500, 400), circle(300, 250, 110, 96, true)] },
  { color: '#f25a1d', polygons: [circle(300, 250, 90), circle(460, 140, 30)] },
];
// Asymmetric: a bar with a big disc on the right (to see the stamp mirroring).
const FLAG: VectorLayer[] = [{ color: '#000000', polygons: [rect(0, 180, 300, 220), circle(380, 200, 100)] }];
// Two separate islands with a wide gap (the cutter must still be one piece).
const ISLANDS: VectorLayer[] = [{ color: '#000000', polygons: [circle(150, 200, 100), circle(450, 200, 100), circle(300, 60, 8)] }];

function centroidX(polys: Ring[]): number {
  let a = 0, cx = 0;
  for (const r of polys)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
      a += f;
      cx += (r[j][0] + r[i][0]) * f;
    }
  return cx / (3 * a);
}

/** Slice of a soup at height z: area, summed ring perimeter and ring count. */
function sliceAt(soup: Float32Array, z: number) {
  const m = toManifold(soup);
  const cs = m.slice(z);
  const polys = cs.toPolygons() as Ring[];
  let per = 0;
  for (const r of polys) for (let i = 0, j = r.length - 1; i < r.length; j = i++) per += Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]);
  const out = { area: cs.area(), perimeter: per, rings: polys.length, polys };
  cs.delete();
  m.delete();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// SVG parsing

{
  const rings = pathRings('M10,10L20,10l0,10L10,20Zm5,2c.5,0,1,.5,1,1s-.5,1-1,1-1-.5-1-1Z', 0.05);
  const ok = rings.length === 2 && rings[0].length === 4 && near(Math.abs(ringArea(rings[0])), 100, 1e-9) && rings[1].length > 6 && near(rings[1][0][0], 15, 1e-9);
  check(ok, 'svg path parser (relative, shorthand numbers, S)', `${rings.length} rings, ${rings.map((r) => r.length).join('/')} points`);
}

// ---------------------------------------------------------------------------------------------------------------
// Colour relief

/** Every body closed (with the expected island count), plate width as asked, bodies touching without overlapping. */
function reliefCase(name: string, layers: VectorLayer[], opts: Parameters<typeof buildRelief>[2], parts: number[]) {
  const [res, ms] = time(() => buildRelief(wasm, layers, opts));
  res.bodies.forEach((b, i) => solid(`relief ${name} ${b.name} (${b.color})`, b.mesh, parts[i]));
  check(near(res.size[0], opts.widthMm, 0.05) && near(measureSoup(res.bodies[0].mesh).size[0], opts.widthMm, 0.05), `relief ${name} width`, `${res.size.map((v) => v.toFixed(2)).join('×')} mm for ${opts.widthMm} mm, ${ms.toFixed(0)} ms`);
  check(res.bodies.length === parts.length, `relief ${name} bodies`, `${res.bodies.length} (plate + ${res.bodies.length - 1} colours)`);
  const ms3 = res.bodies.map((b) => toManifold(b.mesh));
  let worst = 0;
  for (let i = 0; i < ms3.length; i++)
    for (let j = i + 1; j < ms3.length; j++) {
      const x = ms3[i].intersect(ms3[j]);
      worst = Math.max(worst, x.volume());
      x.delete();
    }
  const sitting = res.bodies.slice(1).every((b) => near(measureSoup(b.mesh).min[2], opts.baseMm, 1e-4));
  const all = wasm.Manifold.union(ms3);
  // Assembled, the bodies form one piece (float32 rounding along shared walls can leave zero-volume crumbs: ignored).
  const pieces = all.decompose();
  const real = pieces.filter((p) => p.volume() > 1e-3).length;
  check(worst < 1e-3 && sitting && real === 1, `relief ${name} no overlap`, `max shared volume ${worst.toExponential(1)} mm3, colours on the plate: ${sitting}, assembled pieces ${real}`);
  pieces.forEach((x) => x.delete());
  all.delete();
  ms3.forEach((m) => m.delete());
  return res;
}

reliefCase('heart', HEART, { widthMm: 80, baseMm: 2, layerMm: 1 }, [1, 1]);
reliefCase('star+hole border', STAR_HOLE, { widthMm: 100, baseMm: 2.4, layerMm: 0.8, border: true }, [1, 1]);
reliefCase('two colours border', TWO, { widthMm: 70, baseMm: 1.6, layerMm: 0.6, border: true }, [1, 1, 2]);
reliefCase('two colours outline plate', TWO, { widthMm: 70, baseMm: 1.6, layerMm: 0, plate: 'outline' }, [1, 1, 2]);

// ---------------------------------------------------------------------------------------------------------------
// Cookie cutter

function cutterCase(name: string, layers: VectorLayer[], opts: Parameters<typeof buildCookieCutter>[2]) {
  const [res, ms] = time(() => buildCookieCutter(wasm, layers, opts));
  const vol = solid(`cutter ${name}`, res.mesh, 1);
  check(near(res.size[0], opts.widthMm, 0.1) && near(res.size[2], opts.heightMm, 0.01), `cutter ${name} size`, `${res.size.map((v) => v.toFixed(2)).join('×')} mm for ${opts.widthMm}×?×${opts.heightMm}, ${res.islands} island(s), built as ${res.method}, ${ms.toFixed(0)} ms`);
  const flT = opts.flangeThickMm ?? 2;
  const tip = sliceAt(res.mesh, opts.heightMm - 0.05);
  const top = sliceAt(res.mesh, flT + 0.3);
  // Band thickness ≈ area / centre-line length, the centre line being half the summed perimeters (outer + inner side).
  const tTip = tip.area / (tip.perimeter / 2), tTop = top.area / (top.perimeter / 2);
  if (!opts.inner) check(tTip < tTop - 0.3 && near(tTip, opts.bladeMm, 0.2), `cutter ${name} taper`, `blade ${tTip.toFixed(2)} mm at the cutting edge, ${tTop.toFixed(2)} mm next to the flange`);
  return { res, vol };
}

cutterCase('heart', HEART, { widthMm: 80, heightMm: 18, bladeMm: 0.8, flangeMm: 4 });
const starPlain = cutterCase('star (holes filled)', STAR_HOLE, { widthMm: 90, heightMm: 20, bladeMm: 0.6, flangeMm: 5 });
const starInner = cutterCase('star inner lines', STAR_HOLE, { widthMm: 90, heightMm: 20, bladeMm: 0.6, flangeMm: 5, inner: true });
{
  // With `inner`, the star's hole is kept for embossing: a ridge ring stands inside the outline at mid ridge height.
  const plain = sliceAt(starPlain.res.mesh, 2 + 5), inner = sliceAt(starInner.res.mesh, 2 + 5);
  check(inner.rings > plain.rings && starInner.vol > starPlain.vol, 'cutter star inner ridges', `${plain.rings} rings without, ${inner.rings} with inner lines; volume ${(starPlain.vol / 1000).toFixed(2)} → ${(starInner.vol / 1000).toFixed(2)} cm3`);
}
cutterCase('two colours inner lines', TWO, { widthMm: 70, heightMm: 15, bladeMm: 1, flangeMm: 3, inner: true });
cutterCase('separate islands (bridged)', ISLANDS, { widthMm: 100, heightMm: 15, bladeMm: 0.8, flangeMm: 4 });

// ---------------------------------------------------------------------------------------------------------------
// Stamp

function stampCase(name: string, layers: VectorLayer[], opts: Parameters<typeof buildStamp>[2]) {
  const [res, ms] = time(() => buildStamp(wasm, layers, opts));
  solid(`stamp ${name}`, res.mesh, opts.handle ? 2 : 1);
  check(near(res.stampSize[0], opts.widthMm, 0.05) && near(res.stampSize[2], opts.baseMm + opts.reliefMm, 1e-3), `stamp ${name} size`, `stamp ${res.stampSize.map((v) => v.toFixed(2)).join('×')} mm, print ${res.size.map((v) => v.toFixed(1)).join('×')} mm, ${ms.toFixed(0)} ms`);
  return res;
}

{
  const res = stampCase('flag', FLAG, { widthMm: 50, reliefMm: 2, baseMm: 3, handle: false });
  // Original: the disc is on the right (+x after centring); the relief seen from above must have it on the left.
  let x0 = Infinity, x1 = -Infinity;
  for (const r of FLAG[0].polygons) for (const [x] of r) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x));
  const origSide = centroidX(FLAG[0].polygons) - (x0 + x1) / 2;
  const sl = sliceAt(res.mesh, 3 + 1);
  const b = measureSoup(res.mesh);
  const stampSide = centroidX(sl.polys) - (b.min[0] + b.max[0]) / 2;
  check(origSide > 0 && stampSide < 0, 'stamp mirrored', `design centroid ${origSide.toFixed(1)} px right of centre, relief centroid ${stampSide.toFixed(2)} mm (left)`);
}
{
  const res = stampCase('two colours + handle', TWO, { widthMm: 45, reliefMm: 1.5, baseMm: 4, handle: true });
  const bottom = sliceAt(res.mesh, 0.3);
  check(bottom.rings >= 3, 'stamp socket + knob', `${bottom.rings} rings at z=0.3 (plate outline, socket, knob foot)`);
  if (res.handle) solid('stamp knob alone', res.handle, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// End to end: VTracer in Node → layers → the three products.

{
  // Synthetic anti-aliased logo → VTracer (stacked, palette) → visible layers per colour → the three products.
  const W = 600, H = 450, S = 3;
  const px = new Uint8Array(W * H * 4);
  const col = (x: number, y: number): number[] => {
    let c = [255, 255, 255];
    const u = (x - 170) / 130, v = -(y - 190) / 130;
    if ((u * u + v * v - 1) ** 3 - u * u * v * v * v < 0) c = [230, 40, 60];
    const dx = x - 430, dy = y - 190, a = Math.atan2(dy, dx), r = Math.hypot(dx, dy);
    if (r < 70 + 60 * (Math.cos(5 * a) * 0.5 + 0.5)) c = [250, 200, 20];
    if (r < 35) c = [255, 255, 255];
    const rr = Math.hypot(x - 300, y - 360);
    if (rr > 45 && rr < 80) c = [20, 60, 160];
    return c;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const c = col(x + (sx + 0.5) / S, y + (sy + 0.5) / S);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      const i = (y * W + x) * 4;
      px[i] = r / S / S;
      px[i + 1] = g / S / S;
      px[i + 2] = b / S / S;
      px[i + 3] = 255;
    }
  const palette = ['#ffffff', '#e6283c', '#fac814', '#143ca0'];
  const [svg, msTrace] = time(() => convertPixels(px, W, H, { palette, mode: 'spline', hierarchical: 'stacked', filterSpeckle: 4 }));
  const [shapes, msParse] = time(() => parseSvgShapes(svg, 0.25));
  const [layers, msStack] = time(() => resolveStack(wasm, shapes, { background: '#ffffff', minAreaPx: 6 }));
  const colors = layers.map((l) => l.color).sort().join(' ');
  const holes = (l?: VectorLayer) => (l ? l.polygons.filter((r) => ringArea(r) < 0).length : -1);
  const yellow = layers.find((l) => l.color === '#fac814'), blue = layers.find((l) => l.color === '#143ca0');
  check(layers.length === 3 && colors === '#143ca0 #e6283c #fac814' && holes(yellow) === 1 && holes(blue) === 1, 'vtracer → layers',
    `${shapes.length} paths → ${layers.length} layers (${colors}), star holes ${holes(yellow)}, ring holes ${holes(blue)}; trace ${msTrace.toFixed(0)} ms, parse ${msParse.toFixed(0)} ms, stack ${msStack.toFixed(0)} ms`);
  reliefCase('vtracer', layers, { widthMm: 90, baseMm: 2, layerMm: 0.8, border: true, plateColor: '#ffffff' }, [1, ...layers.map((l) => l.polygons.filter((r) => ringArea(r) > 0).length)]);
  const cutter = buildCookieCutter(wasm, layers, { widthMm: 90, heightMm: 15, bladeMm: 0.8, flangeMm: 4, inner: true });
  solid('vtracer cutter', cutter.mesh, 1);
  const stamp = buildStamp(wasm, layers, { widthMm: 60, reliefMm: 2, baseMm: 3, handle: true });
  solid('vtracer stamp + knob', stamp.mesh, 2);
}

{
  // Noisy artwork (shaded gradients, grain, thin strokes), posterised to 4 colours like vectorize() does: thousands of
  // small contours that touch each other, the case that produces pinched contours and sub-micron edges.
  const W = 500, H = 400;
  const px = new Uint8Array(W * H * 4);
  const pal = [[240, 238, 232], [200, 120, 60], [90, 95, 110], [30, 30, 35]];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = 0.15 + 0.6 * Math.exp(-((x - 180) ** 2 + (y - 200) ** 2) / 9000) + 0.5 * Math.exp(-((x - 360) ** 2 + (y - 150) ** 2) / 4000);
      if (Math.abs(Math.sin(x / 9) * 30 + 300 - y) < 3) v += 0.6; // thin wavy stroke
      if ((x - 380) ** 2 + (y - 300) ** 2 < 2500 && (x + y) % 14 < 5) v += 0.7; // hatched disc
      v += (rnd() - 0.5) * 0.25;
      const k = Math.max(0, Math.min(3, Math.floor(v * 3.2)));
      const c = pal[k], i = (y * W + x) * 4;
      px[i] = c[0];
      px[i + 1] = c[1];
      px[i + 2] = c[2];
      px[i + 3] = 255;
    }
  const palette = pal.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''));
  const svg = convertPixels(px, W, H, { palette, mode: 'spline', hierarchical: 'stacked', filterSpeckle: 4 });
  const shapes = parseSvgShapes(svg, 0.3);
  const layers = resolveStack(wasm, shapes, { background: palette[0], minAreaPx: 16 });
  const rings = layers.reduce((n, l) => n + l.polygons.length, 0);
  check(layers.length === 3, 'noisy artwork → layers', `${shapes.length} paths → ${layers.length} layers, ${rings} rings`);
  const [relief, msR] = time(() => buildRelief(wasm, layers, { widthMm: 100, baseMm: 2, layerMm: 0.8, border: true }));
  relief.bodies.forEach((b) => solid(`noisy relief ${b.name}`, b.mesh, stampParts(b.mesh)));
  const [cutter, msC] = time(() => buildCookieCutter(wasm, layers, { widthMm: 90, heightMm: 15, bladeMm: 0.8, flangeMm: 4, inner: true }));
  solid(`noisy cutter (${cutter.method})`, cutter.mesh, 1);
  const [stamp, msS] = time(() => buildStamp(wasm, layers, { widthMm: 60, reliefMm: 2, baseMm: 3, handle: true }));
  solid('noisy stamp + knob', stamp.mesh, stampParts(stamp.mesh));
  check(cutter.method === 'mesh', 'noisy timings', `relief ${msR.toFixed(0)} ms, cutter ${msC.toFixed(0)} ms (${cutter.method}), stamp ${msS.toFixed(0)} ms`);
}

/** Disconnected pieces in a soup (a colour layer or a stamp relief may hold several islands). */
function stampParts(soup: Float32Array) {
  const m = toManifold(soup);
  const d = m.decompose();
  const n = d.length;
  d.forEach((x) => x.delete());
  m.delete();
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Robustness: self-intersecting input (bow tie) and empty input.

{
  const bow: VectorLayer[] = [{ color: '#000', polygons: [[[0, 0], [100, 100], [100, 0], [0, 100]] as Pt[]] }];
  let ok = true, detail = '';
  try {
    const r = buildRelief(wasm, bow, { widthMm: 40, baseMm: 2, layerMm: 1 });
    const v = r.bodies.map((b) => toManifold(b.mesh)).map((m) => {
      const s = m.status();
      m.delete();
      return s;
    });
    ok = v.every((s) => s === 'NoError');
    detail = `bow tie → ${r.bodies.length} bodies ${v.join(',')}`;
  } catch (e) {
    ok = false;
    detail = String(e);
  }
  check(ok, 'self-intersecting input', detail);
  let threw = '';
  try {
    buildStamp(wasm, [{ color: '#000', polygons: [] }], { widthMm: 40, reliefMm: 1, baseMm: 2, handle: false });
  } catch (e) {
    threw = (e as Error).message;
  }
  check(threw === 'empty_logo', 'empty input rejected', threw || 'no error');
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall logo3d checks PASS');
process.exit(failed ? 1 : 0);
