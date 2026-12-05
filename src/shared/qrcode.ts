/*
 * QR Code generator (TypeScript), ported for SplitSTL from Project Nayuki's QR Code generator library.
 * Changes from the original: typed arrays for the module grid, UTF-8 through TextEncoder, and a `matrix()` export.
 *
 * QR Code generator library (TypeScript)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */

type Bit = number;

/** Error correction level: ordinal (L < M < Q < H) and the 2 format bits. */
export class Ecc {
  static readonly LOW = new Ecc(0, 1, 'L');
  static readonly MEDIUM = new Ecc(1, 0, 'M');
  static readonly QUARTILE = new Ecc(2, 3, 'Q');
  static readonly HIGH = new Ecc(3, 2, 'H');
  private constructor(
    readonly ordinal: number,
    readonly formatBits: number,
    readonly name: 'L' | 'M' | 'Q' | 'H',
  ) {}
  static of(name: string): Ecc {
    return ({ L: Ecc.LOW, M: Ecc.MEDIUM, Q: Ecc.QUARTILE, H: Ecc.HIGH } as Record<string, Ecc>)[name] ?? Ecc.MEDIUM;
  }
}

/** Segment mode: the 4 mode bits and the character count field widths for versions 1–9, 10–26, 27–40. */
export class Mode {
  static readonly NUMERIC = new Mode(0x1, [10, 12, 14]);
  static readonly ALPHANUMERIC = new Mode(0x2, [9, 11, 13]);
  static readonly BYTE = new Mode(0x4, [8, 16, 16]);
  static readonly KANJI = new Mode(0x8, [8, 10, 12]);
  static readonly ECI = new Mode(0x7, [0, 0, 0]);
  private constructor(
    readonly modeBits: number,
    private readonly numBitsCharCount: [number, number, number],
  ) {}
  numCharCountBits(ver: number): number {
    return this.numBitsCharCount[Math.floor((ver + 7) / 17)];
  }
}

function appendBits(val: number, len: number, bb: Bit[]): void {
  if (len < 0 || len > 31 || val >>> len != 0) throw new RangeError('Value out of range');
  for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
}

const getBit = (x: number, i: number) => ((x >>> i) & 1) != 0;

function assert(cond: boolean): void {
  if (!cond) throw new Error('Assertion error');
}

const NUMERIC_REGEX = /^[0-9]*$/;
const ALPHANUMERIC_REGEX = /^[A-Z0-9 $%*+./:-]*$/;
export const ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** A segment of character/binary/control data in a QR Code symbol. */
export class QrSegment {
  constructor(
    readonly mode: Mode,
    readonly numChars: number,
    private readonly bitData: Bit[],
  ) {
    if (numChars < 0) throw new RangeError('Invalid argument');
  }

  static makeBytes(data: ArrayLike<number>): QrSegment {
    const bb: Bit[] = [];
    for (let i = 0; i < data.length; i++) appendBits(data[i], 8, bb);
    return new QrSegment(Mode.BYTE, data.length, bb);
  }

  static makeNumeric(digits: string): QrSegment {
    if (!QrSegment.isNumeric(digits)) throw new RangeError('String contains non-numeric characters');
    const bb: Bit[] = [];
    for (let i = 0; i < digits.length; ) {
      // Up to 3 digits per group
      const n = Math.min(digits.length - i, 3);
      appendBits(parseInt(digits.substring(i, i + n), 10), n * 3 + 1, bb);
      i += n;
    }
    return new QrSegment(Mode.NUMERIC, digits.length, bb);
  }

  static makeAlphanumeric(text: string): QrSegment {
    if (!QrSegment.isAlphanumeric(text)) throw new RangeError('String contains unencodable characters in alphanumeric mode');
    const bb: Bit[] = [];
    let i: number;
    for (i = 0; i + 2 <= text.length; i += 2) {
      // Pairs of characters
      let temp = ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
      temp += ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
      appendBits(temp, 11, bb);
    }
    if (i < text.length) appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
    return new QrSegment(Mode.ALPHANUMERIC, text.length, bb);
  }

  /** The most efficient single segment for the text: numeric, alphanumeric or UTF-8 bytes. */
  static makeSegments(text: string): QrSegment[] {
    if (text == '') return [];
    if (QrSegment.isNumeric(text)) return [QrSegment.makeNumeric(text)];
    if (QrSegment.isAlphanumeric(text)) return [QrSegment.makeAlphanumeric(text)];
    return [QrSegment.makeBytes(new TextEncoder().encode(text))];
  }

  static isNumeric(text: string): boolean {
    return NUMERIC_REGEX.test(text);
  }

  static isAlphanumeric(text: string): boolean {
    return ALPHANUMERIC_REGEX.test(text);
  }

  getData(): Bit[] {
    return this.bitData.slice();
  }

  /** Bits needed to encode the segments at this version, or Infinity if a character count does not fit. */
  static getTotalBits(segs: readonly QrSegment[], version: number): number {
    let result = 0;
    for (const seg of segs) {
      const ccbits = seg.mode.numCharCountBits(version);
      if (seg.numChars >= 1 << ccbits) return Infinity;
      result += 4 + ccbits + seg.bitData.length;
    }
    return result;
  }
}

// Tables of the QR Code standard (index 0 is padding). Rows: L, M, Q, H.
const ECC_CODEWORDS_PER_BLOCK: number[][] = [
  // Version: 1   2   3   4   5   6   7   8   9  10  11  12  13  14  15  16  17  18  19  20  21  22  23  24  25  26  27  28  29  30  31  32  33  34  35  36  37  38  39  40
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_ERROR_CORRECTION_BLOCKS: number[][] = [
  // Version: 1  2  3  4  5  6  7  8  9 10  11  12  13  14  15  16  17  18  19  20  21  22  23  24  25  26  27  28  29  30  31  32  33  34  35  36  37  38  39  40
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

/** A QR Code symbol: a square grid of dark and light modules (version 1–40, mask 0–7). */
export class QrCode {
  static readonly MIN_VERSION = 1;
  static readonly MAX_VERSION = 40;

  /** Text → QR Code at the lowest version that fits; the error correction is raised when it costs no extra size. */
  static encodeText(text: string, ecl: Ecc): QrCode {
    return QrCode.encodeSegments(QrSegment.makeSegments(text), ecl);
  }

  static encodeBinary(data: ArrayLike<number>, ecl: Ecc): QrCode {
    return QrCode.encodeSegments([QrSegment.makeBytes(data)], ecl);
  }

  static encodeSegments(segs: readonly QrSegment[], ecl: Ecc, minVersion = 1, maxVersion = 40, mask = -1, boostEcl = true): QrCode {
    if (!(QrCode.MIN_VERSION <= minVersion && minVersion <= maxVersion && maxVersion <= QrCode.MAX_VERSION) || mask < -1 || mask > 7)
      throw new RangeError('Invalid value');
    // The smallest version that holds the data
    let version: number;
    let dataUsedBits: number;
    for (version = minVersion; ; version++) {
      const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8;
      const usedBits = QrSegment.getTotalBits(segs, version);
      if (usedBits <= dataCapacityBits) {
        dataUsedBits = usedBits;
        break;
      }
      if (version >= maxVersion) throw new RangeError('Data too long');
    }
    // Raise the error correction level while the data still fits this version
    for (const newEcl of [Ecc.MEDIUM, Ecc.QUARTILE, Ecc.HIGH]) {
      if (boostEcl && dataUsedBits <= QrCode.getNumDataCodewords(version, newEcl) * 8) ecl = newEcl;
    }
    // Data bit string
    const bb: Bit[] = [];
    for (const seg of segs) {
      appendBits(seg.mode.modeBits, 4, bb);
      appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);
      for (const b of seg.getData()) bb.push(b);
    }
    assert(bb.length == dataUsedBits);
    // Terminator, byte padding, then the alternating pad bytes
    const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8;
    assert(bb.length <= dataCapacityBits);
    appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
    appendBits(0, (8 - (bb.length % 8)) % 8, bb);
    assert(bb.length % 8 == 0);
    for (let padByte = 0xec; bb.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) appendBits(padByte, 8, bb);
    const dataCodewords: number[] = new Array(bb.length / 8).fill(0);
    bb.forEach((b, i) => (dataCodewords[i >>> 3] |= b << (7 - (i & 7))));
    return new QrCode(version, ecl, dataCodewords, mask);
  }

  readonly size: number;
  readonly mask: number;
  /** Data codewords followed by the interleaved final sequence (kept for tests and the info line). */
  readonly dataCodewords: number[];
  readonly allCodewords: number[];
  private readonly modules: Uint8Array;
  private isFunction: Uint8Array;

  constructor(
    readonly version: number,
    readonly errorCorrectionLevel: Ecc,
    dataCodewords: readonly number[],
    msk: number,
  ) {
    if (version < QrCode.MIN_VERSION || version > QrCode.MAX_VERSION) throw new RangeError('Version value out of range');
    if (msk < -1 || msk > 7) throw new RangeError('Mask value out of range');
    this.size = version * 4 + 17;
    this.modules = new Uint8Array(this.size * this.size);
    this.isFunction = new Uint8Array(this.size * this.size);
    this.dataCodewords = dataCodewords.slice();
    this.drawFunctionPatterns();
    this.allCodewords = this.addEccAndInterleave(dataCodewords);
    this.drawCodewords(this.allCodewords);
    // Pick the mask with the lowest penalty
    if (msk == -1) {
      let minPenalty = 1000000000;
      for (let i = 0; i < 8; i++) {
        this.applyMask(i);
        this.drawFormatBits(i);
        const penalty = this.getPenaltyScore();
        if (penalty < minPenalty) {
          msk = i;
          minPenalty = penalty;
        }
        this.applyMask(i); // undo (XOR)
      }
    }
    assert(0 <= msk && msk <= 7);
    this.mask = msk;
    this.applyMask(msk);
    this.drawFormatBits(msk);
    this.isFunction = new Uint8Array(0);
  }

  /** True for a dark module; false outside the symbol. */
  getModule(x: number, y: number): boolean {
    return 0 <= x && x < this.size && 0 <= y && y < this.size && this.modules[y * this.size + x] == 1;
  }

  /** Copy of the modules, row by row (1 = dark), y = 0 at the top. */
  matrix(): Uint8Array {
    return this.modules.slice();
  }

  private at(x: number, y: number): boolean {
    return this.modules[y * this.size + x] == 1;
  }

  private drawFunctionPatterns(): void {
    // Timing patterns
    for (let i = 0; i < this.size; i++) {
      this.setFunctionModule(6, i, i % 2 == 0);
      this.setFunctionModule(i, 6, i % 2 == 0);
    }
    // Three finder patterns
    this.drawFinderPattern(3, 3);
    this.drawFinderPattern(this.size - 4, 3);
    this.drawFinderPattern(3, this.size - 4);
    // Alignment patterns
    const alignPatPos = this.getAlignmentPatternPositions();
    const numAlign = alignPatPos.length;
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        if (!((i == 0 && j == 0) || (i == 0 && j == numAlign - 1) || (i == numAlign - 1 && j == 0))) this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
      }
    }
    // Configuration data (the format bits are drawn again with the real mask)
    this.drawFormatBits(0);
    this.drawVersion();
  }

  private drawFormatBits(mask: number): void {
    const data = (this.errorCorrectionLevel.formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    assert(bits >>> 15 == 0);
    // First copy
    for (let i = 0; i <= 5; i++) this.setFunctionModule(8, i, getBit(bits, i));
    this.setFunctionModule(8, 7, getBit(bits, 6));
    this.setFunctionModule(8, 8, getBit(bits, 7));
    this.setFunctionModule(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) this.setFunctionModule(14 - i, 8, getBit(bits, i));
    // Second copy
    for (let i = 0; i < 8; i++) this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i));
    this.setFunctionModule(8, this.size - 8, true); // always dark
  }

  private drawVersion(): void {
    if (this.version < 7) return;
    let rem = this.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.version << 12) | rem;
    assert(bits >>> 18 == 0);
    for (let i = 0; i < 18; i++) {
      const color = getBit(bits, i);
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFunctionModule(a, b, color);
      this.setFunctionModule(b, a, color);
    }
  }

  private drawFinderPattern(x: number, y: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (0 <= xx && xx < this.size && 0 <= yy && yy < this.size) this.setFunctionModule(xx, yy, dist != 2 && dist != 4);
      }
    }
  }

  private drawAlignmentPattern(x: number, y: number): void {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
  }

  private setFunctionModule(x: number, y: number, isDark: boolean): void {
    this.modules[y * this.size + x] = isDark ? 1 : 0;
    this.isFunction[y * this.size + x] = 1;
  }

  private addEccAndInterleave(data: readonly number[]): number[] {
    const ver = this.version;
    const ecl = this.errorCorrectionLevel;
    if (data.length != QrCode.getNumDataCodewords(ver, ecl)) throw new RangeError('Invalid argument');
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
    const rawCodewords = Math.floor(QrCode.getNumRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);
    // Split into blocks, append the ECC of each block
    const blocks: number[][] = [];
    const rsDiv = QrCode.reedSolomonComputeDivisor(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      const ecc = QrCode.reedSolomonComputeRemainder(dat, rsDiv);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    // Interleave the blocks
    const result: number[] = [];
    for (let i = 0; i < blocks[0].length; i++) {
      blocks.forEach((block, j) => {
        // Skip the padding byte of short blocks
        if (i != shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
      });
    }
    assert(result.length == rawCodewords);
    return result;
  }

  private drawCodewords(data: readonly number[]): void {
    if (data.length != Math.floor(QrCode.getNumRawDataModules(this.version) / 8)) throw new RangeError('Invalid argument');
    let i = 0; // bit index into the data
    // Zigzag scan in column pairs from the right, skipping the vertical timing column
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right == 6) right = 5;
      for (let vert = 0; vert < this.size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) == 0;
          const y = upward ? this.size - 1 - vert : vert;
          if (!this.isFunction[y * this.size + x] && i < data.length * 8) {
            this.modules[y * this.size + x] = getBit(data[i >>> 3], 7 - (i & 7)) ? 1 : 0;
            i++;
          }
          // Remainder bits (0–7) stay light
        }
      }
    }
    assert(i == data.length * 8);
  }

  private applyMask(mask: number): void {
    if (mask < 0 || mask > 7) throw new RangeError('Mask value out of range');
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        let invert: boolean;
        switch (mask) {
          case 0: invert = (x + y) % 2 == 0; break;
          case 1: invert = y % 2 == 0; break;
          case 2: invert = x % 3 == 0; break;
          case 3: invert = (x + y) % 3 == 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) == 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 == 0; break;
          case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 == 0; break;
          default: throw new Error('Unreachable');
        }
        const k = y * this.size + x;
        if (!this.isFunction[k] && invert) this.modules[k] ^= 1;
      }
    }
  }

  private getPenaltyScore(): number {
    let result = 0;
    const size = this.size;
    // Runs of the same colour in rows, and finder-like patterns
    for (let y = 0; y < size; y++) {
      let runColor = false;
      let runX = 0;
      const runHistory = [0, 0, 0, 0, 0, 0, 0];
      for (let x = 0; x < size; x++) {
        if (this.at(x, y) == runColor) {
          runX++;
          if (runX == 5) result += PENALTY_N1;
          else if (runX > 5) result++;
        } else {
          this.finderPenaltyAddHistory(runX, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
          runColor = this.at(x, y);
          runX = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * PENALTY_N3;
    }
    // Same in columns
    for (let x = 0; x < size; x++) {
      let runColor = false;
      let runY = 0;
      const runHistory = [0, 0, 0, 0, 0, 0, 0];
      for (let y = 0; y < size; y++) {
        if (this.at(x, y) == runColor) {
          runY++;
          if (runY == 5) result += PENALTY_N1;
          else if (runY > 5) result++;
        } else {
          this.finderPenaltyAddHistory(runY, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
          runColor = this.at(x, y);
          runY = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * PENALTY_N3;
    }
    // 2×2 blocks of one colour
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const color = this.at(x, y);
        if (color == this.at(x + 1, y) && color == this.at(x, y + 1) && color == this.at(x + 1, y + 1)) result += PENALTY_N2;
      }
    }
    // Balance of dark and light modules
    let dark = 0;
    for (let i = 0; i < this.modules.length; i++) dark += this.modules[i];
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    assert(0 <= k && k <= 9);
    result += k * PENALTY_N4;
    return result;
  }

  /** Centre positions of the alignment patterns along each axis, ascending. */
  getAlignmentPatternPositions(): number[] {
    if (this.version == 1) return [];
    const numAlign = Math.floor(this.version / 7) + 2;
    const step = Math.floor((this.version * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
    const result = [6];
    for (let pos = this.size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  /** Data modules (data + ECC + remainder bits) of a version. */
  static getNumRawDataModules(ver: number): number {
    if (ver < QrCode.MIN_VERSION || ver > QrCode.MAX_VERSION) throw new RangeError('Version number out of range');
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    assert(208 <= result && result <= 29648);
    return result;
  }

  /** 8-bit data codewords of a version and error correction level. */
  static getNumDataCodewords(ver: number, ecl: Ecc): number {
    return Math.floor(QrCode.getNumRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
  }

  /** Number of blocks and ECC codewords per block (for tests and decoders). */
  static blockInfo(ver: number, ecl: Ecc): { blocks: number; eccPerBlock: number } {
    return { blocks: NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver], eccPerBlock: ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] };
  }

  static reedSolomonComputeDivisor(degree: number): number[] {
    if (degree < 1 || degree > 255) throw new RangeError('Degree out of range');
    // Coefficients from the highest to the lowest power, without the leading 1
    const result: number[] = [];
    for (let i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    // Product (x - r^0)(x - r^1)…(x - r^{degree-1}), r = 0x02 in GF(2^8/0x11D)
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = QrCode.reedSolomonMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = QrCode.reedSolomonMultiply(root, 0x02);
    }
    return result;
  }

  static reedSolomonComputeRemainder(data: readonly number[], divisor: readonly number[]): number[] {
    const result: number[] = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ (result.shift() as number);
      result.push(0);
      divisor.forEach((coef, i) => (result[i] ^= QrCode.reedSolomonMultiply(coef, factor)));
    }
    return result;
  }

  static reedSolomonMultiply(x: number, y: number): number {
    if (x >>> 8 != 0 || y >>> 8 != 0) throw new RangeError('Byte out of range');
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    assert(z >>> 8 == 0);
    return z;
  }

  private finderPenaltyCountPatterns(runHistory: readonly number[]): number {
    const n = runHistory[1];
    assert(n <= this.size * 3);
    const core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
    return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
  }

  private finderPenaltyTerminateAndCount(currentRunColor: boolean, currentRunLength: number, runHistory: number[]): number {
    if (currentRunColor) {
      this.finderPenaltyAddHistory(currentRunLength, runHistory);
      currentRunLength = 0;
    }
    currentRunLength += this.size; // light border after the last run
    this.finderPenaltyAddHistory(currentRunLength, runHistory);
    return this.finderPenaltyCountPatterns(runHistory);
  }

  private finderPenaltyAddHistory(currentRunLength: number, runHistory: number[]): void {
    if (runHistory[0] == 0) currentRunLength += this.size; // light border before the first run
    runHistory.pop();
    runHistory.unshift(currentRunLength);
  }
}
