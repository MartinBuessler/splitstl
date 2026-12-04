// Sample model of the colour split tool: an amphora painted in the black-figure manner (terracotta, black gloss,
// cream and added red), made entirely by this script, so it carries no third-party rights (CC0).
// A closed lathe solid with a UV-mapped texture (u around, v from the top of the profile), written as a GLB in
// metres (glTF units). With --test-dir, also writes the same model as OBJ + MTL + PNG and as a vertex-coloured
// PLY for the e2e test.
//   node scripts/make-colorsplit-sample.mjs [--test-dir dist-server/e2e-colorsplit]
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const args = process.argv.slice(2);
const testDir = args.includes('--test-dir') ? args[args.indexOf('--test-dir') + 1] : null;

// ---- Profile (radius, height in mm), bottom centre to top centre, smoothed between the hard edges.
const KEYS = [
  [0, 0, 1], [27, 0, 1], [27, 6, 1], [21, 10, 1], [22, 13, 0], [33, 24, 0], [45, 44, 0], [47, 60, 0], [44, 78, 0], [36, 94, 0],
  [24, 106, 0], [17, 116, 0], [16, 128, 0], [19, 137, 1], [25, 141, 1], [25, 147, 1], [0, 147, 1],
];
function profile() {
  const pts = [];
  for (let i = 0; i < KEYS.length - 1; i++) {
    const [r0, y0, hard0] = KEYS[i], [r1, y1] = KEYS[i + 1];
    const p = KEYS[Math.max(0, i - 1)], n = KEYS[Math.min(KEYS.length - 1, i + 2)];
    const len = Math.hypot(r1 - r0, y1 - y0), steps = Math.max(1, Math.round(len / 2));
    const smooth = !hard0 || !KEYS[i + 1][2];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      if (!smooth || i === 0 || i === KEYS.length - 2) pts.push([r0 + (r1 - r0) * t, y0 + (y1 - y0) * t]);
      else {
        // Catmull-Rom through the neighbouring keys.
        const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
        pts.push([Math.max(0, cr(p[0], r0, r1, n[0])), cr(p[1], y0, y1, n[1])]);
      }
    }
  }
  pts.push([KEYS[KEYS.length - 1][0], KEYS[KEYS.length - 1][1]]);
  return pts;
}
const PROF = profile();
const SEG = 96;
// Arc length from the top centre, for v.
const arc = new Array(PROF.length).fill(0);
{
  let acc = 0;
  const fromTop = new Array(PROF.length).fill(0);
  for (let i = PROF.length - 2; i >= 0; i--) {
    acc += Math.hypot(PROF[i + 1][0] - PROF[i][0], PROF[i + 1][1] - PROF[i][1]);
    fromTop[i] = acc;
  }
  for (let i = 0; i < PROF.length; i++) arc[i] = fromTop[i] / acc;
}
/** Height and radius at a v (0 = top centre, 1 = bottom centre). */
function atV(v) {
  for (let i = PROF.length - 1; i > 0; i--) {
    const a = arc[i], b = arc[i - 1];
    if (v >= a && v <= b) {
      const t = b > a ? (v - a) / (b - a) : 0;
      return [PROF[i][0] + (PROF[i - 1][0] - PROF[i][0]) * t, PROF[i][1] + (PROF[i - 1][1] - PROF[i][1]) * t];
    }
  }
  return PROF[0];
}

// ---- Texture: black-figure bands, by height (mm) and angle.
const CLAY = [194, 101, 47], BLACK = [27, 23, 20], CREAM = [232, 214, 174], RED = [122, 36, 24];
function paintAt(u, v) {
  const [r, y] = atV(v);
  if (r < 0.5 && y < 1) return BLACK; // under the foot
  if (y > 136) return BLACK; // lip and its top
  if (y < 10) return BLACK; // foot
  if (y < 22) {
    // Rays rising from the foot.
    const a = (u * 28) % 1;
    return Math.abs(a - 0.5) < 0.5 * (1 - (y - 10) / 12) ? BLACK : CLAY;
  }
  if (y < 24) return BLACK;
  if (y >= 26 && y < 36) {
    // Meander (Greek key) between two lines.
    const a = (u * 14) % 1, b = (36 - y) / 10;
    if (b < 0.12 || b > 0.88) return BLACK;
    const bar = (a0, a1, b0, b1) => a >= a0 && a <= a1 && b >= b0 && b <= b1;
    if (bar(0, 0.1, 0.12, 0.72) || bar(0, 0.62, 0.62, 0.72) || bar(0.52, 0.62, 0.3, 0.72) || bar(0.26, 0.62, 0.3, 0.4) || bar(0.26, 0.36, 0.3, 0.52)) return BLACK;
    return CLAY;
  }
  if (y >= 38 && y < 39.5) return RED;
  if (y >= 42 && y < 88) {
    // Six medallions: cream disc, black ring, red heart, black petals.
    const k = Math.floor(u * 6), du = (u * 6 - k - 0.5) * ((2 * Math.PI * r) / 6), dy = y - 65;
    const d = Math.hypot(du, dy);
    if (d < 4.5) return RED;
    if (d < 17) {
      const ang = Math.atan2(dy, du), petal = Math.abs(Math.cos(ang * 4));
      if (d > 7 && d < 7 + 8 * petal ** 3) return BLACK;
      return CREAM;
    }
    if (d < 19) return BLACK;
    return CLAY;
  }
  if (y >= 90 && y < 92) return BLACK;
  if (y >= 94 && y < 106) {
    // Tongues hanging from the shoulder.
    const a = (u * 36) % 1, b = (106 - y) / 12;
    const w = 0.36 * Math.sqrt(Math.max(0, 1 - Math.max(0, b - 0.55) / 0.45));
    return Math.abs(a - 0.5) < w ? BLACK : CLAY;
  }
  if (y >= 106 && y < 107.5) return BLACK;
  if (y >= 117 && y < 127) {
    // Cream zigzag around the neck.
    const a = (u * 18) % 1, zig = 1 - Math.abs(2 * a - 1), b = (y - 117) / 10;
    return Math.abs(b - (0.15 + 0.7 * zig)) < 0.17 ? CREAM : CLAY;
  }
  if (y >= 130 && y < 131.5) return RED;
  return CLAY;
}
const TW = 1024, TH = 1024, AA = 3;
const tex = Buffer.alloc(TW * TH * 4);
for (let py = 0; py < TH; py++)
  for (let px = 0; px < TW; px++) {
    const acc = [0, 0, 0];
    for (let sy = 0; sy < AA; sy++)
      for (let sx = 0; sx < AA; sx++) {
        const c = paintAt((px + (sx + 0.5) / AA) / TW, (py + (sy + 0.5) / AA) / TH);
        for (let r = 0; r < 3; r++) acc[r] += c[r];
      }
    const o = (py * TW + px) * 4;
    for (let r = 0; r < 3; r++) tex[o + r] = Math.round(acc[r] / (AA * AA));
    tex[o + 3] = 255;
  }

function png(w, h, rgba) {
  const crcTable = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (buf) => {
    let c = -1;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    for (let x = 0; x < w; x++) for (let r = 0; r < 3; r++) raw[y * (1 + w * 3) + 1 + x * 3 + r] = rgba[(y * w + x) * 4 + r];
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const texPng = png(TW, TH, tex);

// ---- Lathe mesh (Y up, metres): ring i of the profile, segment j around, the seam duplicated for the UVs.
const pos = [], uv = [], idx = [];
const rings = PROF.length;
for (let i = 0; i < rings; i++)
  for (let j = 0; j <= SEG; j++) {
    const th = ((j % SEG) / SEG) * 2 * Math.PI, [r, y] = PROF[i]; // the seam repeats the first column exactly
    pos.push((r * Math.cos(th)) / 1000, y / 1000, (-r * Math.sin(th)) / 1000);
    uv.push(j / SEG, arc[i]);
  }
for (let i = 0; i < rings - 1; i++)
  for (let j = 0; j < SEG; j++) {
    const a = i * (SEG + 1) + j, b = a + SEG + 1;
    idx.push(a, a + 1, b + 1, a, b + 1, b);
  }
// Outward: flip the winding if the signed volume is negative.
let vol = 0;
for (let t = 0; t < idx.length; t += 3) {
  const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
  vol += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
}
if (vol < 0) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
// Smooth normals.
const nrm = new Float32Array(pos.length);
for (let t = 0; t < idx.length; t += 3) {
  const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
  const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  for (const v of [a, b, c]) for (let r = 0; r < 3; r++) nrm[v + r] += n[r];
}
for (let v = 0; v < nrm.length; v += 3) {
  const l = Math.hypot(nrm[v], nrm[v + 1], nrm[v + 2]) || 1;
  for (let r = 0; r < 3; r++) nrm[v + r] /= l;
}

// ---- GLB
function glb() {
  const views = [], parts = [];
  let off = 0;
  const add = (buf, target) => {
    const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    views.push({ buffer: 0, byteOffset: off, byteLength: b.length, ...(target ? { target } : {}) });
    parts.push(b);
    off += b.length;
    const pad = (4 - (off % 4)) % 4;
    if (pad) {
      parts.push(Buffer.alloc(pad));
      off += pad;
    }
    return views.length - 1;
  };
  const P = new Float32Array(pos), U = new Float32Array(uv), I = pos.length / 3 < 65536 ? new Uint16Array(idx) : new Uint32Array(idx);
  const min = [0, 1, 2].map((r) => Math.min(...P.filter((_, i) => i % 3 === r))), max = [0, 1, 2].map((r) => Math.max(...P.filter((_, i) => i % 3 === r)));
  const vp = add(P, 34962), vn = add(nrm, 34962), vu = add(U, 34962), vi = add(I, 34963), vimg = add(texPng);
  const nv = P.length / 3;
  const json = {
    asset: { version: '2.0', generator: 'SplitSTL scripts/make-colorsplit-sample.mjs', copyright: 'CC0 1.0 (made by a script, no third-party content)' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'Amphora' }],
    meshes: [{ name: 'Amphora', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: 'Black-figure', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.75 } }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071 }],
    images: [{ bufferView: vimg, mimeType: 'image/png', name: 'amphora' }],
    accessors: [
      { bufferView: vp, componentType: 5126, count: nv, type: 'VEC3', min, max },
      { bufferView: vn, componentType: 5126, count: nv, type: 'VEC3' },
      { bufferView: vu, componentType: 5126, count: nv, type: 'VEC2' },
      { bufferView: vi, componentType: I instanceof Uint16Array ? 5123 : 5125, count: I.length, type: 'SCALAR' },
    ],
    bufferViews: views,
    buffers: [{ byteLength: off }],
  };
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(parts);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.write(type, 4, 'ascii');
    return b;
  };
  return Buffer.concat([header, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]);
}

mkdirSync('public/samples', { recursive: true });
const out = glb();
writeFileSync('public/samples/amphora.glb', out);
console.log(`public/samples/amphora.glb: ${idx.length / 3} triangles, ${(out.length / 1024).toFixed(0)} KB (texture ${(texPng.length / 1024).toFixed(0)} KB)`);

if (testDir) {
  mkdirSync(testDir, { recursive: true });
  // OBJ (mm, Y up) + MTL + PNG. OBJ's v runs upwards, hence 1 - v.
  const o = ['# SplitSTL colour split test amphora', 'mtllib amphora.mtl', 'o amphora'];
  for (let i = 0; i < pos.length; i += 3) o.push(`v ${(pos[i] * 1000).toFixed(4)} ${(pos[i + 1] * 1000).toFixed(4)} ${(pos[i + 2] * 1000).toFixed(4)}`);
  for (let i = 0; i < uv.length; i += 2) o.push(`vt ${uv[i].toFixed(6)} ${(1 - uv[i + 1]).toFixed(6)}`);
  o.push('usemtl blackfigure');
  for (let t = 0; t < idx.length; t += 3) o.push(`f ${idx[t] + 1}/${idx[t] + 1} ${idx[t + 1] + 1}/${idx[t + 1] + 1} ${idx[t + 2] + 1}/${idx[t + 2] + 1}`);
  writeFileSync(`${testDir}/amphora.obj`, o.join('\n') + '\n');
  writeFileSync(`${testDir}/amphora.mtl`, 'newmtl blackfigure\nKd 1 1 1\nmap_Kd textures/amphora.png\n');
  writeFileSync(`${testDir}/amphora.png`, texPng);
  // Vertex-coloured PLY (Z up, mm): the texture colour at each vertex.
  const nv = pos.length / 3;
  const ply = [`ply`, `format ascii 1.0`, `element vertex ${nv}`, 'property float x', 'property float y', 'property float z', 'property uchar red', 'property uchar green', 'property uchar blue', `element face ${idx.length / 3}`, 'property list uchar int vertex_indices', 'end_header'];
  for (let v = 0; v < nv; v++) {
    const c = paintAt(uv[v * 2], uv[v * 2 + 1]);
    ply.push(`${(pos[v * 3] * 1000).toFixed(4)} ${(-pos[v * 3 + 2] * 1000).toFixed(4)} ${(pos[v * 3 + 1] * 1000).toFixed(4)} ${c[0]} ${c[1]} ${c[2]}`);
  }
  for (let t = 0; t < idx.length; t += 3) ply.push(`3 ${idx[t]} ${idx[t + 1]} ${idx[t + 2]}`);
  writeFileSync(`${testDir}/amphora.ply`, ply.join('\n') + '\n');
  console.log(`test files in ${testDir}: amphora.obj/.mtl/.png, amphora.ply`);
}
