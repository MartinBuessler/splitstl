// 16-bit greyscale PNG of the photo relief (src/shared/png16.ts): structure read back with Node's own zlib and CRC,
// sample values, round trip, every PNG row filter on decode, 8-bit greyscale, and corrupt files refused.
// node scripts/run-ts.mjs scripts/test-png16.ts
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { decodePng16, encodePng16 } from '../src/shared/png16';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

/** Chunks of a PNG file, read with Node's Buffer API (independent of the module under test). */
function chunks(png: Uint8Array) {
  const b = Buffer.from(png);
  const list: { type: string; data: Buffer; crcOk: boolean }[] = [];
  let p = 8;
  while (p < b.length) {
    const len = b.readUInt32BE(p);
    const type = b.toString('ascii', p + 4, p + 8);
    const data = b.subarray(p + 8, p + 8 + len);
    list.push({ type, data, crcOk: crc32(b.subarray(p + 4, p + 8 + len)) === b.readUInt32BE(p + 8 + len) });
    p += 12 + len;
  }
  return list;
}

// ---------------------------------------------------------------- structure
const w = 7, h = 5;
const vals = new Float32Array(w * h);
for (let i = 0; i < vals.length; i++) vals[i] = i / (vals.length - 1);
vals[3] = -0.5; // clamped to 0
vals[4] = 1.7; // clamped to 1
vals[5] = NaN; // treated as 0
vals[6] = 0.5; // 32767.5 rounds to 32768
const png = encodePng16(w, h, vals);
check(Buffer.from(png.subarray(0, 8)).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
const cs = chunks(png);
check(cs.map((c) => c.type).join(',') === 'IHDR,IDAT,IEND', `chunk order IHDR, IDAT, IEND (${cs.map((c) => c.type).join(',')})`);
check(cs.every((c) => c.crcOk), 'every chunk CRC matches zlib.crc32');
const ihdr = cs[0].data;
check(ihdr.length === 13, 'IHDR is 13 bytes');
check(ihdr.readUInt32BE(0) === w && ihdr.readUInt32BE(4) === h, `IHDR size ${ihdr.readUInt32BE(0)} x ${ihdr.readUInt32BE(4)}`);
check(ihdr[8] === 16 && ihdr[9] === 0, `bit depth 16, colour type 0 (got ${ihdr[8]}, ${ihdr[9]})`);
check(ihdr[10] === 0 && ihdr[11] === 0 && ihdr[12] === 0, 'compression 0, filter method 0, not interlaced');
check(cs[2].data.length === 0, 'IEND is empty');

const raw = inflateSync(cs[1].data);
check(raw.length === h * (1 + 2 * w), `IDAT inflates to h × (1 + 2w) = ${h * (1 + 2 * w)} bytes (${raw.length})`);
check(raw[0] === 0 && [...Array(h).keys()].every((y) => raw[y * (1 + 2 * w)] <= 4), 'one valid filter byte per row, first row unfiltered');
// Undo the "Up" filter by hand and read big-endian samples.
const rows = Buffer.alloc(h * 2 * w);
for (let y = 0; y < h; y++)
  for (let x = 0; x < 2 * w; x++) {
    const f = raw[y * (1 + 2 * w)], v = raw[y * (1 + 2 * w) + 1 + x];
    const up = y > 0 ? rows[(y - 1) * 2 * w + x] : 0;
    rows[y * 2 * w + x] = f === 2 ? (v + up) & 0xff : v;
  }
const sample = (i: number) => rows.readUInt16BE(i * 2);
const expect = (v: number) => Math.round(Math.min(1, Math.max(0, v || 0)) * 65535);
let mismatch = -1;
for (let i = 0; i < w * h; i++) if (sample(i) !== expect(vals[i])) mismatch = i;
check(mismatch < 0, `big-endian samples equal round(v × 65535)${mismatch >= 0 ? ` (sample ${mismatch}: ${sample(mismatch)})` : ''}`);
check(sample(0) === 0 && sample(w * h - 1) === 65535, 'first sample 0 (far), last 65535 (near)');
check(sample(3) === 0 && sample(4) === 65535 && sample(5) === 0 && sample(6) === 32768, 'clamping: -0.5 → 0, 1.7 → 65535, NaN → 0, 0.5 → 32768');

// ---------------------------------------------------------------- round trip, Uint16 input, a larger map
const back = decodePng16(png);
check(back.w === w && back.h === h && back.data.every((v, i) => v === expect(vals[i])), 'decodePng16(encodePng16(x)) gives the same samples');
const big = new Uint16Array(640 * 480);
for (let i = 0; i < big.length; i++) big[i] = (Math.sin(i / 997) * 0.5 + 0.5) * 65535;
const bigPng = encodePng16(640, 480, big);
const bigBack = decodePng16(bigPng);
check(bigBack.w === 640 && bigBack.h === 480 && bigBack.data.every((v, i) => v === big[i]), `640 × 480 Uint16 round trip (${(bigPng.length / 1024).toFixed(0)} KB)`);
let thrown = false;
try {
  encodePng16(3, 3, new Float32Array(8));
} catch {
  thrown = true;
}
check(thrown, 'encode refuses a sample count that does not match the size');

// ---------------------------------------------------------------- decoding PNGs written by other encoders
/** Builds a greyscale PNG with the given filter per row (Sub, Up, Average, Paeth…), as Pillow or libpng may write. */
function foreignPng(width: number, height: number, depth: 8 | 16, samples: number[], filters: number[]) {
  const bpp = depth / 8, stride = width * bpp;
  const bytes = Buffer.alloc(height * stride);
  samples.forEach((s, i) => (depth === 16 ? bytes.writeUInt16BE(s, i * 2) : (bytes[i] = s)));
  const out = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    out[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const cur = bytes[y * stride + x];
      const a = x >= bpp ? bytes[y * stride + x - bpp] : 0, b = y > 0 ? bytes[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? bytes[(y - 1) * stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[y * (stride + 1) + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(width, 0);
  ih.writeUInt32BE(height, 4);
  ih[8] = depth;
  const z = deflateSync(out);
  // Two IDAT chunks: decoders must join them.
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('tEXt', Buffer.from('Software\0test')),
    chunk('IDAT', z.subarray(0, 10)), chunk('IDAT', z.subarray(10)), chunk('IEND', Buffer.alloc(0))]));
}
const fw = 9, fh = 10;
const s16 = Array.from({ length: fw * fh }, (_, i) => (i * 7919 * 13) % 65536);
const d16 = decodePng16(foreignPng(fw, fh, 16, s16, [0, 1, 2, 3, 4]));
check(d16.w === fw && d16.h === fh && [...d16.data].every((v, i) => v === s16[i]), '16-bit PNG with None, Sub, Up, Average and Paeth rows, split IDAT, extra chunk');
const s8 = Array.from({ length: fw * fh }, (_, i) => (i * 37) % 256);
const d8 = decodePng16(foreignPng(fw, fh, 8, s8, [4, 3, 1, 2]));
check([...d8.data].every((v, i) => v === s8[i] * 257), '8-bit greyscale PNG scaled to 16 bits (× 257)');

const bad = png.slice();
bad[40] ^= 0xff; // inside the IDAT data
thrown = false;
try {
  decodePng16(bad);
} catch {
  thrown = true;
}
check(thrown, 'a corrupted file is refused (CRC)');
thrown = false;
try {
  decodePng16(new Uint8Array(30));
} catch {
  thrown = true;
}
check(thrown, 'a file that is not a PNG is refused');

console.log(failed ? `\n${failed} check(s) failed` : '\nall PNG checks passed');
process.exit(failed ? 1 : 0);
