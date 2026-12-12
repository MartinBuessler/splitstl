// Photo scan (photogrammetry): 20–100 photos of a real object → a watertight STL at real size, computed on our GPU by
// gpu/scan.py (AliceVision) through the shared GPU queue. The browser reads each photo's EXIF camera fields, resizes
// it (about 2 MP, which also strips the EXIF, hence camera.json), packs everything in one stored ZIP and uploads it.
// Paid mode: the first scan of an account is free, then {scanCredits} credits.
import { zipSync } from 'fflate';
import { $, download, fmt, initToolPage, notice, num, onHealth, currentPricing, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { followJob, jobLine } from './jobs';
import { readCamera, type CameraInfo } from './exif';
import { api, ApiError, type Health, type Me, type ToolJobView } from '../api';
import { buyCredits, isSignedIn, loadMe, onAuthChange, openProDialog, requireSignIn } from '../account';
import { getLang, locale } from '../i18n';
import { formatPrice } from '../../shared/pricing';
import { parseSTL } from '../../shared/stl';
import { gunzip } from '../loaders';
import { cdnFetch } from '../cdn';

const MIN_PHOTOS = 20;
const MAX_PHOTOS = 100;
/** Shorter side under which gpu/scan.py drops a photo. */
const MIN_SIDE = 640;
const EXAMPLE = '/showcase/scan-buddha-preview.stl.gz';
/** Camera direction that shows the example's face, three-quarter. */
const EXAMPLE_VIEW: [number, number, number] = [-0.35, 0.95, 0.3];

const viewer = new MiniViewer($('stage'));
let photos: File[] = [];
let dropped = { total: 0, skipped: 0 };
let quality: 'standard' | 'fast' = 'standard';
let health: Health | null = null;
let me: Me | null = null;
let busy = false;
let current: ToolJobView | null = null;

const selling = () => health?.paymentMode === 'stripe';
const cost = () => currentPricing().scanCredits;
const firstFree = () => !!me?.freeScanAvailable;
const coveredByCredits = () => (me?.credits?.total ?? 0) >= cost();
/** Signed in and allowed to start a scan now (free mode, first scan, or enough credits). */
const canPay = () => !selling() || firstFree() || coveredByCredits();
const money = (c: number) => formatPrice(c, locale(), currentPricing().currency);
const tr = (key: string, fallback: string, vars?: Record<string, string | number>) => {
  const s = t(key, vars);
  return s === key ? t(fallback, vars) : s;
};

// ---------------------------------------------------------------- photos
const isPhoto = (f: File) => /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name);

/** Every file of a dropped folder (and its sub-folders). */
async function filesOf(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) return new Promise((res) => (entry as FileSystemFileEntry).file((f) => res([f]), () => res([])));
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const all: File[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res) => reader.readEntries(res, () => res([])));
    if (!batch.length) break;
    for (const e of batch) all.push(...(await filesOf(e)));
  }
  return all;
}

/** n files → at most MAX_PHOTOS of them, evenly spaced in shooting order (sorted by name). */
function evenly<T>(list: T[], max: number): T[] {
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.round((i * (list.length - 1)) / (max - 1))]);
}

function setPhotos(files: File[]) {
  notice($('msg'), null);
  const images = files.filter(isPhoto).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  dropped = { total: images.length, skipped: files.length - images.length };
  photos = evenly(images, MAX_PHOTOS);
  showPhotos();
  render();
}

function showPhotos() {
  const n = photos.length;
  $('file-name').textContent = n ? t('sc.count', { n }) : '';
  const warn: string[] = [];
  if (dropped.skipped) warn.push(t('sc.skipped', { n: dropped.skipped }));
  if (n && n < MIN_PHOTOS) warn.push(t('sc.tooFew', { n, min: MIN_PHOTOS }));
  if (dropped.total > MAX_PHOTOS) warn.push(t('sc.tooMany', { n: dropped.total, max: MAX_PHOTOS }));
  else if (n >= MIN_PHOTOS && n < 35) warn.push(t('sc.few'));
  $('photo-warn').innerHTML = warn.map((w) => `<li>${w}</li>`).join('');
  $('photo-warn').hidden = !warn.length;
  const strip = $('thumbs');
  for (const img of strip.querySelectorAll('img')) URL.revokeObjectURL(img.src);
  // two rows of six: 12 photos, or 11 and a "+n" tile
  const shown = evenly(photos, n > 12 ? 11 : 12);
  strip.innerHTML = shown.map(() => '<img alt="" loading="lazy" />').join('') + (n > shown.length ? `<span class="more">+${n - shown.length}</span>` : '');
  strip.querySelectorAll('img').forEach((img, i) => (img.src = URL.createObjectURL(shown[i])));
  strip.hidden = !n;
  $('clear').hidden = !n;
}

/** One photo → JPEG of `longEdge` px at most, upright (the browser applies the EXIF orientation). Null if too small. */
async function resize(f: File, longEdge: number): Promise<Blob | null> {
  const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  try {
    if (Math.min(bmp.width, bmp.height) < MIN_SIDE) return null;
    const k = Math.min(1, longEdge / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.9));
  } finally {
    bmp.close();
  }
}

/** The upload: photo-001.jpg… and camera.json with the EXIF of the originals under the new names. */
async function pack(onStep: (i: number) => void): Promise<{ zip: Blob; count: number; small: number }> {
  const longEdge = quality === 'fast' ? 1600 : photos.length > 70 ? 1800 : 2048;
  const files: Record<string, [Uint8Array, { level: 0 }]> = {};
  const cameras: Record<string, CameraInfo> = {};
  let count = 0, small = 0;
  for (let i = 0; i < photos.length; i++) {
    onStep(i);
    const cam = await readCamera(photos[i]);
    let blob: Blob | null = null;
    try {
      blob = await resize(photos[i], longEdge);
    } catch {
      blob = null;
    }
    if (!blob) {
      small++;
      continue;
    }
    const name = `photo-${String(++count).padStart(3, '0')}.jpg`;
    files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    if (cam) cameras[name] = cam;
  }
  if (Object.keys(cameras).length) files['camera.json'] = [new TextEncoder().encode(JSON.stringify(cameras)), { level: 0 }];
  return { zip: new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }), count, small };
}

// ---------------------------------------------------------------- price, button
function render() {
  const p = currentPricing();
  const signedOut = !!health?.authEnabled && !isSignedIn();
  $('price-line').textContent = !selling()
    ? t('sc.priceFree')
    : signedOut
      ? t('sc.priceSignIn', { cost: cost() })
      : firstFree()
        ? t('sc.priceFirst', { cost: cost() })
        : coveredByCredits()
          ? t('ti.priceCredits', { cost: cost(), left: me?.credits.total ?? 0 })
          : t('sc.priceNeed', { cost: cost(), left: me?.credits.total ?? 0 });
  const needCredits = selling() && !signedOut && !!me && !canPay();
  $('credits-box').hidden = !needCredits;
  $('waiver-row').hidden = !needCredits;
  document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) => {
    const pack = p.packs.find((x) => x.credits === Number(b.dataset.credits));
    b.hidden = !pack;
    if (pack) b.textContent = t('plan.pack', { n: pack.credits, price: money(pack.cents) });
  });
  $('go-pro').hidden = !!me?.pro;
  const available = health ? health.scan?.available !== false : true;
  $('offline').hidden = available || !health;
  const btn = $('generate') as HTMLButtonElement;
  btn.disabled = busy;
  btn.textContent = signedOut
    ? t('sc.signIn')
    : !selling() || firstFree()
      ? t(selling() ? 'sc.runFree' : 'sc.run')
      : coveredByCredits()
        ? t('sc.runCredits', { n: cost() })
        : t('sc.needCredits');
}

async function refreshMe() {
  me = isSignedIn() ? await loadMe(true) : null;
  render();
  if (me || !health?.authEnabled) loadHistory();
}

// ---------------------------------------------------------------- run
function progress(f: number, text: string) {
  $('progress').hidden = false;
  ($('bar') as HTMLElement).style.width = `${Math.round(Math.max(0.02, Math.min(1, f)) * 100)}%`;
  $('progress-text').textContent = text;
}

function errorText(code: string) {
  return tr('sc.err.' + code, 'err.' + code);
}

async function generate() {
  notice($('msg'), null);
  if (busy) return;
  if (!photos.length) {
    notice($('msg'), t('sc.tooFew', { n: 0, min: MIN_PHOTOS }));
    return ($('file') as HTMLInputElement).click();
  }
  if (photos.length < MIN_PHOTOS) return notice($('msg'), t('sc.tooFew', { n: photos.length, min: MIN_PHOTOS }));
  if (health && health.scan?.available === false) return notice($('msg'), t('sc.offline'));
  // Never fail silently: no server, no sign-in or no credits each get a message.
  if (!health) return notice($('msg'), t('err.network'));
  if (health.authEnabled && !isSignedIn() && !(await requireSignIn())) return notice($('msg'), t('sc.signIn'));
  await refreshMe().catch(() => {});
  if (health.authEnabled && !me) return notice($('msg'), t('err.network'));
  if (!canPay()) {
    render();
    return notice($('msg'), t('sc.priceNeed', { cost: cost(), left: me?.credits.total ?? 0 }));
  }
  busy = true;
  render();
  $('result').hidden = true;
  try {
    const { zip, count, small } = await pack((i) => progress((0.5 * i) / photos.length, t('sc.preparing', { i: i + 1, n: photos.length })));
    if (count < MIN_PHOTOS) throw new ApiError(small ? 'photos_too_small' : 'too_few_images');
    if (health && zip.size > health.maxUploadMB * 1048576) throw new ApiError('file_too_large');
    const params = { quality, sizeMm: Math.max(0, num('size', 0)), axis: ($('axis') as HTMLSelectElement).value, keepGround: ($('keep-ground') as HTMLInputElement).checked, lang: getLang() };
    trackUse('scan');
    progress(0.5, t('sc.uploading', { pct: 0, mb: fmt(zip.size / 1e6, 0) }));
    const created = await api.toolJobUpload('scan', zip, params, (f) => progress(0.5 + 0.5 * f, t('sc.uploading', { pct: Math.round(f * 100), mb: fmt(zip.size / 1e6, 0) })));
    photos = [];
    dropped = { total: 0, skipped: 0 };
    showPhotos();
    if (selling()) refreshMe();
    await follow(created);
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network';
    $('progress').hidden = true;
    notice($('msg'), errorText(code));
    if (code === 'credits_required') refreshMe();
  } finally {
    busy = false;
    render();
  }
}

/** Follows a scan in the queue to its end, then shows it. */
async function follow(v: ToolJobView) {
  current = v;
  const line = (x: ToolJobView) => {
    current = x;
    progress(x.status === 'queued' ? 0.02 : x.fraction, jobLine(x));
  };
  line(v);
  const end = v.status === 'done' || v.status === 'error' ? v : await followJob(v.id, line);
  $('progress').hidden = true;
  if (end.status !== 'done') {
    notice($('msg'), errorText(end.error ?? 'tool_failed'));
    if (selling()) refreshMe();
    loadHistory();
    return;
  }
  await showResult(end);
  loadHistory();
}

async function showResult(v: ToolJobView) {
  const r = (v.result ?? {}) as { size_mm?: number[] | null; size?: number[]; units?: string; volume_cm3?: number | null; images_used?: number; images_total?: number; watertight?: boolean; seconds?: number; faces?: number };
  const real = r.units === 'mm' && r.size_mm;
  const rows: [string, string][] = [
    [t('ti.rSize'), real ? r.size_mm!.map((x) => fmt(x, 0)).join(' × ') + ' mm' : t('sc.arbitrary')],
    [t('ti.rVolume'), r.volume_cm3 != null ? fmt(r.volume_cm3, 1) + ' cm³' : '–'],
    [t('sc.rPhotos'), `${r.images_used ?? '–'} / ${r.images_total ?? '–'}`],
    [t('ti.rWatertight'), r.watertight ? '✓' : '✗'],
    [t('ti.rTime'), `${fmt((r.seconds ?? 0) / 60, 1)} min`],
  ];
  $('results').innerHTML = rows.map(([k, x]) => `<dt>${k}</dt><dd>${x}</dd>`).join('');
  $('scan-note').hidden = !!real;
  ($('split-it') as HTMLAnchorElement).href = `/app.html?tooljob=${encodeURIComponent(v.id)}&file=scan.stl&name=scan_${v.id.slice(0, 6)}`;
  $('result').hidden = false;
  try {
    const buf = await api.toolJobFile(v.id, v.files.includes('preview.stl') ? 'preview.stl' : 'scan.stl');
    viewer.show([{ soup: parseSTL(buf), color: '#b9ab8f' }], true);
    document.querySelector<HTMLElement>('.i3d-example')?.setAttribute('hidden', '');
    $('badge').hidden = false;
    $('badge').textContent = real ? `${r.size_mm!.map((x) => fmt(x, 0)).join(' × ')} mm` : t('sc.yourScan');
  } catch {
    /* the preview is optional, the STL can still be downloaded */
  }
}

async function loadHistory() {
  if (health?.authEnabled && !isSignedIn()) return;
  try {
    const { jobs } = await api.myToolJobs('scan');
    $('history').hidden = !jobs.length;
    const list = $('history-list');
    list.innerHTML = '';
    for (const j of jobs.slice(0, 10)) {
      const row = document.createElement('div');
      row.className = 'exp-item';
      const status = j.status === 'done' ? t('ti.hDone') : j.status === 'error' ? t('ti.hError') : t('ti.hRunning');
      row.innerHTML = '<div class="exp-main"><strong></strong><span class="hint"></span></div><div class="exp-actions"></div>';
      row.querySelector('strong')!.textContent = t('sc.historyItem', { n: j.result?.images_total != null ? Number(j.result.images_total) : '…' });
      row.querySelector('.hint')!.textContent = `${new Date(j.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })} · ${status}`;
      if (j.status !== 'error') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm' + (j.status === 'done' ? ' btn-primary' : '');
        b.textContent = t(j.status === 'done' ? 'ti.open' : 'ti.follow');
        b.onclick = () => {
          if (busy && j.id !== current?.id) return;
          notice($('msg'), null);
          void follow(j);
        };
        row.querySelector('.exp-actions')!.appendChild(b);
      }
      list.appendChild(row);
    }
    // Back on the page while a scan runs: follow it again.
    const running = jobs.find((j) => j.status === 'queued' || j.status === 'running');
    if (running && !busy && !current) void follow(running);
  } catch {
    /* not critical */
  }
}

// ---------------------------------------------------------------- example
async function exampleStl() {
  const r = await cdnFetch(EXAMPLE);
  return gunzip(await r.arrayBuffer());
}
async function showExample() {
  try {
    viewer.show([{ soup: parseSTL(await exampleStl()), color: '#b9ab8f' }], true, EXAMPLE_VIEW);
    $('badge').hidden = false;
    $('badge').textContent = t('sc.exampleBadge');
  } catch {
    /* decoration */
  }
}

// ---------------------------------------------------------------- inputs
const input = $('file') as HTMLInputElement;
const folder = $('folder') as HTMLInputElement;
input.addEventListener('change', () => input.files?.length && setPhotos([...input.files]));
folder.addEventListener('change', () => folder.files?.length && setPhotos([...folder.files]));
$('pick-folder').addEventListener('click', (e) => {
  e.stopPropagation();
  folder.click();
});
$('drop').addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('button, a, input')) input.click();
});
$('drop').addEventListener('dragover', (e) => {
  e.preventDefault();
  $('drop').classList.add('drag');
});
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('drag'));
$('drop').addEventListener('drop', async (e) => {
  e.preventDefault();
  $('drop').classList.remove('drag');
  const items = [...(e.dataTransfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  const files = items.length ? (await Promise.all(items.map(filesOf))).flat() : [...(e.dataTransfer?.files ?? [])];
  setPhotos(files);
});
$('clear').addEventListener('click', () => setPhotos([]));
document.querySelectorAll<HTMLButtonElement>('#quality button').forEach((b) =>
  b.addEventListener('click', () => {
    quality = b.dataset.value as typeof quality;
    document.querySelectorAll('#quality button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) =>
  b.addEventListener('click', async () => {
    const err = await buyCredits(Number(b.dataset.credits), ($('waiver') as HTMLInputElement).checked);
    if (err) notice($('msg'), err);
  }),
);
$('go-pro').addEventListener('click', () => openProDialog(t('pro.why.scan')));
$('generate').addEventListener('click', () => void generate());
$('dl-stl').addEventListener('click', async () => {
  if (!current) return;
  try {
    download(await api.toolJobFile(current.id, 'scan.stl'), `SplitSTL_scan_${current.id.slice(0, 6)}.stl`, 'model/stl');
  } catch (e) {
    notice($('msg'), errorText(e instanceof ApiError ? e.code : 'network'));
  }
});
$('dl-sample').addEventListener('click', async () => download(await exampleStl(), 'Buddha_photo_scan_SplitSTL.stl', 'model/stl'));

onAuthChange(() => refreshMe());
initToolPage('scan', () => {
  render();
  showPhotos();
});
onHealth((h) => {
  health = h;
  refreshMe();
});
showExample();
render();
