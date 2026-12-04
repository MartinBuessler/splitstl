// The few EXIF fields photogrammetry needs (camera make and model, focal length): read in the browser before a photo
// is resized, because the canvas re-encoding drops every tag. JPEG APP1 "Exif" → TIFF header (II or MM) → IFD0
// (Make 0x010F, Model 0x0110, pointer 0x8769) → Exif sub-IFD (FocalLength 0x920A, FocalLengthIn35mmFilm 0xA405).

export interface CameraInfo {
  make?: string;
  model?: string;
  /** Real focal length in mm (e.g. 4.25 for a phone). */
  focal_mm?: number;
  /** 35 mm equivalent focal length. */
  focal35?: number;
}

/** EXIF camera fields of a JPEG, or null (no EXIF, other format, damaged). Reads only the first 256 KB. */
export async function readCamera(file: Blob): Promise<CameraInfo | null> {
  try {
    return parseCamera(new DataView(await file.slice(0, 256 * 1024).arrayBuffer()));
  } catch {
    return null;
  }
}

export function parseCamera(v: DataView): CameraInfo | null {
  try {
    return scan(v);
  } catch {
    return null; // damaged or truncated EXIF
  }
}

function scan(v: DataView): CameraInfo | null {
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let o = 2;
  while (o + 4 <= v.byteLength) {
    if (v.getUint8(o) !== 0xff) return null;
    const marker = v.getUint8(o + 1);
    if (marker === 0xda || marker === 0xd9) return null; // image data: no EXIF before it
    const len = v.getUint16(o + 2);
    // APP1 starting with "Exif\0\0"
    if (marker === 0xe1 && o + 10 <= v.byteLength && v.getUint32(o + 4) === 0x45786966 && v.getUint16(o + 8) === 0) return tiff(v, o + 10, Math.min(v.byteLength, o + 2 + len));
    o += 2 + len;
  }
  return null;
}

function tiff(v: DataView, start: number, end: number): CameraInfo | null {
  const order = v.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  const u16 = (p: number) => v.getUint16(p, le);
  const u32 = (p: number) => v.getUint32(p, le);
  if (u16(start + 2) !== 42) return null;
  const out: CameraInfo = {};
  /** Walks one IFD; `tags` maps the wanted tag numbers to a setter. */
  const ifd = (offset: number, tags: Record<number, (type: number, count: number, valueAt: number) => void>) => {
    const at = start + offset;
    if (at + 2 > end) return;
    const n = u16(at);
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > end) return;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 } as Record<number, number>)[type] ?? 1;
      // Values of 4 bytes or less sit in the entry itself, longer ones at an offset from the TIFF header.
      const valueAt = size * count <= 4 ? e + 8 : start + u32(e + 8);
      if (tags[tag] && valueAt + Math.min(size * count, 256) <= end) tags[tag](type, count, valueAt);
    }
  };
  const ascii = (count: number, p: number) => {
    let s = '';
    for (let i = 0; i < Math.min(count, 64); i++) {
      const c = v.getUint8(p + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const number = (type: number, p: number) =>
    type === 5 ? u32(p) / (u32(p + 4) || 1) : type === 10 ? v.getInt32(p, le) / (v.getInt32(p + 4, le) || 1) : type === 3 ? u16(p) : type === 4 ? u32(p) : NaN;
  let sub = 0;
  ifd(u32(start + 4), {
    0x010f: (t, c, p) => t === 2 && (out.make = ascii(c, p)),
    0x0110: (t, c, p) => t === 2 && (out.model = ascii(c, p)),
    0x8769: (_t, _c, p) => (sub = u32(p)),
  });
  if (sub)
    ifd(sub, {
      0x920a: (t, _c, p) => {
        const f = number(t, p);
        if (f > 0 && f < 1000) out.focal_mm = Math.round(f * 1000) / 1000;
      },
      0xa405: (t, _c, p) => {
        const f = number(t, p);
        if (f > 0 && f < 2000) out.focal35 = f;
      },
    });
  if (!out.make) delete out.make;
  if (!out.model) delete out.model;
  return Object.keys(out).length ? out : null;
}
