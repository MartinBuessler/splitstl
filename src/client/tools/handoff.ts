// Carries a photo from one tool page to the next (photo relief → image to 3D figure) inside the visitor's browser.
// The photo is kept in session storage under `splitstl.photo` (listed in the privacy policy) and erased as soon as the
// next page reads it. Nothing is uploaded by this: the figure page only sends it once the visitor starts a generation.
const KEY = 'splitstl.photo';
/** Session storage holds about 5 MB per site: keep the copy well under that. */
const MAX_SIDE = 1536;
const MAX_CHARS = 3_000_000;

function readAsDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

function encode(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, type, q));
}

/** Keeps a copy of the photo (at most 1536 px) for the next page; false when the browser refuses it. */
export async function stashPhoto(file: File, name: string): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * s));
    c.height = Math.max(1, Math.round(bmp.height * s));
    const g = c.getContext('2d')!;
    // PNG keeps a transparent background (cut-outs give cleaner figures); a heavy PNG becomes a JPEG on white.
    let blob = file.type === 'image/png' ? (g.drawImage(bmp, 0, 0, c.width, c.height), await encode(c, 'image/png')) : null;
    if (!blob || blob.size > 2_000_000) {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      blob = await encode(c, 'image/jpeg', 0.92);
    }
    bmp.close();
    if (!blob) return false;
    const data = await readAsDataUrl(blob);
    if (data.length > MAX_CHARS) return false;
    sessionStorage.setItem(KEY, JSON.stringify({ name, data }));
    return true;
  } catch {
    return false;
  }
}

/** The photo the previous page left, erased from storage at once; null when there is none. */
export function takePhoto(): File | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const { name, data } = JSON.parse(raw) as { name: string; data: string };
    const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(data);
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext = m[1] === 'image/png' ? 'png' : 'jpg';
    return new File([bytes], `${String(name || 'photo').slice(0, 80)}.${ext}`, { type: m[1] });
  } catch {
    return null;
  }
}
