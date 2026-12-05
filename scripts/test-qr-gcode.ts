// QR code plates and the G-code viewer, without a browser:
// 1. the QR encoder (src/shared/qrcode.ts, after Project Nayuki) against the published reference codewords
//    (ISO/IEC 18004 "01234567" 1-M, "HELLO WORLD" 1-M and 1-Q), the format and version bit tables and the
//    alignment pattern table, then every matrix read back by an independent decoder written here (format bits,
//    version bits, unmasking, zigzag, de-interleaving, Reed–Solomon syndromes, segment parsing);
// 2. the plates and signs: every body is a closed, valid solid (manifold NoError, watertight, volume > 0);
// 3. the G-code parser (src/shared/gcode.ts) on small synthetic files in the PrusaSlicer, OrcaSlicer, Bambu Studio
//    and Cura flavours (absolute and relative E, arcs, tool changes), the .gcode.3mf reader and the .bgcode decoder.
// usage: node scripts/run-ts.mjs scripts/test-qr-gcode.ts
import Module from 'manifold-3d';
import opentype from 'opentype.js';
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync, zlibSync } from 'fflate';
import { Ecc, QrCode, QrSegment, ALPHANUMERIC_CHARSET } from '../src/shared/qrcode';
import { buildPlate, qrPayload, shapeRings, MIN_MODULE, type PlateOptions } from '../src/shared/qrplate';
import { textShapes } from '../src/client/tools/text3d';
import { meshHealth, measureSoup, soupToMesh, writeModel } from '../src/shared/writers';
import { FEATURES, GcodeParser, heatshrinkDecode, meatpackDecode, parseGcodeFile, readBgcode, type GcodeResult } from '../src/shared/gcode';
import { sampleGcode } from '../src/shared/gcode-sample';

let failed = false;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Independent QR decoder (for tests)
// ---------------------------------------------------------------------------------------------------------------

/** ISO/IEC 18004 Annex E: row/column coordinates of the alignment pattern centres. */
const ALIGN: number[][] = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
  [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
  [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
];

/** Format information strings (EC level bits + mask, BCH(15,5), XOR 101010000010010), published table. */
const FORMAT_TABLE: Record<string, string[]> = {
  L: ['111011111000100', '111001011110011', '111110110101010', '111100010011101', '110011000101111', '110001100011000', '110110001000001', '110100101110110'],
  M: ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'],
  Q: ['011010101011111', '011000001101000', '011111100110001', '011101000000110', '010010010110100', '010000110000011', '010111011011010', '010101111101101'],
  H: ['001011010001001', '001001110111110', '001110011100111', '001100111010000', '000011101100010', '000001001010101', '000110100001100', '000100000111011'],
};
/** Version information strings, published table (version 7 and 8). */
const VERSION_TABLE: Record<number, string> = { 7: '000111110010010100', 8: '001000010110111100' };

// GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1, built here (not the encoder's multiply).
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gmul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** BCH remainder by long division (polynomial as an int). */
function bchRem(value: number, poly: number, polyDeg: number, shift: number): number {
  let v = value << shift;
  for (let bit = 31; bit >= polyDeg; bit--) if ((v >>> bit) & 1) v ^= poly << (bit - polyDeg);
  return v;
}

interface Decoded {
  version: number;
  ecc: 'L' | 'M' | 'Q' | 'H';
  mask: number;
  formatBits: string;
  versionBits: string | null;
  text: string;
  modes: string[];
  syndromesOk: boolean;
  dataCodewords: number[];
  padOk: boolean;
  rawModules: number;
}

function decode(size: number, mod: (x: number, y: number) => boolean): Decoded {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) throw new Error('bad size');
  // Format information, both copies (bit 14 first).
  const f1: number[] = [], f2: number[] = [];
  const read1: [number, number][] = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
  for (const [x, y] of read1) f1.push(mod(x, y) ? 1 : 0);
  for (let i = 0; i < 7; i++) f2.push(mod(8, size - 1 - i) ? 1 : 0);
  for (let i = 0; i < 8; i++) f2.push(mod(size - 8 + i, 8) ? 1 : 0);
  const formatBits = f1.join('');
  if (formatBits !== f2.join('')) throw new Error(`format copies differ: ${formatBits} / ${f2.join('')}`);
  const fmt = parseInt(formatBits, 2) ^ 0x5412;
  const data5 = fmt >>> 10;
  if (bchRem(data5, 0x537, 10, 10) !== (fmt & 0x3ff)) throw new Error('format BCH mismatch');
  const ecc = (['M', 'L', 'H', 'Q'] as const)[data5 >>> 3];
  const mask = data5 & 7;
  if (!mod(8, size - 8)) throw new Error('dark module missing');
  // Version information (versions 7+), both copies.
  let versionBits: string | null = null;
  if (version >= 7) {
    const a: number[] = [], b: number[] = [];
    for (let i = 17; i >= 0; i--) {
      a.push(mod(Math.floor(i / 3), size - 11 + (i % 3)) ? 1 : 0); // bottom left
      b.push(mod(size - 11 + (i % 3), Math.floor(i / 3)) ? 1 : 0); // top right
    }
    versionBits = a.join('');
    if (versionBits !== b.join('')) throw new Error('version copies differ');
    const v = parseInt(versionBits, 2);
    if (v >>> 12 !== version || bchRem(version, 0x1f25, 12, 12) !== (v & 0xfff)) throw new Error('version bits mismatch');
  }
  // Function modules.
  const fn = new Uint8Array(size * size);
  const mark = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size && (fn[y * size + x] = 1);
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) mark(x, y); // top-left finder, separator, format
  for (let y = 0; y < 9; y++) for (let x = size - 8; x < size; x++) mark(x, y);
  for (let y = size - 8; y < size; y++) for (let x = 0; x < 9; x++) mark(x, y);
  for (let i = 0; i < size; i++) {
    mark(6, i);
    mark(i, 6);
  }
  const al = ALIGN[version];
  for (const cy of al) for (const cx of al) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === al[al.length - 1]) || (cx === al[al.length - 1] && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
  }
  if (version >= 7) for (let i = 0; i < 6; i++) for (let k = 0; k < 3; k++) {
    mark(i, size - 11 + k);
    mark(size - 11 + k, i);
  }
  const maskBit = (i: number, j: number): boolean => {
    // i = row, j = column (ISO/IEC 18004 Table 10)
    switch (mask) {
      case 0: return (i + j) % 2 === 0;
      case 1: return i % 2 === 0;
      case 2: return j % 3 === 0;
      case 3: return (i + j) % 3 === 0;
      case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
      case 5: return ((i * j) % 2) + ((i * j) % 3) === 0;
      case 6: return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
      default: return (((i + j) % 2) + ((i * j) % 3)) % 2 === 0;
    }
  };
  // Zigzag read of the data modules.
  const bits: number[] = [];
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let k = 0; k < size; k++) {
      const row = up ? size - 1 - k : k;
      for (const c of [col, col - 1]) if (!fn[row * size + c]) bits.push((mod(c, row) ? 1 : 0) ^ (maskBit(row, c) ? 1 : 0));
    }
    up = !up;
  }
  const rawModules = bits.length;
  const total = Math.floor(bits.length / 8);
  const cw: number[] = [];
  for (let i = 0; i < total; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    cw.push(b);
  }
  // De-interleave and check every block's Reed–Solomon syndromes.
  const { blocks: nb, eccPerBlock: ne } = QrCode.blockInfo(version, Ecc.of(ecc));
  const shortLen = Math.floor(total / nb), nShort = nb - (total % nb);
  const dataLen = (b: number) => shortLen - ne + (b < nShort ? 0 : 1);
  const blocks: number[][] = Array.from({ length: nb }, () => []);
  let p = 0;
  for (let i = 0; i < shortLen - ne + 1; i++) for (let b = 0; b < nb; b++) if (i < dataLen(b)) blocks[b].push(cw[p++]);
  for (let i = 0; i < ne; i++) for (let b = 0; b < nb; b++) blocks[b].push(cw[p++]);
  let syndromesOk = p === total;
  for (const blk of blocks) {
    for (let s = 0; s < ne; s++) {
      let acc = 0;
      for (const c of blk) acc = gmul(acc, EXP[s]) ^ c; // Horner at alpha^s
      if (acc !== 0) syndromesOk = false;
    }
  }
  const data = blocks.flatMap((blk, b) => blk.slice(0, dataLen(b)));
  // Segments.
  const db: number[] = [];
  for (const c of data) for (let k = 7; k >= 0; k--) db.push((c >>> k) & 1);
  let q = 0;
  const take = (n: number) => {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | (db[q++] ?? 0);
    return v;
  };
  const range = version <= 9 ? 0 : version <= 26 ? 1 : 2;
  let text = '';
  const modes: string[] = [];
  let terminated = false;
  while (q + 4 <= db.length) {
    const modeBits = take(4);
    if (modeBits === 0) {
      terminated = true;
      break;
    }
    if (modeBits === 1) {
      modes.push('numeric');
      let n = take([10, 12, 14][range]);
      while (n >= 3) {
        text += String(take(10)).padStart(3, '0');
        n -= 3;
      }
      if (n === 2) text += String(take(7)).padStart(2, '0');
      else if (n === 1) text += String(take(4));
    } else if (modeBits === 2) {
      modes.push('alphanumeric');
      let n = take([9, 11, 13][range]);
      while (n >= 2) {
        const v = take(11);
        text += ALPHANUMERIC_CHARSET[Math.floor(v / 45)] + ALPHANUMERIC_CHARSET[v % 45];
        n -= 2;
      }
      if (n) text += ALPHANUMERIC_CHARSET[take(6)];
    } else if (modeBits === 4) {
      modes.push('byte');
      const n = take([8, 16, 16][range]);
      const bytes = new Uint8Array(n);
      for (let k = 0; k < n; k++) bytes[k] = take(8);
      text += new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } else throw new Error(`mode ${modeBits} not expected`);
  }
  // After the terminator: zero bits to the byte boundary, then 0xEC 0x11 alternately.
  let padOk = true;
  if (terminated) {
    while (q % 8) if (take(1)) padOk = false;
    for (let pad = 0xec; q < db.length; pad ^= 0xec ^ 0x11) if (take(8) !== pad) padOk = false;
  }
  return { version, ecc, mask, formatBits, versionBits, text, modes, syndromesOk, dataCodewords: data, padOk, rawModules };
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Encoder
// ---------------------------------------------------------------------------------------------------------------

const eq = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const refs: [string, string, Ecc, number[], number[]][] = [
  ['ISO 18004 example "01234567" 1-M', '01234567', Ecc.MEDIUM, [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17], [165, 36, 212, 193, 237, 54, 199, 135, 44, 85]],
  ['"HELLO WORLD" 1-M', 'HELLO WORLD', Ecc.MEDIUM, [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]],
  ['"HELLO WORLD" 1-Q', 'HELLO WORLD', Ecc.QUARTILE, [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236], [168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]],
];
for (const [name, text, ecc, data, ec] of refs) {
  const qr = QrCode.encodeSegments(QrSegment.makeSegments(text), ecc, 1, 1, -1, false);
  const got = qr.allCodewords.slice(data.length);
  check(`${name}: data codewords`, eq(qr.dataCodewords, data), qr.dataCodewords.join(' '));
  check(`${name}: error correction codewords`, eq(got, ec), got.join(' '));
}

// Format bits for every level and mask, against the published table.
{
  let bad = 0;
  for (const name of ['L', 'M', 'Q', 'H'] as const)
    for (let mask = 0; mask < 8; mask++) {
      const qr = QrCode.encodeSegments(QrSegment.makeSegments('FORMAT'), Ecc.of(name), 1, 1, mask, false);
      const d = decode(qr.size, (x, y) => qr.getModule(x, y));
      if (d.formatBits !== FORMAT_TABLE[name][mask] || d.mask !== mask || d.ecc !== name) bad++;
    }
  check('format bits of the 32 level/mask pairs match the published table', bad === 0, `${bad} wrong`);
}

// Alignment patterns of every version, against Annex E.
{
  const bad: number[] = [];
  for (let v = 1; v <= 40; v++) {
    const qr = QrCode.encodeSegments([QrSegment.makeBytes([1])], Ecc.LOW, v, v, 0, false);
    if (!eq(qr.getAlignmentPatternPositions(), ALIGN[v])) bad.push(v);
  }
  check('alignment pattern positions of versions 1–40 match ISO 18004 Annex E', !bad.length, bad.join(','));
}

// Capacities of the published table (bytes in byte mode).
{
  const cap = (v: number, e: Ecc) => Math.floor((QrCode.getNumDataCodewords(v, e) * 8 - 4 - (v < 10 ? 8 : 16)) / 8);
  const known: [number, Ecc, number][] = [
    [1, Ecc.LOW, 17], [1, Ecc.MEDIUM, 14], [1, Ecc.QUARTILE, 11], [1, Ecc.HIGH, 7], [2, Ecc.LOW, 32], [2, Ecc.HIGH, 14],
    [10, Ecc.MEDIUM, 213], [40, Ecc.LOW, 2953], [40, Ecc.MEDIUM, 2331], [40, Ecc.QUARTILE, 1663], [40, Ecc.HIGH, 1273],
  ];
  const wrong = known.filter(([v, e, n]) => cap(v, e) !== n).map(([v, e, n]) => `${v}-${e.name}: ${cap(v, e)} ≠ ${n}`);
  check('byte capacities match the published table', !wrong.length, wrong.join('; '));
}

// Version information (versions 7 and 8) against the published table.
for (const v of [7, 8]) {
  const qr = QrCode.encodeSegments([QrSegment.makeBytes([65])], Ecc.LOW, v, v, 3, false);
  const d = decode(qr.size, (x, y) => qr.getModule(x, y));
  check(`version ${v} information bits`, d.versionBits === VERSION_TABLE[v], String(d.versionBits));
}

// Round trips through the independent decoder: modes, levels, sizes, UTF-8, every mask.
const samples: [string, string][] = [
  ['numeric', '3141592653589793238462643383279'],
  ['alphanumeric', 'HTTPS://SPLITSTL.COM/TOOLS/'],
  ['URL', 'https://splitstl.com/tools/3d-qr-code-generator.html'],
  ['UTF-8', 'Grüße aus Wien — café, 3D 打印 🙂'],
  ['Wi-Fi', qrPayload({ kind: 'wifi', ssid: 'Atelier; "5G"', password: 'p@ss:w,rd\\1', security: 'WPA', hidden: true })],
  ['vCard', qrPayload({ kind: 'vcard', first: 'Ada', last: 'Lovelace', org: 'Analytical Engines, Ltd', title: 'Mathematician', phone: '+44 20 7946 0000', email: 'ada@example.org', url: 'https://example.org', street: '12 St James’s Square', city: 'London', zip: 'SW1Y 4JH', country: 'UK' })],
  ['e-mail', qrPayload({ kind: 'email', to: 'hello@example.org', subject: 'Bonjour & merci', body: 'Une ligne\nune autre' })],
  ['phone', qrPayload({ kind: 'phone', number: '+43 1 234 56 78' })],
  ['long (version 25+)', 'x'.repeat(900)],
];
for (const [name, text] of samples) {
  for (const e of [Ecc.LOW, Ecc.MEDIUM, Ecc.QUARTILE, Ecc.HIGH]) {
    let ok = false, detail = '';
    try {
      const qr = QrCode.encodeText(text, e);
      const d = decode(qr.size, (x, y) => qr.getModule(x, y));
      ok = d.text === text && d.syndromesOk && d.padOk && d.ecc === qr.errorCorrectionLevel.name && d.mask === qr.mask && d.rawModules === QrCode.getNumRawDataModules(qr.version);
      detail = `version ${qr.version}, ${d.ecc}, mask ${d.mask}, ${d.modes.join('+')}${ok ? '' : `, got ${JSON.stringify(d.text).slice(0, 60)} syndromes ${d.syndromesOk} pad ${d.padOk}`}`;
    } catch (err) {
      detail = String(err);
    }
    check(`decode ${name} at ${e.name}`, ok, detail);
  }
}
{
  // Every mask, forced, on a version 7 code (version bits present).
  let bad = 0;
  for (let mask = 0; mask < 8; mask++) {
    const qr = QrCode.encodeSegments(QrSegment.makeSegments('Mask test ' + mask + ' '.repeat(80)), Ecc.QUARTILE, 7, 40, mask, false);
    const d = decode(qr.size, (x, y) => qr.getModule(x, y));
    if (d.mask !== mask || !d.syndromesOk || !d.text.startsWith('Mask test ' + mask)) bad++;
  }
  check('all 8 masks decode', bad === 0, `${bad} failed`);
}
check('Wi-Fi payload escapes ; , : " and \\', qrPayload({ kind: 'wifi', ssid: 'a;b', password: 'c:d"e', security: 'WPA', hidden: false }) === 'WIFI:T:WPA;S:a\\;b;P:c\\:d\\"e;;');
check('open Wi-Fi payload has no password', qrPayload({ kind: 'wifi', ssid: 'Guest', password: 'x', security: 'nopass', hidden: false }) === 'WIFI:T:nopass;S:Guest;;');
{
  let threw = false;
  try {
    QrCode.encodeText('x'.repeat(3000), Ecc.LOW);
  } catch {
    threw = true;
  }
  check('more than 2953 bytes is refused', threw);
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Plates and signs
// ---------------------------------------------------------------------------------------------------------------

const wasm = await Module();
wasm.setup();
const font = (file: string) => opentype.parse(readFileSync(`public/fonts/${file}`).buffer as ArrayBuffer);
const archivo = font('ArchivoBlack-Regular.ttf');
const textRings = (s: string, cap: number) => shapeRings(textShapes(archivo, s, cap).shapes);

function solid(name: string, soup: Float32Array, expectBodies?: number) {
  const h = meshHealth(soup);
  const mesh = soupToMesh(soup);
  let status = 'n/a', vol = 0, bodies = 0;
  try {
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
    status = m.status();
    vol = m.volume();
    bodies = m.decompose().length;
    m.delete();
  } catch (e) {
    status = String(e);
  }
  const ok = h.watertight && status === 'NoError' && vol > 0 && (expectBodies === undefined || bodies === expectBodies);
  const size = measureSoup(soup).size;
  check(name, ok, `${soup.length / 9} tris, ${size.map((v) => v.toFixed(1)).join('×')} mm, open=${h.openEdges} nonManifold=${h.nonManifoldEdges} manifold=${status} vol=${(vol / 1000).toFixed(2)}cm3 bodies=${bodies}`);
  return size;
}

const base: PlateOptions = { mode: 'qr', quiet: 2, width: 60, shape: 'rect', radius: 3, thickness: 3, relief: 1, style: 'raised', text: null, textPos: 'below', icon: 'none', mount: 'none', holeD: 5, border: 0 };
const qrOf = (text: string, e = Ecc.MEDIUM) => {
  const qr = QrCode.encodeText(text, e);
  return { size: qr.size, dark: qr.matrix() };
};
const wifiText = qrPayload({ kind: 'wifi', ssid: 'Atelier', password: 'correct horse battery', security: 'WPA', hidden: false });
const cases: [string, PlateOptions, number][] = [
  ['Wi-Fi plate, raised, text + icon below, stand', { ...base, matrix: qrOf(wifiText), text: textRings('Atelier', 5), icon: 'wifi', mount: 'stand' }, 3],
  ['URL keychain tag, inset', { ...base, matrix: qrOf('https://splitstl.com'), width: 35, shape: 'tag', style: 'inset', relief: 0.8, text: textRings('splitstl.com', 3.5), textPos: 'above' }, 2],
  ['vCard plate, raised, hanging hole, quiet 4', { ...base, matrix: qrOf(samples[5][1], Ecc.QUARTILE), width: 90, quiet: 4, mount: 'hole', holeD: 6 }, 2],
  ['phone plate, inset, stand, no text', { ...base, matrix: qrOf('tel:+4312345678', Ecc.HIGH), width: 40, style: 'inset', relief: 1, mount: 'stand' }, 3],
  ['Wi-Fi icon only, text above, hole', { ...base, matrix: qrOf(wifiText, Ecc.LOW), icon: 'wifi', textPos: 'above', mount: 'hole' }, 2],
];
for (const [name, o, nBodies] of cases) {
  const r = buildPlate(wasm, o);
  check(`${name}: ${nBodies} bodies for the 3MF`, r.bodies.length === nBodies, r.bodies.map((b) => b.name).join(', '));
  for (const b of r.bodies) solid(`${name} · ${b.name}`, b.soup, b.name === 'code' || b.name === 'face' || b.name === 'text' ? undefined : 1);
  r.solids.forEach((s, i) => solid(`${name} · STL solid ${i + 1}`, s, 1));
  const N = o.matrix!.size;
  const expectM = o.width / (N + 2 * o.quiet);
  check(`${name}: plate ${o.width} mm wide, module ${expectM.toFixed(2)} mm`, Math.abs(r.size[0] - o.width) < 0.05 && Math.abs(r.module - expectM) < 1e-9, `${r.size.map((v) => v.toFixed(2)).join(' × ')}, module ${r.module.toFixed(3)} mm, min width ${r.minWidth.toFixed(1)} mm`);
  const top = measureSoup(r.solids[0]).size[2];
  const want = o.style === 'raised' ? o.thickness + o.relief : o.thickness;
  check(`${name}: height ${want} mm, colour change at ${r.swapZ} mm`, Math.abs(top - want) < 1e-3 && Math.abs(r.swapZ - (o.style === 'raised' ? o.thickness : o.thickness - o.relief)) < 1e-6);
  // The 3MF writer keeps the bodies apart.
  const f = writeModel('3mf', r.bodies.map(({ name, soup }) => ({ name, soup })), name);
  const model = strFromU8(unzipSync(f)['3D/3dmodel.model']);
  check(`${name}: 3MF holds ${nBodies} objects`, (model.match(/<object /g) || []).length === nBodies);
}
{
  // Module size check: a long vCard on a small plate is under 1.2 mm.
  const r = buildPlate(wasm, { ...base, matrix: qrOf(samples[5][1], Ecc.HIGH), width: 40 });
  check('small modules are reported (under 1.2 mm)', r.module < MIN_MODULE && r.minWidth > 40, `module ${r.module.toFixed(2)} mm, needs ${r.minWidth.toFixed(0)} mm`);
  // Long text shrinks to fit the plate.
  const t = buildPlate(wasm, { ...base, matrix: qrOf('A'), width: 30, text: textRings('A very long caption under the code', 5) });
  check('a long caption is scaled to the plate width', t.textScale < 1 && Math.abs(t.size[0] - 30) < 0.05, `scale ${t.textScale.toFixed(2)}`);
}
// The code on the plate reads back: sample the top face of the dark marks at each module centre (raised: top of the
// code body; cut in: holes of the face), with and without a caption and an icon, above or below, on a plate or a tag.
// The ring of quiet-zone modules around the code must stay light (no caption or icon over it).
{
  const text = 'https://splitstl.com/tools/';
  const qr = QrCode.encodeText(text, Ecc.MEDIUM);
  const variants: [string, Partial<PlateOptions>][] = [
    ['no caption', {}],
    ['caption and icon below', { text: textRings('splitstl.com', 4), icon: 'wifi', textPos: 'below' }],
    ['caption and icon above, hanging hole', { text: textRings('splitstl.com', 4), icon: 'wifi', textPos: 'above', mount: 'hole' }],
    ['keychain tag, caption below, quiet zone 3', { text: textRings('Tools', 4), shape: 'tag', quiet: 3 }],
    ['cut-in code, caption below', { text: textRings('splitstl.com', 4), style: 'inset' }],
  ];
  for (const [name, extra] of variants) {
    const o: PlateOptions = { ...base, matrix: { size: qr.size, dark: qr.matrix() }, width: 50, ...extra };
    const r = buildPlate(wasm, o);
    const inset = o.style === 'inset';
    // Raised: top faces of the code body. Cut in: top faces of the face body (light) → dark = not inside.
    const body = r.bodies[1].soup;
    const zTop = o.thickness + (inset ? 0 : o.relief);
    const tris: number[][] = [];
    for (let i = 0; i < body.length; i += 9) if (Math.abs(body[i + 2] - zTop) < 1e-4 && Math.abs(body[i + 5] - zTop) < 1e-4 && Math.abs(body[i + 8] - zTop) < 1e-4) tris.push([body[i], body[i + 1], body[i + 3], body[i + 4], body[i + 6], body[i + 7]]);
    const hit = (px: number, py: number) =>
      tris.some(([ax, ay, bx, by, cx, cy]) => {
        const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by), d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy), d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
      });
    const dark = (px: number, py: number) => (inset ? !hit(px, py) : hit(px, py));
    const m = r.module, c = r.code!;
    const at = (x: number, y: number) => dark(c.left + (x + 0.5) * m, c.top - (y + 0.5) * m);
    const d = decode(qr.size, at);
    let quietDark = 0;
    for (let k = -o.quiet; k < qr.size + o.quiet; k++)
      for (const [x, y] of [[k, -o.quiet], [k, qr.size + o.quiet - 1], [-o.quiet, k], [qr.size + o.quiet - 1, k]]) if (at(x, y)) quietDark++;
    // The quiet zone's outer ring must exist on the plate (light) and the caption must not reach any quiet-zone module.
    let marginDark = 0;
    for (let q = 1; q <= o.quiet; q++)
      for (let k = -q; k < qr.size + q; k++)
        for (const [x, y] of [[k, -q], [k, qr.size + q - 1], [-q, k], [qr.size + q - 1, k]]) if (at(x, y)) marginDark++;
    check(`printed code reads back (${name})`, d.text === text && d.syndromesOk && quietDark === 0 && marginDark === 0, `${d.text}, ${marginDark} dark quiet-zone modules`);
  }
}
{
  // Signs.
  const house = buildPlate(wasm, { ...base, mode: 'sign', text: textRings('12', 40), cap: 40, border: 3, radius: 6, mount: 'hole' });
  house.bodies.forEach((b) => solid(`house number sign, border, hole · ${b.name}`, b.soup));
  house.solids.forEach((s) => solid('house number sign · STL solid', s, 1));
  const wifiSign = buildPlate(wasm, { ...base, mode: 'sign', text: textRings('Wi-Fi', 12), cap: 12, icon: 'wifi', border: 2, style: 'inset', relief: 1, mount: 'stand' });
  check('Wi-Fi sign (inset) has base, face and stand', wifiSign.bodies.map((b) => b.name).join(',') === 'base,face,stand');
  wifiSign.bodies.forEach((b) => solid(`Wi-Fi sign, inset, stand · ${b.name}`, b.soup));
  const door = buildPlate(wasm, { ...base, mode: 'sign', text: textRings('Atelier\nSalle 2', 10), cap: 10, border: 0, shape: 'tag' });
  door.solids.forEach((s) => solid('two-line door sign, tag · STL solid', s, 1));
}

// ---------------------------------------------------------------------------------------------------------------
// 3. G-code
// ---------------------------------------------------------------------------------------------------------------
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const fmtS = (r: GcodeResult) => `${r.stats.layers} layers, ${r.stats.segments} segments, extrude ${r.stats.extrudeMm.toFixed(2)} mm, filament ${r.stats.filamentMm.toFixed(3)} mm, time ${r.stats.timeComment ?? '–'} / ${r.stats.timeFeed.toFixed(1)} s`;
const parseText = (text: string, chunk = 37) => {
  const p = new GcodeParser();
  for (let i = 0; i < text.length; i += chunk) p.push(text.slice(i, i + chunk)); // odd chunk size: lines split anywhere
  return p.finish();
};
const featMm = (r: GcodeResult, f: string) => r.stats.featureMm[FEATURES.indexOf(f as (typeof FEATURES)[number])];
/** A square of side `s` at (x0, y0) as G1 moves, E per mm `k` (relative). */
const square = (x0: number, y0: number, s: number, k: number) =>
  [`G1 X${x0} Y${y0} F9000`, `G1 X${x0 + s} Y${y0} E${(s * k).toFixed(5)} F1800`, `G1 X${x0 + s} Y${y0 + s} E${(s * k).toFixed(5)}`, `G1 X${x0} Y${y0 + s} E${(s * k).toFixed(5)}`, `G1 X${x0} Y${y0} E${(s * k).toFixed(5)}`].join('\n');

// PrusaSlicer: relative E (M83), ;LAYER_CHANGE + ;Z: + ;HEIGHT:, ;TYPE:, retractions, footer estimates.
const prusa = [
  '; generated by PrusaSlicer 2.8.1+win64 on 2026-12-05 at 10:00:00 UTC',
  'M83 ; extruder relative mode', 'G90', 'G28', 'G92 E0',
  ';TYPE:Custom', 'G1 Z0.2 F720', 'G1 X10 Y5 F9000', 'G1 X60 Y5 E2.5 F1200 ; intro line',
  ...[0.2, 0.4, 0.6].flatMap((z, i) => [
    ';LAYER_CHANGE', `;Z:${z}`, ';HEIGHT:0.2', 'G1 E-.8 F2100', `G1 Z${z} F720`, 'G1 E.8 F2100',
    ';TYPE:External perimeter', square(20, 20, 10, 0.04),
    ';TYPE:Perimeter', square(21, 21, 8, 0.04),
    ';TYPE:Internal infill', 'G1 X21 Y21 F9000', `G1 X29 Y29 E${(8 * Math.SQRT2 * 0.04).toFixed(5)} F4800`,
    i === 2 ? ';TYPE:Top solid infill\nG1 X21 Y29 F9000\nG1 X29 Y21 E0.4' : '',
  ]),
  ';TYPE:Custom', 'G1 E-.8 F2100', 'G1 Z10 F720', 'M84',
  '; filament used [mm] = 12.34', '; filament used [g] = 0.04', '; total filament used [g] = 0.04',
  '; estimated printing time (normal mode) = 1h 2m 3s', '; estimated printing time (silent mode) = 1h 5m 0s',
  '; filament_diameter = 1.75', '; filament_density = 1.27', '; extruder_colour = ""', '; filament_colour = #FF8000', '; printer_model = MK4S',
].join('\n');
{
  const r = parseText(prusa);
  const s = r.stats;
  check('Prusa: 3 layers (intro line merged into the first)', s.layers === 3 && r.layerStart.length === 3, fmtS(r));
  check('Prusa: layer Z 0.2 / 0.4 / 0.6', near(r.layerZ[0], 0.2, 1e-6) && near(r.layerZ[1], 0.4, 1e-6) && near(r.layerZ[2], 0.6, 1e-6), Array.from(r.layerZ).join(', '));
  check('Prusa: 3 × 40 mm external perimeter, 3 × 32 mm perimeter', near(featMm(r, 'outer'), 120, 1e-6) && near(featMm(r, 'inner'), 96, 1e-6), `${featMm(r, 'outer')} / ${featMm(r, 'inner')}`);
  check('Prusa: top solid infill only on the last layer', near(featMm(r, 'top'), 8 * Math.SQRT2, 1e-4) && near(featMm(r, 'infill'), 3 * 8 * Math.SQRT2, 1e-4));
  check('Prusa: estimated time from the normal-mode comment', s.timeComment === 3723, String(s.timeComment));
  check('Prusa: filament and weight from the footer', s.filamentMmComment === 12.34 && s.filamentGComment === 0.04 && s.density === 1.27, `${s.filamentMmComment} mm, ${s.filamentGComment} g`);
  const eSum = 2.5 + 3 * (40 * 0.04 + 32 * 0.04 + +(8 * Math.SQRT2 * 0.04).toFixed(5)) + 0.4 - 0.8;
  check('Prusa: summed E (relative) with retractions', near(s.filamentMm, eSum, 1e-3), `${s.filamentMm.toFixed(4)} vs ${eSum.toFixed(4)}`);
  check('Prusa: 4 retractions, slicer and printer read', s.retractions === 4 && /PrusaSlicer 2\.8\.1/.test(s.slicer ?? '') && s.printerModel === 'MK4S', `${s.retractions}, ${s.slicer}, ${s.printerModel}`);
  check('Prusa: bounding box of the extrusions', near(s.min[0], 10, 1e-6) && near(s.max[0], 60, 1e-6) && near(s.min[2], 0.2, 1e-6) && near(s.max[2], 0.6, 1e-6), `${s.min} → ${s.max}`);
  check('Prusa: filament colour', s.toolColors.join() === '#ff8000');
  // Same file in one chunk and with CRLF line ends.
  const r2 = parseText(prusa.replace(/\n/g, '\r\n'), 1 << 20);
  check('Prusa: CRLF and chunking give the same result', r2.stats.layers === 3 && r2.stats.segments === s.segments && near(r2.stats.extrudeMm, s.extrudeMm, 1e-6));
}

// OrcaSlicer: arcs (G2/G3 with I J and with R), ;TYPE: names of Orca, total layer number.
const orca = [
  '; generated by OrcaSlicer 2.2.0 on 2026-12-05 at 10:00:00', '; total layer number: 2', 'M83', 'G90', 'G21',
  ';LAYER_CHANGE', ';Z:0.2', ';HEIGHT:0.2', 'G1 Z.2 F720',
  ';TYPE:Outer wall', 'G1 X105 Y100 F9000', 'G2 X105 Y100 I-5 J0 E1.2 F1800',
  ';TYPE:Sparse infill', 'G1 X100 Y100 F9000', 'G3 X95 Y105 R5 E.4',
  ';LAYER_CHANGE', ';Z:0.4', ';HEIGHT:0.2', 'G1 Z.4',
  ';TYPE:Inner wall', 'G1 X105 Y100 F9000', 'G3 X105 Y100 I-5 J0 E1.2',
  ';TYPE:Bridge', 'G1 X100 Y100', 'G1 X110 Y100 E.3',
  '; estimated printing time (normal mode) = 5m 7s',
].join('\n');
{
  const r = parseText(orca);
  const s = r.stats;
  const circle = 2 * Math.PI * 5;
  check('Orca: 2 layers as declared', s.layers === 2 && s.declaredLayers === 2, fmtS(r));
  check('Orca: full-circle G2 (I/J) tessellated to its length', near(featMm(r, 'outer'), circle, circle * 0.005) && near(featMm(r, 'inner'), circle, circle * 0.005), `${featMm(r, 'outer').toFixed(3)} vs ${circle.toFixed(3)}`);
  check('Orca: quarter G3 with R', near(featMm(r, 'infill'), (Math.PI / 2) * 5, 0.05), featMm(r, 'infill').toFixed(3));
  // G3 R5 from (100,100) to (95,105), counter-clockwise, R > 0 = the short arc: centre (95,100) (Marlin's rule).
  let okArc = true;
  for (let i = 0; i < r.count; i++) {
    if (r.kind[i] !== FEATURES.indexOf('infill')) continue;
    const x = r.pos[i * 3], y = r.pos[i * 3 + 1];
    if (Math.abs(Math.hypot(x - 95, y - 100) - 5) > 0.01 || x < 95 - 1e-6 || y < 100 - 1e-6) okArc = false;
  }
  check('Orca: R arc centre on the correct side', okArc);
  check('Orca: bounding box includes the arcs', near(s.min[0], 95, 0.01) && near(s.max[0], 110, 0.01) && near(s.min[1], 95, 0.01) && near(s.max[1], 105, 0.01), `${s.min.map((v) => v.toFixed(2))} → ${s.max.map((v) => v.toFixed(2))}`);
  check('Orca: 2 arcs + 2 full circles counted, bridge type', s.arcs === 3 && near(featMm(r, 'bridge'), 10, 1e-6), `${s.arcs} arcs`);
  check('Orca: time comment', s.timeComment === 307);
}

// Bambu Studio: ; CHANGE_LAYER, ; Z_HEIGHT:, ; FEATURE:, header with colons, tool change, filament colours.
const bambu = [
  '; HEADER_BLOCK_START', '; BambuStudio 02.02.00.85', '; model printing time: 10m 5s; total estimated time: 12m 30s', '; total layer number: 2',
  '; total filament length [mm] : 250.5,10.25', '; total filament weight [g] : 0.75,0.03', '; filament_density: 1.25,1.24', '; filament_diameter: 1.75,1.75', '; HEADER_BLOCK_END',
  '; filament_colour = #FF0000;#00FF00', 'M83', 'T1000', 'G90',
  '; FEATURE: Custom', 'G1 Z.2 F720', 'G1 X20 Y1 F9000', 'G1 X80 Y1 E3 F1200',
  '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2', '; layer num/total_layer_count: 1/2',
  '; FEATURE: Outer wall', square(40, 40, 20, 0.04),
  '; FEATURE: Floating vertical shell', square(41, 41, 18, 0.04),
  '; CHANGE_LAYER', '; Z_HEIGHT: 0.4', '; LAYER_HEIGHT: 0.2', '; layer num/total_layer_count: 2/2',
  'G1 Z.4', 'M620 S1A', 'T1', 'M621 S1A',
  '; FEATURE: Top surface', square(40, 40, 20, 0.04),
  '; FEATURE: Prime tower', 'G1 X150 Y150 F9000', 'G1 X160 Y150 E.4',
  'T255',
].join('\n');
{
  const r = parseText(bambu);
  const s = r.stats;
  check('Bambu: 2 layers, declared 2', s.layers === 2 && s.declaredLayers === 2, fmtS(r));
  check('Bambu: total estimated time preferred', s.timeComment === 750, String(s.timeComment));
  check('Bambu: filament length and weight summed over the filaments', near(s.filamentMmComment ?? 0, 260.75, 1e-6) && near(s.filamentGComment ?? 0, 0.78, 1e-9) && s.density === 1.25, `${s.filamentMmComment} mm, ${s.filamentGComment} g`);
  check('Bambu: tools 0 and 1 used, T1000/T255 ignored', s.tools.join() === '0,1', s.tools.join());
  check('Bambu: filament colours', s.toolColors.join() === '#ff0000,#00ff00');
  check('Bambu: feature names', near(featMm(r, 'outer'), 80, 1e-6) && near(featMm(r, 'inner'), 72, 1e-6) && near(featMm(r, 'top'), 80, 1e-6) && near(featMm(r, 'tower'), 10, 1e-6) && near(featMm(r, 'custom'), 60, 1e-6));
  check('Bambu: slicer from the header', /BambuStudio 02\.02/.test(s.slicer ?? ''), String(s.slicer));
  let toolOk = true;
  for (let i = 0; i < r.count; i++) if (r.kind[i] === FEATURES.indexOf('top') && r.tool[i] !== 1) toolOk = false;
  check('Bambu: moves after T1 carry tool 1', toolOk);
}

// Cura: absolute E (M82), ;LAYER:n, Cura type names, G92 E0 resets, retractions in absolute E, ;TIME:, metres.
const cura = [
  ';FLAVOR:Marlin', ';TIME:1234', ';Filament used: 0.5m', ';Layer height: 0.2', ';Generated with Cura_SteamEngine 5.7.1', ';LAYER_COUNT:2',
  'M82 ;absolute extrusion mode', 'G92 E0', 'G1 Z0.3 F720', 'G1 X0.1 Y20 F5000', 'G1 X0.1 Y200 E15 F1500', 'G92 E0',
  ';LAYER:0', 'G0 F6000 X10 Y10 Z0.2', ';TYPE:WALL-OUTER', 'G1 F1800 X20 Y10 E0.4', 'G1 X20 Y20 E0.8', 'G1 F2700 E0.3', 'G0 F6000 X30 Y30', 'G1 F2700 E0.8',
  ';TYPE:SKIN', 'G1 F1800 X40 Y30 E1.2', ';TYPE:FILL', 'G1 X40 Y40 E1.6', 'G92 E0',
  ';LAYER:1', 'G0 X10 Y10 Z0.4', ';TYPE:WALL-INNER', 'G1 X20 Y10 E0.4', ';TYPE:SUPPORT-INTERFACE', 'G1 X20 Y20 E0.8', ';TYPE:SUPPORT', 'G1 X10 Y20 E1.2', ';TYPE:SKIRT', 'G1 X10 Y10 E1.6',
  ';TIME_ELAPSED:1200.5', 'M82',
].join('\n');
{
  const r = parseText(cura);
  const s = r.stats;
  check('Cura: 2 layers, declared 2', s.layers === 2 && s.declaredLayers === 2, fmtS(r));
  check('Cura: ;TIME: in seconds, filament in metres', s.timeComment === 1234 && s.filamentMmComment === 500, `${s.timeComment} s, ${s.filamentMmComment} mm`);
  check('Cura: summed absolute E across G92 resets', near(s.filamentMm, 15 + 1.6 + 1.6, 1e-9), s.filamentMm.toFixed(4));
  check('Cura: one retraction (absolute E going down)', s.retractions === 1, String(s.retractions));
  check('Cura: type names', near(featMm(r, 'outer'), 20, 1e-9) && near(featMm(r, 'solid'), 10, 1e-9) && near(featMm(r, 'infill'), 10, 1e-9) && near(featMm(r, 'inner'), 10, 1e-9) && near(featMm(r, 'supportInterface'), 10, 1e-9) && near(featMm(r, 'support'), 10, 1e-9) && near(featMm(r, 'skirt'), 10, 1e-9));
  check('Cura: slicer', /Cura_SteamEngine 5\.7\.1/.test(s.slicer ?? ''), String(s.slicer));
}

// No layer comments: layers from Z, G91 relative moves, inches, time from feedrates.
const plain = [
  'G21', 'G90', 'M83', 'G1 Z0.2 F600', 'G1 X0 Y0 F6000', 'G1 X10 Y0 E0.5 F600', 'G1 Z0.5 F600', 'G1 X0 Y0 F6000', 'G1 Z0.4', 'G1 X10 Y0 E0.5 F600',
  'G91', 'G1 Z0.2', 'G1 X-10 E0.5', 'G90', 'G20', 'G1 X0 Y0.3937 E0.01968 F23.622', 'G21',
].join('\n');
{
  const r = parseText(plain);
  const s = r.stats;
  check('no comments: 3 layers from the Z of extrusions (z-hop ignored)', s.layers === 3 && near(r.layerZ[0], 0.2, 1e-6) && near(r.layerZ[1], 0.4, 1e-6) && near(r.layerZ[2], 0.6, 1e-6), `${s.layers}: ${Array.from(r.layerZ).join(', ')}`);
  check('no comments: G91 relative move and G20 inches', near(s.extrudeMm, 30 + 10, 1e-3) && near(s.max[1], 10, 1e-3), `${s.extrudeMm.toFixed(3)} mm, max y ${s.max[1].toFixed(3)}`);
  // time: travel and extrusion distances over feedrates
  const t = 0.2 / 10 + 0 + 10 / 10 + 0.3 / 10 + 10 / 100 + 0.1 / 100 + 10 / 10 + 0.2 / 10 + 10 / 10 + 10 / 10;
  check('no comments: time from feedrates, at least distance / speed', s.timeFeed >= t && s.timeFeed < 3 * t && s.timeComment === null, `${s.timeFeed.toFixed(3)} s, distance / speed ${t.toFixed(3)} s`);
  // One straight move from rest: 100 mm at 100 mm/s, 1000 mm/s² → 0.1 s + 0.9 s + 0.1 s.
  const one = parseText(['M204 S1000', 'G1 X100 F6000', ''].join('\n')).stats.timeFeed;
  check('time model: a 100 mm move at 100 mm/s with 1000 mm/s² takes 1.1 s', near(one, 1.1, 1e-9), one.toFixed(4));
  // A square at 100 mm/s: four stops at 5 mm/s corners → slower than distance / speed.
  const sq = parseText(['M204 S1000', 'G1 X0 Y0 F6000', 'G1 X50', 'G1 Y50', 'G1 X0', 'G1 Y0', ''].join('\n')).stats.timeFeed;
  check('time model: square corners slow down', sq > 2 && sq < 2.6, sq.toFixed(3));
}

// Collinear moves of the same kind are merged; layer starts stay exact.
{
  const lines = ['M83', ';LAYER_CHANGE', 'G1 Z.2', 'G1 X0 Y0 F600', ';TYPE:Perimeter'];
  for (let i = 1; i <= 100; i++) lines.push(`G1 X${i} Y0 E0.01`);
  lines.push(';LAYER_CHANGE', 'G1 Z.4', ...Array.from({ length: 50 }, (_, i) => `G1 X${100 - 2 * (i + 1)} Y0 E0.01`));
  const r = parseText(lines.join('\n'));
  check('collinear extrusions merged (100 + 50 moves → 4 segments), layers kept', r.stats.segments <= 5 && r.stats.layers === 2 && near(r.stats.extrudeMm, 200, 1e-6), `${r.stats.segments} segments`);
}

// The example amphora.
{
  const ex = sampleGcode();
  const r = parseText(ex.text, 1 << 16);
  const s = r.stats;
  check(`example amphora: ${ex.layers} layers`, s.layers === ex.layers, fmtS(r));
  check('example amphora: summed E equals the footer value', near(s.filamentMm, s.filamentMmComment ?? -1, 1), `${s.filamentMm.toFixed(2)} vs ${s.filamentMmComment}`);
  const kinds = ['skirt', 'outer', 'inner', 'solid', 'top', 'infill'].filter((k) => featMm(r, k) > 0);
  check('example amphora: six feature types', kinds.length === 6, kinds.join(', '));
  check('example amphora: height', near(s.max[2], ex.height, 1e-3), String(s.max[2]));
}

// .gcode.3mf: two plates, one stored and one deflated, read through the central directory.
{
  const zip = zipSync({
    '3D/3dmodel.model': strToU8('<model/>'),
    'Metadata/plate_1.gcode': [strToU8(bambu), { level: 0 }],
    'Metadata/plate_1.gcode.md5': strToU8('x'),
    'Metadata/plate_2.gcode': [strToU8(prusa), { level: 9 }],
  });
  const blob = new Blob([zip]);
  const a = await parseGcodeFile(blob);
  check('.gcode.3mf: plates listed, first plate read (stored entry)', a.format === '3mf' && a.plates.join() === '1,2' && a.plate === 1 && a.stats.layers === 2 && a.stats.tools.join() === '0,1', `${a.format} plates ${a.plates} → ${a.plate}, ${fmtS(a)}`);
  const b = await parseGcodeFile(blob, { plate: 2 });
  check('.gcode.3mf: plate 2 (deflated entry, streamed)', b.plate === 2 && b.stats.layers === 3 && b.stats.timeComment === 3723, fmtS(b));
  const big = sampleGcode().text;
  const c = await parseGcodeFile(new Blob([zipSync({ 'Metadata/plate_1.gcode': strToU8(big) })]));
  check('.gcode.3mf: a 2 MB plate through the streaming inflater', c.stats.layers === sampleGcode().layers, `${(big.length / 1e6).toFixed(1)} MB, ${fmtS(c)}`);
  const plainFile = await parseGcodeFile(new Blob([strToU8(big)]));
  check('plain .gcode through the stream reader', plainFile.format === 'gcode' && plainFile.stats.segments === c.stats.segments);
}

// .bgcode: header, metadata blocks (none / deflate), G-code blocks (Heatshrink 12/4 + MeatPack with comments,
// Heatshrink 11/4 without encoding), CRC slots. Written by small encoders below, read back and compared with
// the same G-code as text.
{
  const hsEncode = (src: Uint8Array, W: number, L: number) => {
    const bits: number[] = [];
    const put = (v: number, n: number) => {
      for (let k = n - 1; k >= 0; k--) bits.push((v >>> k) & 1);
    };
    const maxOff = Math.min(1 << W, 512), maxLen = 1 << L;
    for (let i = 0; i < src.length; ) {
      let best = 0, bestOff = 0;
      for (let off = 1; off <= Math.min(i, maxOff); off++) {
        let len = 0;
        while (len < maxLen && i + len < src.length && src[i + len] === src[i + len - off]) len++;
        if (len > best) {
          best = len;
          bestOff = off;
        }
      }
      if (best >= 2) {
        put(0, 1);
        put(bestOff - 1, W);
        put(best - 1, L);
        i += best;
      } else {
        put(1, 1);
        put(src[i], 8);
        i++;
      }
    }
    const out = new Uint8Array(Math.ceil(bits.length / 8));
    bits.forEach((b, i) => (out[i >>> 3] |= b << (7 - (i & 7))));
    return out;
  };
  const TABLE = '0123456789. \nGX';
  const mpEncode = (text: string) => {
    const out = [0xff, 0xff, 251, 0xff, 0xff, 247];
    const code = (ch: string | undefined) => (ch === undefined ? 0 : ch === 'E' ? 11 : ch === ' ' ? 15 : TABLE.indexOf(ch) >= 0 ? TABLE.indexOf(ch) : 15);
    for (const raw of text.split('\n')) {
      let line = raw;
      if (/^G/.test(line)) {
        const semi = line.indexOf(';');
        line = semi >= 0 ? line.slice(0, semi).replace(/ /g, '') + line.slice(semi) : line.replace(/ /g, '');
      }
      const ch = line + '\n';
      for (let i = 0; i < ch.length; ) {
        const a = ch[i];
        if (a === '\n') {
          out.push(code(a));
          i++;
          continue;
        }
        const b = ch[i + 1];
        const ca = code(a), cb = code(b);
        out.push(ca | (cb << 4));
        if (ca === 15) out.push(a.charCodeAt(0));
        if (cb === 15) out.push(b!.charCodeAt(0));
        i += 2;
      }
    }
    return new Uint8Array(out);
  };
  const parts: number[] = [];
  const u16 = (v: number) => parts.push(v & 255, v >>> 8);
  const u32 = (v: number) => parts.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24);
  const block = (type: number, comp: number, raw: Uint8Array, data: Uint8Array, enc = 0) => {
    u16(type);
    u16(comp);
    u32(raw.length);
    if (comp) u32(data.length);
    u16(enc);
    parts.push(...data);
    u32(0); // CRC slot (not checked by the reader)
  };
  parts.push(0x47, 0x43, 0x44, 0x45);
  u32(1);
  u16(1);
  const meta1 = strToU8('Producer=PrusaSlicer 2.8.1\n');
  block(0, 0, meta1, meta1);
  const meta2 = strToU8('estimated printing time (normal mode)=1h 2m 3s\nfilament used [mm]=12.34\nfilament used [g]=0.04\n');
  block(4, 1, meta2, zlibSync(meta2));
  const half = prusa.indexOf(';LAYER_CHANGE', prusa.indexOf(';LAYER_CHANGE') + 5);
  const g1 = mpEncode(prusa.slice(0, half).replace(/\n$/, ''));
  block(1, 3, g1, hsEncode(g1, 12, 4), 2);
  const g2 = strToU8(prusa.slice(half));
  block(1, 2, g2, hsEncode(g2, 11, 4), 0);
  const file = new Uint8Array(parts);
  // MeatPack round trip on its own (no-space G lines come back without spaces, comments intact).
  const back = new TextDecoder().decode(meatpackDecode(mpEncode('G1 X10.5 Y-2 E.25 F1800\n;TYPE:External perimeter\nM83')));
  check('MeatPack decoder (packed pairs, literal bytes, no-spaces E)', back === 'G1X10.5Y-2E.25F1800\n;TYPE:External perimeter\nM83\n', JSON.stringify(back));
  const hsRaw = strToU8('G1 X1 Y1 E.1\nG1 X1 Y1 E.1\nG1 X1 Y1 E.1\nabcabcabcabcabc');
  check('Heatshrink decoder (literals and back-references, 11/4 and 12/4)', new TextDecoder().decode(heatshrinkDecode(hsEncode(hsRaw, 11, 4), 11, 4, hsRaw.length)) === new TextDecoder().decode(hsRaw) && heatshrinkDecode(hsEncode(hsRaw, 12, 4), 12, 4, hsRaw.length).length === hsRaw.length);
  const r = await parseGcodeFile(new Blob([file]));
  const ref = parseText(prusa);
  check('.bgcode: read like the text file', r.format === 'bgcode' && r.stats.layers === ref.stats.layers && r.stats.segments === ref.stats.segments && near(r.stats.extrudeMm, ref.stats.extrudeMm, 1e-6) && near(r.stats.filamentMm, ref.stats.filamentMm, 1e-6), fmtS(r));
  check('.bgcode: metadata blocks (producer, time, filament)', /PrusaSlicer 2\.8\.1/.test(r.stats.slicer ?? '') && r.stats.timeComment === 3723 && r.stats.filamentMmComment === 12.34);
  let threw = '';
  try {
    readBgcode(new Uint8Array([0x47, 0x43, 0x44, 0x45, 1, 0, 0, 0, 1, 0, 1, 0, 9, 0, 4, 0, 0, 0]), () => {}, () => {});
  } catch (e) {
    threw = (e as Error).message;
  }
  check('.bgcode: unknown compression refused with a clear code', threw === 'bgcode_unsupported', threw);
}

console.log(failed ? '\nSome checks failed.' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
