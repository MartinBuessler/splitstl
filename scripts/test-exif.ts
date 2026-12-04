// EXIF camera fields for the photo scan (src/client/tools/exif.ts): JPEGs built by hand in both byte orders, plus a
// real photo when one is given. node scripts/run-ts.mjs scripts/test-exif.ts [photo.jpg]
import { readFileSync } from 'node:fs';
import { parseCamera } from '../src/client/tools/exif';

let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

/** SOI + APP1 Exif (IFD0: Make, Model, ExifIFD pointer; sub-IFD: FocalLength, FocalLength35) + SOS + EOI. */
function jpeg(le: boolean): DataView {
  const t = new DataView(new ArrayBuffer(200));
  const u16 = (p: number, v: number) => t.setUint16(p, v, le);
  const u32 = (p: number, v: number) => t.setUint32(p, v, le);
  t.setUint16(0, le ? 0x4949 : 0x4d4d);
  u16(2, 42);
  u32(4, 8);
  // IFD0 at 8: 3 entries
  u16(8, 3);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    u16(at, tag);
    u16(at + 2, type);
    u32(at + 4, count);
    u32(at + 8, value);
  };
  entry(10, 0x010f, 2, 6, 100); // "Apple\0" at 100
  entry(22, 0x0110, 2, 9, 110); // "iPhone 7\0" at 110
  entry(34, 0x8769, 4, 1, 50); // sub-IFD at 50
  u32(46, 0);
  // sub-IFD at 50: 2 entries
  u16(50, 2);
  entry(52, 0x920a, 5, 1, 130); // rational at 130
  u16(64, 0xa405);
  u16(66, 3);
  u32(68, 1);
  u16(72, 28); // SHORT inline (first two bytes of the value field)
  u32(76, 0);
  [...'Apple\0'].forEach((c, i) => t.setUint8(100 + i, c.charCodeAt(0)));
  [...'iPhone 7\0'].forEach((c, i) => t.setUint8(110 + i, c.charCodeAt(0)));
  u32(130, 399);
  u32(134, 100);
  const app1Len = 2 + 6 + t.byteLength;
  const out = new Uint8Array(4 + app1Len + 6);
  out.set([0xff, 0xd8, 0xff, 0xe1, app1Len >> 8, app1Len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0], 0);
  out.set(new Uint8Array(t.buffer), 12);
  out.set([0xff, 0xda, 0, 2, 0xff, 0xd9], 4 + app1Len);
  return new DataView(out.buffer);
}

for (const le of [true, false]) {
  const c = parseCamera(jpeg(le));
  check(c?.make === 'Apple' && c.model === 'iPhone 7' && c.focal_mm === 3.99 && c.focal35 === 28, `${le ? 'little' : 'big'}-endian EXIF: ${JSON.stringify(c)}`);
}
check(parseCamera(new DataView(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer)) === null, 'JPEG without EXIF → null');
check(parseCamera(new DataView(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)) === null, 'PNG → null');
const truncated = new Uint8Array(jpeg(true).buffer).slice(0, 60);
let threw = false;
try {
  parseCamera(new DataView(truncated.buffer));
} catch {
  threw = true;
}
check(!threw, 'truncated EXIF does not throw');
if (process.argv[2]) {
  const b = readFileSync(process.argv[2]);
  console.log('photo:', JSON.stringify(parseCamera(new DataView(b.buffer, b.byteOffset, b.length))));
}
if (failed) process.exit(1);
