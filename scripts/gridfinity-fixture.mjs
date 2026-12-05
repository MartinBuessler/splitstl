// Synthetic photo for the Gridfinity cutout tests: dark and coloured tool shapes on a white A4 sheet (landscape), seen
// in perspective on a grey table, with uneven light and noise. Plain JS with its own drawing code (no canvas), shared by
// scripts/test-gridfinity.ts and scripts/e2e-gridfinity-plus.mjs.
import { deflateSync } from 'node:zlib';

/** Sheet in mm (landscape A4: x right along the long side, y down). */
export const FIXTURE_SHEET = [297, 210];

/** Shapes drawn on the sheet, in sheet mm, with their expected size: bbox (w, h) or, for the turned bar, length × width. */
export const FIXTURE_SHAPES = [
  { name: 'bar', kind: 'rect', x: 35, y: 30, w: 120, h: 25, color: [42, 42, 48], size: [120, 25] },
  { name: 'disc', kind: 'circle', cx: 225, cy: 62, r: 22, color: [175, 38, 40], size: [44, 44] },
  { name: 'L', kind: 'poly', pts: [[35, 95], [150, 95], [150, 117], [62, 117], [62, 180], [35, 180]], color: [58, 58, 62], size: [115, 85] },
  { name: 'driver', kind: 'turned', cx: 220, cy: 150, w: 95, h: 16, angle: 22, color: [28, 38, 72], size: [95, 16] },
];

/** Where the sheet's corners land in the photo (top-left, top-right, bottom-right, bottom-left), px. */
export const FIXTURE_CORNERS = [[262, 168], [1352, 226], [1418, 1062], [178, 1004]];

function solve8(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

const map = (H, x, y) => {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
};

function inPoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function shapeAt(x, y) {
  for (const s of FIXTURE_SHAPES) {
    if (s.kind === 'rect' && x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) return s;
    if (s.kind === 'circle' && (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2) return s;
    if (s.kind === 'poly' && inPoly(s.pts, x, y)) return s;
    if (s.kind === 'turned') {
      const a = (s.angle * Math.PI) / 180, dx = x - s.cx, dy = y - s.cy;
      const u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(u) <= s.w / 2 && Math.abs(v) <= s.h / 2) return s;
    }
  }
  return null;
}

/** Renders the photo: RGBA pixels, 2 × 2 supersampled. */
export function syntheticPhoto(width = 1600, height = 1200) {
  const [W, H] = FIXTURE_SHEET;
  const toSheet = solve8(FIXTURE_CORNERS, [[0, 0], [W, 0], [W, H], [0, H]]);
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let py = 0; py < height; py++)
    for (let px = 0; px < width; px++) {
      // Light falls off towards the bottom right.
      const light = 1 - 0.14 * ((px / width) * 0.6 + (py / height) * 0.4);
      let r = 0, g = 0, b = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [u, v] = map(toSheet, px + ox, py + oy);
        let c;
        if (u >= 0 && u <= W && v >= 0 && v <= H) c = shapeAt(u, v)?.color ?? [244, 242, 236];
        else c = [112, 106, 100];
        r += c[0] * light;
        g += c[1] * light;
        b += c[2] * light;
      }
      const o = (py * width + px) * 4, nz = (rnd() - 0.5) * 10;
      data[o] = r / 4 + nz;
      data[o + 1] = g / 4 + nz;
      data[o + 2] = b / 4 + nz;
      data[o + 3] = 255;
    }
  return { width, height, data };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 8-bit RGBA PNG. */
export function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(tb));
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
