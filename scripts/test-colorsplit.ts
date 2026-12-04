// Colour split checks (src/shared/colorsplit.ts): palette, slicer painting codes, sub-triangles against the
// slicers' split rule, closed-mesh check, orientation, and the painted 3MF (valid zip, well-formed XML, every
// triangle painted, colours where the texture has them).
//   node scripts/build-server.mjs && node dist-server/scripts/test-colorsplit.mjs
import { strFromU8, unzipSync } from 'fflate';
import {
  decodeTriangle, despeckle, encodeTriangle, hex, mergeColors, paint, paintCode, place, prepare, previewSoup, quantize, sample, srgbToLab, write3mf,
  type ColorPart, type RGB,
} from '../src/shared/colorsplit';

let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

// ---- 1. Painting codes of whole triangles: the values of gpu/paint3mf.py (PrusaSlicer TriangleSelector).
const expected: Record<number, string> = { 1: '4', 2: '8', 3: '0C', 4: '1C', 5: '2C', 6: '3C', 7: '4C', 8: '5C' };
check(Object.entries(expected).every(([n, c]) => paintCode(Number(n)) === c), `whole-triangle codes 1–8 = ${Object.values(expected).join(' ')}`);

// ---- 2. Sub-triangle encoding: random labels at depth 3 survive a round trip, children follow the slicers' rule.
type V3 = [number, number, number];
/** TriangleSelector::perform_split, 3 sides: (v0, m01, m20), (m01, v1, m12), (m12, v2, m20), (m01, m12, m20). */
function child(t: V3[], c: number): V3[] {
  const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const m01 = mid(t[0], t[1]), m12 = mid(t[1], t[2]), m20 = mid(t[2], t[0]);
  return [[t[0], m01, m20], [m01, t[1], m12], [m12, t[2], m20], [m01, m12, m20]][c];
}
const cornersOf = (path: number[]) => path.reduce<V3[]>((t, c) => child(t, c), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
{
  let ok = true;
  for (let trial = 0; trial < 200 && ok; trial++) {
    const d = 3, labels = new Uint8Array(64);
    const k = 2 + (trial % 7);
    // Blocks of equal labels, so joins happen.
    for (let i = 0; i < 64; i++) labels[i] = (Math.floor(i / (trial % 3 === 0 ? 16 : trial % 3 === 1 ? 4 : 1)) * 7 + trial) % k;
    const code = encodeTriangle(labels, 0, d);
    const nodes = decodeTriangle(code);
    const back = new Int16Array(64).fill(-1);
    for (const n of nodes) {
      let idx = 0;
      for (const c of n.path) idx = idx * 4 + c;
      const span = 4 ** (d - n.path.length);
      for (let i = 0; i < span; i++) back[idx * span + i] = n.state - 1;
    }
    if (!back.every((x, i) => x === labels[i])) ok = false;
  }
  check(ok, 'sub-triangle codes: 200 random depth-3 paintings decode to the same labels');
  // Leaf order of the encoder = the slicers' child order: leaf i of depth 2 has the corners of path [i>>2, i&3].
  const leaf = (path: number[]) => cornersOf(path).map((p) => p.map((x) => x.toFixed(4)).join(',')).join(' ');
  const labels = new Uint8Array(16).map((_, i) => (i === 6 ? 1 : 0));
  const nodes = decodeTriangle(encodeTriangle(labels, 0, 2));
  const odd = nodes.find((n) => n.state === 2);
  check(!!odd && odd.path.join() === '1,2' && leaf(odd.path) === leaf([1, 2]), `one odd leaf (index 6) decodes at path [1,2]: ${odd?.path}`);
}

// ---- 3. A textured cube: four quadrants and a dark disc on every face.
const W = 64, H = 64;
const RED: RGB = [200, 30, 30], GREEN: RGB = [30, 160, 60], BLUE: RGB = [30, 60, 200], WHITE: RGB = [235, 235, 230], DARK: RGB = [20, 20, 20];
const texColor = (u: number, v: number): RGB => {
  const du = u - 0.5, dv = v - 0.5;
  if (du * du + dv * dv < 0.18 * 0.18) return DARK;
  return u < 0.5 ? (v < 0.5 ? RED : GREEN) : v < 0.5 ? BLUE : WHITE;
};
const img = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const c = texColor((x + 0.5) / W, (y + 0.5) / H);
    img.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
  }
function cube(invert = false, dropOne = false): ColorPart {
  const faces: [V3, V3, V3][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  faces.forEach(([n, a, b], f) => {
    [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].forEach(([sa, sb, u, v]) => {
      for (let r = 0; r < 3; r++) pos.push(0.5 * (n[r] + sa * a[r] + sb * b[r]));
      uv.push(u, v);
    });
    const o = f * 4;
    const t = invert ? [o, o + 2, o + 1, o, o + 3, o + 2] : [o, o + 1, o + 2, o, o + 2, o + 3];
    idx.push(...(dropOne && f === 0 ? t.slice(3) : t));
  });
  return {
    positions: new Float32Array(pos), uvs: new Float32Array(uv), indices: new Uint32Array(idx),
    texture: { image: { width: W, height: H, data: img }, flipY: false, wrapS: 'repeat', wrapT: 'repeat' },
  };
}

const part = cube();
const model = prepare([part]);
check(model.vertices.length / 3 === 8 && model.tris.length / 3 === 12, `cube welded: ${model.vertices.length / 3} vertices (24 before), ${model.tris.length / 3} triangles`);
const placed = place(model, { scale: 40, up: 'y' });
check(placed.openEdges === 0 && placed.nonManifoldEdges === 0 && !placed.flipped, `cube closed and outward: open=${placed.openEdges} nonManifold=${placed.nonManifoldEdges} flipped=${placed.flipped}`);
check(Math.abs(placed.volume - 64000) < 1 && placed.size.every((s) => Math.abs(s - 40) < 1e-3), `cube at 40 mm: volume ${placed.volume.toFixed(0)} mm³`);
const inv = place(prepare([cube(true)]), { scale: 40, up: 'y' });
check(inv.flipped && inv.volume > 63999, 'inside-out cube is turned outward (the slicers would flip it and mirror the painting)');
{
  // Seam copies with rounding noise (sin 2π is not 0) are still the same vertex.
  const noisy = cube();
  noisy.positions = noisy.positions.map((x, i) => x + (i % 7 === 0 ? 3e-9 : i % 5 === 0 ? -2e-9 : 0));
  const pn = place(prepare([noisy]), { scale: 40, up: 'y' });
  check(pn.openEdges === 0 && pn.vertices.length === 24, `seam copies 1e-9 apart are welded: open=${pn.openEdges}`);
}
const holed = place(prepare([cube(false, true)]), { scale: 40, up: 'y' });
check(holed.openEdges === 3, `cube with a missing triangle: ${holed.openEdges} open edges`);

const s = sample(placed, model.parts, { cellMm: 0.6, maxDepth: 5 });
check(s.cap === 5 && s.leaves === 12 * 1024, `sub-triangles: depth ${s.cap}, ${s.leaves} leaves`);
const q = quantize(s.rgb, s.area, 5);
const near = (c: RGB, p: RGB[]) => {
  const l = srgbToLab(...c);
  let b = 0, bd = Infinity;
  p.forEach((x, i) => {
    const m = srgbToLab(...x), d = (m[0] - l[0]) ** 2 + (m[1] - l[1]) ** 2 + (m[2] - l[2]) ** 2;
    if (d < bd) {
      bd = d;
      b = i;
    }
  });
  return { i: b, d: Math.sqrt(bd) };
};
const pal = q.palette.map(hex).join(' ');
check(q.palette.length === 5 && [RED, GREEN, BLUE, WHITE, DARK].every((c) => near(c, q.palette).d < 6), `5 colours found: ${pal}`);
check(q.areas.every((a, i) => i === 0 || a <= q.areas[i - 1]), 'palette sorted by painted area');
const total = q.areas.reduce((a, b) => a + b, 0);
check(Math.abs(total - 6 * 1600) < 1, `painted area = cube surface (${total.toFixed(0)} mm²)`);
const labels = despeckle(placed, s, q.labels, q.palette.length);
const pt = paint(s, labels, q.palette.length);

/** Share of the surface whose painted filament is the texture's colour there (checked on depth-5 leaves). */
function agreement(codes: string[], palette: RGB[]) {
  let good = 0, all = 0;
  for (let t = 0; t < codes.length; t++) {
    const uv = [0, 1, 2].map((k) => [part.uvs![placed.corner[t * 3 + k] * 2], part.uvs![placed.corner[t * 3 + k] * 2 + 1]]);
    for (const n of decodeTriangle(codes[t])) {
      const extra = 5 - n.path.length;
      const leaves: number[][] = [n.path];
      for (let e = 0; e < extra; e++) leaves.splice(0, leaves.length, ...leaves.flatMap((p) => [0, 1, 2, 3].map((c) => [...p, c])));
      for (const p of leaves) {
        const b = cornersOf(p).reduce<number[]>((acc, c) => acc.map((x, i) => x + c[i] / 3), [0, 0, 0]);
        const u = b[0] * uv[0][0] + b[1] * uv[1][0] + b[2] * uv[2][0], v = b[0] * uv[0][1] + b[1] * uv[1][1] + b[2] * uv[2][1];
        all++;
        if (near(texColor(u, v), palette).i === n.state - 1) good++;
      }
    }
  }
  return good / all;
}
const agree = agreement(pt.codes, q.palette);
check(agree > 0.97, `painted filament matches the texture on ${(agree * 100).toFixed(1)} % of the surface (sub-triangles decoded with the slicers' split rule)`);
check(pt.codes.every((c) => c.length > 0) && pt.codes.every((c) => decodeTriangle(c).every((n) => n.state >= 1 && n.state <= 5)), `every triangle painted (${pt.nodes} painted areas)`);
const prev = previewSoup(placed, s, labels);
check(prev.exact && prev.label.length === pt.nodes, `preview: ${prev.label.length} triangles, one per painted area`);

// ---- 4. Palette edits: merging the dark disc into the white keeps every triangle painted with 4 filaments.
const darkIdx = near(DARK, q.palette).i, whiteIdx = near(WHITE, q.palette).i;
const merged = mergeColors({ ...q, labels }, darkIdx, whiteIdx, s.area);
check(merged.palette.length === 4 && Math.abs(merged.areas.reduce((a, b) => a + b, 0) - total) < 1, `merge: 4 colours, area kept (${merged.palette.map(hex).join(' ')})`);
const pm = paint(s, merged.labels, 4);
check(pm.codes.every((c) => decodeTriangle(c).every((n) => n.state >= 1 && n.state <= 4)), 'merged painting uses filaments 1–4 only');

// ---- 5. The 3MF: valid zip, well-formed XML, one painted triangle per mesh triangle, base materials = palette.
/** Minimal XML well-formedness check: tags nest, attributes are quoted, text has no raw < or stray &. */
function wellFormed(xml: string): string | null {
  const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  const stack: string[] = [];
  let m: RegExpExecArray | null, last = 0, roots = 0;
  while ((m = re.exec(xml))) {
    if (m.index !== last) return `garbage at ${last}`;
    last = re.lastIndex;
    if (m[6]) return `stray < at ${m.index}`;
    if (m[5] !== undefined) {
      if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(m[5])) return `raw & at ${m.index}`;
      if (!stack.length && m[5].trim()) return 'text outside the root';
      continue;
    }
    if (!m[2]) continue;
    const attrs = [...m[3].matchAll(/([\w:.-]+)="/g)].map((a) => a[1]);
    if (new Set(attrs).size !== attrs.length) return `duplicate attribute in <${m[2]}>`;
    if (m[1]) {
      if (stack.pop() !== m[2]) return `</${m[2]}> closes the wrong element`;
    } else if (!m[4]) {
      if (!stack.length) roots++;
      stack.push(m[2]);
    } else if (!stack.length) roots++;
  }
  if (last !== xml.length) return 'trailing garbage';
  if (stack.length) return `unclosed <${stack.pop()}>`;
  return roots === 1 ? null : `${roots} root elements`;
}
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const bytes = write3mf(placed, pt, q.palette, { title: 'Cube & <test> "colours"', thumbnail: png });
let files: Record<string, Uint8Array> = {};
try {
  files = unzipSync(bytes);
} catch (e) {
  check(false, `3MF unzips: ${e}`);
}
check(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/thumbnail.png'].every((f) => f in files), `3MF entries: ${Object.keys(files).join(', ')} (${bytes.length} bytes)`);
for (const f of ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']) {
  const err = wellFormed(strFromU8(files[f]));
  check(!err, `${f} is well-formed XML${err ? ': ' + err : ''}`);
}
const xml = strFromU8(files['3D/3dmodel.model']);
const tris = [...xml.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)" pid="1" p1="(\d+)" paint_color="([0-9A-F]+)" slic3rpe:mmu_segmentation="([0-9A-F]+)"\/>/g)];
check(tris.length === 12 && (xml.match(/<triangle /g) || []).length === 12, `3MF: ${tris.length} painted triangles of 12`);
check(tris.every((m, t) => m[5] === m[6] && m[5] === pt.codes[t] && +m[1] === placed.tris[t * 3] && +m[3] === placed.tris[t * 3 + 2]), 'paint_color = slic3rpe:mmu_segmentation = encoder output, same vertex order');
check(agreement(tris.map((m) => m[5]), q.palette) > 0.97, 'colours read back from the 3MF match the texture');
const bases = [...xml.matchAll(/<base name="Filament (\d) (#[0-9A-F]{6})" displaycolor="(#[0-9A-F]{6})FF"\/>/g)];
check(bases.length === 5 && bases.every((b, i) => b[2] === hex(q.palette[i]) && b[3] === b[2]), `base materials = palette (${bases.map((b) => b[3]).join(' ')})`);
check(/<metadata name="Title">Cube &amp; &lt;test&gt; &quot;colours&quot;<\/metadata>/.test(xml) && /unit="millimeter"/.test(xml), 'title escaped, unit millimetre');
check(tris.every((m) => +m[4] < 5), 'p1 (dominant base material) in range');
const verts = [...xml.matchAll(/<vertex x="([-\d.]+)" y="([-\d.]+)" z="([-\d.]+)"\/>/g)].map((m) => [+m[1], +m[2], +m[3]]);
const zs = verts.map((v) => v[2]);
check(verts.length === 8 && Math.min(...zs) === 0 && Math.max(...zs) === 40, `vertices on the bed, 0–40 mm high (${verts.length})`);

// ---- 6. Vertex colours: a sphere red above, blue below, two filaments split at the equator.
{
  const seg = 48, ring = 24, pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= ring; i++)
    for (let j = 0; j <= seg; j++) {
      const th = (i / ring) * Math.PI, ph = (j / seg) * 2 * Math.PI;
      const x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
      pos.push(Math.abs(x) < 1e-9 ? 0 : x, i === 0 ? 1 : i === ring ? -1 : y, Math.abs(z) < 1e-9 ? 0 : z);
      col.push(...(y > 0 ? [0.6, 0.02, 0.02] : [0.02, 0.05, 0.6]));
    }
  for (let i = 0; i < ring; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j, b = a + seg + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const m2 = prepare([{ positions: new Float32Array(pos), colors: new Float32Array(col), colorSize: 3, indices: new Uint32Array(idx) }]);
  const p2 = place(m2, { scale: 25, up: 'y' });
  const s2 = sample(p2, m2.parts, { cellMm: 0.6 });
  const q2 = quantize(s2.rgb, s2.area, 2);
  const l2 = despeckle(p2, s2, q2.labels, 2);
  const painted = paint(s2, l2, 2);
  const nt = p2.tris.length / 3;
  let good = 0;
  for (let t = 0; t < nt; t++) {
    const zc = (p2.vertices[p2.tris[t * 3] * 3 + 2] + p2.vertices[p2.tris[t * 3 + 1] * 3 + 2] + p2.vertices[p2.tris[t * 3 + 2] * 3 + 2]) / 3;
    const want = near(zc > 25 ? [153, 3, 3] : [3, 10, 153], q2.palette.map((c) => c)).i;
    if (decodeTriangle(painted.codes[t]).some((n) => n.state - 1 === want)) good++;
  }
  check(p2.openEdges === 0 && m2.dropped > 0, `sphere: closed after welding the seam and poles (${m2.dropped} degenerate pole triangles dropped)`);
  check(q2.palette.length === 2 && good / nt > 0.99, `vertex colours: 2 filaments ${q2.palette.map(hex).join(' ')}, ${((good / nt) * 100).toFixed(1)} % of triangles carry their half's colour`);
}

// ---- 7. Quantiser on noisy clusters, and a single-colour model.
{
  const n = 30000, rgb = new Uint8Array(n * 3), w = new Float32Array(n).fill(1);
  const centres: RGB[] = [[230, 200, 40], [40, 40, 45], [120, 170, 220]];
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) - 0.5;
  for (let i = 0; i < n; i++) {
    const c = centres[i % 3];
    for (let r = 0; r < 3; r++) rgb[i * 3 + r] = Math.max(0, Math.min(255, Math.round(c[r] + rnd() * 24)));
  }
  const qq = quantize(rgb, w, 3);
  check(centres.every((c) => near(c, qq.palette).d < 4) && qq.areas.every((a) => Math.abs(a - n / 3) < n * 0.01), `noisy clusters: ${qq.palette.map(hex).join(' ')}`);
  const again = quantize(rgb, w, 3);
  check(again.palette.map(hex).join() === qq.palette.map(hex).join(), 'quantiser is deterministic');
  const one = quantize(new Uint8Array(300).fill(128), new Float32Array(100).fill(1), 4);
  check(one.palette.length === 1, 'single-colour input gives one filament, not four');
}

console.log(failed ? '\nSOME CHECKS FAILED' : '\nALL CHECKS PASSED');
process.exit(failed ? 1 : 0);
