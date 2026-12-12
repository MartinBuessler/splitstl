// AI 3D tools on our GPU, one script for three pages (data-i3d on the tool layout):
//   figure: a photo → watertight STL with TRELLIS.2 (optionally a multicolour 3MF for AMS),
//   gift:   a photo in high quality, then a base with a name, composed in the browser (gift-base.ts),
//   text:   a description → Stable Diffusion XL draws the figure → TRELLIS.2 sculpts it.
// Paid with credits (Pro includes some) or per generation; the GPU only runs once it is paid.
import { $, baseName, download, fmt, initToolPage, notice, num, onHealth, currentPricing, t, trackUse } from './common';
import { MiniViewer, type Body } from './mini-viewer';
import { composeGift, mergeGift, type BaseOptions, type GiftBodies } from './gift-base';
import { api, ApiError, type Health, type Image3dJob, type Me } from '../api';
import { buyCredits, isSignedIn, loadMe, onAuthChange, openProDialog, requireSignIn } from '../account';
import { getLang, locale } from '../i18n';
import { formatPrice } from '../../shared/pricing';
import { parseSTL } from '../../shared/stl';
import { writeModel } from '../../shared/writers';
import { gunzip } from '../loaders';
import { takePhoto } from './handoff';
import { cdnFetch } from '../cdn';

type Mode = 'figure' | 'gift' | 'text';
const MODE = ((document.querySelector<HTMLElement>('[data-i3d]')?.dataset.i3d ?? 'figure') as Mode);
const PAGE = { figure: 'image3d', gift: 'gift', text: 'text3d' }[MODE];
const viewer = new MiniViewer($('stage'));
let image: File | null = null;
let quality: 'standard' | 'quick' = 'standard';
let health: Health | null = null;
let me: Me | null = null;
let polling = 0;
const $opt = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** The example of each page: text to 3D shows its own bust (a French sentence → Z-Image → TRELLIS.2). */
const SAMPLE =
  MODE === 'text'
    ? { url: '/showcase/text-example-preview.stl.gz', name: 'Roman_bust_text_SplitSTL.stl', badge: 'tx.exampleBadge' }
    : { url: '/showcase/david-preview.stl.gz', name: 'David_SMK_reconstruction_SplitSTL.stl', badge: MODE === 'gift' ? 'tg.exampleBadge' : 'ti.exampleBadge' };

async function showExample() {
  try {
    const r = await cdnFetch(SAMPLE.url);
    const soup = parseSTL(await gunzip(await r.arrayBuffer()));
    if (MODE === 'gift') {
      exampleFigure = soup;
      await recompose(true);
    } else viewer.show([{ soup, color: '#b9ab8f' }], true);
    $('badge').hidden = false;
    $('badge').textContent = t(SAMPLE.badge);
  } catch {
    /* the example is decoration */
  }
}

const money = (c: number) => formatPrice(c, locale(), currentPricing().currency);
/** AMS colours asked for (0 = none). */
const colors = () => (($opt<HTMLInputElement>('colors-on')?.checked ?? false) ? Number(($opt<HTMLSelectElement>('colors-n')?.value ?? '4')) : 0);
const premium = () => MODE !== 'figure' || colors() > 0;
const cost = () => (premium() ? currentPricing().premiumCredits : currentPricing().figureCredits[quality]);
const unitPrice = () => (premium() ? currentPricing().premiumPrice : (currentPricing().figurePrice ?? currentPricing().exportSmall));
const selling = () => health?.paymentMode === 'stripe';
/** Enough credits for one generation. */
const coveredByCredits = () => (me?.credits?.total ?? 0) >= cost();
const prompt = () => ($opt<HTMLTextAreaElement>('prompt')?.value ?? '').replace(/\s+/g, ' ').trim();
const ready = () => (MODE === 'text' ? prompt().length >= 3 : !!image);

function render() {
  const p = currentPricing();
  $('price-line').textContent = !selling()
    ? t('ti.priceFree')
    : coveredByCredits()
      ? t('ti.priceCredits', { cost: cost(), left: me!.credits.total })
      : t('ti.priceOrCredits', { price: money(unitPrice()), cost: cost() });
  // Paying money (per figure or for credits) needs the withdrawal waiver.
  $('waiver-row').hidden = !selling() || coveredByCredits();
  $('credits-box').hidden = !selling() || !health?.authEnabled;
  document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) => {
    const pack = p.packs.find((x) => x.credits === Number(b.dataset.credits));
    b.hidden = !pack;
    if (pack) b.textContent = t('plan.pack', { n: pack.credits, price: money(pack.cents) });
  });
  $('go-pro').hidden = !!me?.pro;
  $('go-pro').textContent = t('ti.goPro');
  // paused: ComfyUI is down, but a paid generation waits for it in the queue (and the customer gets an e-mail).
  const state = health?.image3d?.state ?? (health?.image3d?.available ? 'up' : 'off');
  const available = state === 'up' || state === 'paused';
  const off = $('offline');
  off.hidden = state === 'up' || !health;
  off.dataset.i18n = state === 'paused' ? 'ti.paused' : 'ti.offline';
  off.textContent = t(off.dataset.i18n);
  ($('generate') as HTMLButtonElement).disabled = !ready() || !available;
  $('generate').textContent =
    !isSignedIn() && health?.authEnabled
      ? t('ti.signInToGenerate')
      : !selling()
        ? t(MODE === 'text' ? 'tx.generate' : MODE === 'gift' ? 'tg.generate' : 'ti.generate')
        : coveredByCredits()
          ? t('ti.generateCredits', { n: cost() })
          : t('ti.generatePay', { price: money(unitPrice()) });
  const ams = $opt('colors-n');
  if (ams) (ams as HTMLSelectElement).disabled = !colors();
}

async function refreshMe() {
  me = isSignedIn() ? await loadMe(true) : null;
  if (me) loadHistory();
  render();
}

function setProgress(job: Image3dJob) {
  $('progress').hidden = false;
  const f = job.status === 'done' ? 1 : Math.max(0.02, job.fraction);
  ($('bar') as HTMLElement).style.width = `${Math.round(f * 100)}%`;
  const text =
    job.status === 'awaiting_payment'
      ? t('ti.awaitingPayment')
      : job.status === 'queued'
        ? job.waitingEngine
          ? t('ti.waitingEngine') + (job.position > 0 ? ' ' + t('ti.ahead', { n: job.position }) : '')
          : job.position > 0
            ? t('ti.queued', { n: job.position })
            : t('ti.starting')
        : job.status === 'running'
          ? t('ti.stage.' + (['drawing', 'generating', 'cleaning', 'solidifying', 'exporting'].includes(job.stage) ? job.stage : 'generating'), { pct: Math.round(f * 100) })
          : job.status === 'done'
            ? t('ti.done')
            : t('ti.failed');
  $('progress-text').textContent = text;
  // Long waits: say that the page may be closed (an e-mail follows when the address is verified).
  let mail = $opt('progress-mail');
  if (!mail) {
    mail = document.createElement('p');
    mail.id = 'progress-mail';
    mail.className = 'hint';
    $('progress-text').after(mail);
  }
  mail.hidden = !(job.emailNotify && (job.status === 'queued' || job.status === 'running'));
  mail.textContent = t('ti.emailNote');
}

function swatches(palette: string[]) {
  const box = $opt('palette');
  if (!box) return;
  box.hidden = !palette.length;
  box.innerHTML = palette.map((h, i) => `<span class="swatch"><i style="background:${h}"></i>${i + 1} · ${h}</span>`).join('');
}

/** Loads a GLB preview with vertex colours (AMS figures). */
async function showColourPreview(buf: ArrayBuffer): Promise<boolean> {
  try {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    await viewer.showObject(gltf.scene);
    return true;
  } catch {
    return false;
  }
}

async function showResult(job: Image3dJob) {
  $('result').hidden = false;
  const r = job.result!;
  $('results').innerHTML = [
    [t('ti.rSize'), r.sizeMm.map((v) => fmt(v, 0)).join(' × ') + ' mm'],
    [t('ti.rVolume'), r.volumeCm3 != null ? fmt(r.volumeCm3, 1) + ' cm³' : '–'],
    [t('ti.rWatertight'), r.watertight ? '✓' : '✗'],
    [t('ti.rTime'), `${fmt(r.seconds / 60, 1)} min`],
  ]
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
    .join('');
  ($('dl-stl') as HTMLButtonElement).onclick = async () => {
    try {
      download(await api.image3dFile(job.id, 'stl'), `${job.name}_SplitSTL.stl`, 'model/stl');
    } catch (e) {
      notice($('msg'), t('err.' + (e instanceof ApiError ? e.code : 'network')));
    }
  };
  const dl3mf = $opt<HTMLButtonElement>('dl-3mf');
  if (dl3mf) {
    dl3mf.hidden = !r.palette?.length;
    dl3mf.onclick = async () => {
      try {
        download(await api.image3dFile(job.id, '3mf'), `${job.name}_SplitSTL_AMS.3mf`, 'model/3mf');
      } catch (e) {
        notice($('msg'), t('err.' + (e instanceof ApiError ? e.code : 'network')));
      }
    };
  }
  swatches(r.palette ?? []);
  ($('split-it') as HTMLAnchorElement).href = `/app.html?image3d=${encodeURIComponent(job.id)}`;
  try {
    const img = await api.image3dFile(job.id, 'image');
    showSource(URL.createObjectURL(new Blob([img])), MODE === 'text' ? 'tx.drawn' : 'ti.yourImage');
  } catch {
    /* source image optional */
  }
  if (MODE === 'gift') {
    // The base is made from the full figure, in the browser.
    try {
      giftFigure = parseSTL(await api.image3dFile(job.id, 'stl'));
      giftName = job.name;
      $('gift-panel').hidden = false;
      await recompose(true);
    } catch {
      notice($('msg'), t('tg.failed'));
    }
    return;
  }
  try {
    const buf = await api.image3dFile(job.id, 'preview');
    const glb = new Uint8Array(buf.slice(0, 4));
    const isGlb = glb[0] === 0x67 && glb[1] === 0x6c && glb[2] === 0x54 && glb[3] === 0x46; // "glTF"
    if (!isGlb || !(await showColourPreview(buf))) viewer.show([{ soup: parseSTL(buf) }], true);
    $('badge').textContent = `${job.name} · ${r.sizeMm.map((v) => fmt(v, 0)).join(' × ')} mm`;
  } catch {
    /* preview optional */
  }
}

/** Follows a job until it is done (or failed). */
function follow(id: string) {
  clearTimeout(polling);
  const tick = async () => {
    try {
      const job = await api.image3dJob(id);
      setProgress(job);
      if (job.status === 'done') {
        await showResult(job);
        loadHistory();
        return;
      }
      if (job.status === 'error') {
        notice($('msg'), t(job.error === 'engine_offline' ? 'ti.offline' : 'ti.failed'));
        return;
      }
      polling = window.setTimeout(tick, job.status === 'running' ? 2500 : job.waitingEngine ? 15000 : 4000);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return;
      polling = window.setTimeout(tick, 6000);
    }
  };
  tick();
}

async function generate() {
  notice($('msg'), null);
  if (!ready()) return;
  if (health?.authEnabled && !isSignedIn() && !(await requireSignIn())) return;
  await refreshMe();
  const paying = selling() && !coveredByCredits();
  if (paying && !($('waiver') as HTMLInputElement).checked) return notice($('msg'), t('err.waiver_required'));
  const btn = $('generate') as HTMLButtonElement;
  btn.disabled = true;
  try {
    trackUse(PAGE);
    const params = { size: Math.max(30, Math.min(400, num('size', 120))), quality, mode: MODE, colors: colors(), lang: getLang(), ...(MODE === 'text' ? { prompt: prompt() } : {}) };
    const job = await api.image3dCreate(MODE === 'text' ? null : image, params, MODE === 'text' ? 'text' : baseName(image!.name));
    const r = await api.image3dStart(job.id, { origin: location.origin, locale: getLang(), acceptWaiver: ($('waiver') as HTMLInputElement).checked });
    if (r.url) {
      location.href = r.url;
      return;
    }
    $('result').hidden = true;
    if (r.via === 'credits') refreshMe();
    follow(job.id);
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network';
    notice($('msg'), t(code === 'engine_offline' ? 'ti.offline' : code === 'daily_limit' ? 'ti.dailyLimit' : 'err.' + code));
  } finally {
    btn.disabled = false;
    render();
  }
}

async function loadHistory() {
  if (!isSignedIn()) return;
  try {
    const { jobs } = await api.myImage3d();
    $('history').hidden = !jobs.length;
    const list = $('history-list');
    list.innerHTML = '';
    for (const j of jobs) {
      const row = document.createElement('div');
      row.className = 'exp-item';
      const status = j.status === 'done' ? t('ti.hDone') : j.status === 'error' ? t('ti.hError') : j.status === 'awaiting_payment' ? t('ti.hUnpaid') : t('ti.hRunning');
      row.innerHTML = '<div class="exp-main"><strong></strong><span class="hint"></span></div><div class="exp-actions"></div>';
      row.querySelector('strong')!.textContent = j.mode === 'text' && j.prompt ? j.prompt : j.name;
      row.querySelector('.hint')!.textContent = `${new Date(j.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })} · ${status}`;
      const actions = row.querySelector('.exp-actions')!;
      if (j.status === 'done') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm btn-primary';
        b.textContent = t(MODE === 'gift' ? 'tg.useFigure' : 'ti.open');
        b.onclick = () => {
          history.replaceState(null, '', `?job=${j.id}`);
          follow(j.id);
        };
        actions.appendChild(b);
      } else if (j.status === 'queued' || j.status === 'running') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm';
        b.textContent = t('ti.follow');
        b.onclick = () => follow(j.id);
        actions.appendChild(b);
      }
      list.appendChild(row);
    }
  } catch {
    /* not critical */
  }
}

/** Back from Stripe Checkout: confirm the payment, then follow the generation. */
async function resume() {
  const q = new URLSearchParams(location.search);
  const id = q.get('job');
  if (!id) return;
  if (!isSignedIn()) return;
  try {
    const session = q.get('session_id');
    if (session) {
      notice($('msg'), t('ti.verifying'), 'info');
      for (let i = 0; i < 6; i++) {
        const job = await api.image3dConfirm(id, session);
        if (job.paid) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
      notice($('msg'), null);
    } else if (q.get('canceled')) notice($('msg'), t('ti.canceled'), 'info');
    follow(id);
  } catch (e) {
    notice($('msg'), t('err.' + (e instanceof ApiError ? e.code : 'network')));
  }
}

/** The small picture in the corner of the 3D view: the example's image, or the user's. */
function showSource(src: string, captionKey: string) {
  const fig = document.querySelector<HTMLElement>('.i3d-example');
  if (!fig) return;
  fig.querySelector('img')!.src = src;
  const cap = fig.querySelector('figcaption')!;
  cap.dataset.i18n = captionKey; // kept when the page is translated again
  cap.textContent = t(captionKey);
}

function openImage(f: File) {
  if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) return notice($('msg'), t('ti.badImage'));
  if (f.size > 15 * 1024 * 1024) return notice($('msg'), t('ti.tooBig'));
  notice($('msg'), null);
  image = f;
  $('file-name').textContent = f.name;
  const thumb = $('thumb') as HTMLImageElement;
  thumb.src = URL.createObjectURL(f);
  thumb.hidden = false;
  showSource(thumb.src, 'ti.yourImage');
  render();
}

// ---------------------------------------------------------------- gift: base and name
let giftFigure: Float32Array | null = null;
let exampleFigure: Float32Array | null = null;
let giftName = 'figurine';
let gift: GiftBodies | null = null;
let giftShape: BaseOptions['shape'] = 'round';
let composing: Promise<void> | null = null;

function giftOptions(): BaseOptions {
  return {
    shape: giftShape,
    figureSize: Math.max(20, Math.min(400, num('size', 100))),
    height: Math.max(3, Math.min(30, num('base-h', 8))),
    margin: Math.max(1, Math.min(40, num('base-margin', 6))),
    name: ($('gift-name') as HTMLInputElement).value,
    font: ($('gift-font') as HTMLSelectElement).value,
    textSize: Math.max(4, Math.min(30, num('gift-text', 8))),
  };
}

async function recompose(frame = false) {
  const fig = giftFigure ?? exampleFigure;
  if (!fig || MODE !== 'gift') return;
  const run = (async () => {
    try {
      // The example shows the name feature with a sample name until the visitor brings a figure.
      const opts = giftOptions();
      if (!giftFigure && !opts.name.trim()) opts.name = t('tg.exampleName');
      gift = await composeGift(fig, opts);
      const bodies: Body[] = [{ soup: gift.base, color: '#3d4450' }, { soup: gift.figure, color: '#b9ab8f' }];
      if (gift.name) bodies.push({ soup: gift.name, color: '#f2f2f2' });
      viewer.show(bodies, frame);
      $('gift-size').textContent = t('tg.total', { size: gift.size.map((v) => fmt(v, 0)).join(' × ') });
      if (giftFigure) {
        $('badge').textContent = `${giftName} · ${gift.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
      }
      for (const id of ['gift-stl', 'gift-3mf']) ($(id) as HTMLButtonElement).disabled = !giftFigure;
    } catch (e) {
      console.warn(e);
      notice($('msg'), t('tg.failed'));
    }
  })();
  composing = run;
  await run;
}

let giftTimer = 0;
function laterCompose() {
  clearTimeout(giftTimer);
  giftTimer = window.setTimeout(() => void recompose(), 300);
}

if (MODE === 'gift') {
  document.querySelectorAll<HTMLButtonElement>('#base-shape button').forEach((b) =>
    b.addEventListener('click', () => {
      giftShape = b.dataset.value as BaseOptions['shape'];
      document.querySelectorAll('#base-shape button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      laterCompose();
    }),
  );
  for (const id of ['base-h', 'base-margin', 'gift-text', 'gift-font', 'size']) $(id).addEventListener('change', laterCompose);
  $('gift-name').addEventListener('input', laterCompose);
  const own = $('own-stl') as HTMLInputElement;
  $('own-stl-btn').addEventListener('click', () => own.click());
  own.addEventListener('change', async () => {
    const f = own.files?.[0];
    if (!f) return;
    try {
      giftFigure = parseSTL(await f.arrayBuffer());
      giftName = baseName(f.name);
      // The visitor's own figure: the example picture no longer applies.
      document.querySelector<HTMLElement>('.i3d-example')?.setAttribute('hidden', '');
      $('gift-panel').hidden = false;
      trackUse('gift');
      await recompose(true);
    } catch {
      notice($('msg'), t('tg.badStl'));
    }
  });
  const save = async (format: 'stl' | '3mf') => {
    if (!gift || !giftFigure) return;
    await composing;
    const g = gift;
    const bodies =
      format === 'stl'
        ? [{ name: giftName, soup: await mergeGift(g) }]
        : [{ name: 'base', soup: g.base }, { name: 'figure', soup: g.figure }, ...(g.name ? [{ name: 'name', soup: g.name }] : [])];
    download(writeModel(format, bodies, giftName), `${giftName}_gift.${format}`, format === '3mf' ? 'model/3mf' : 'model/stl');
  };
  $('gift-stl').addEventListener('click', () => save('stl'));
  $('gift-3mf').addEventListener('click', () => save('3mf'));
}

// ---------------------------------------------------------------- inputs
const input = $opt<HTMLInputElement>('file');
if (input) {
  input.addEventListener('change', () => input.files?.[0] && openImage(input.files[0]));
  $('drop').addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('button, a, input')) input.click();
  });
  $('drop').addEventListener('dragover', (e) => {
    e.preventDefault();
    $('drop').classList.add('drag');
  });
  $('drop').addEventListener('dragleave', () => $('drop').classList.remove('drag'));
  $('drop').addEventListener('drop', (e) => {
    e.preventDefault();
    $('drop').classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) openImage(f);
  });
}
$opt('prompt')?.addEventListener('input', render);
document.querySelectorAll<HTMLButtonElement>('[data-prompt]').forEach((b) =>
  b.addEventListener('click', () => {
    ($('prompt') as HTMLTextAreaElement).value = b.dataset.prompt!;
    render();
  }),
);
document.querySelectorAll<HTMLButtonElement>('#quality button').forEach((b) =>
  b.addEventListener('click', () => {
    quality = b.dataset.value as typeof quality;
    document.querySelectorAll('#quality button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    render();
  }),
);
$opt('colors-on')?.addEventListener('change', render);
$opt('colors-n')?.addEventListener('change', render);
document.querySelectorAll<HTMLButtonElement>('[data-credits]').forEach((b) =>
  b.addEventListener('click', async () => {
    const err = await buyCredits(Number(b.dataset.credits), ($('waiver') as HTMLInputElement).checked);
    if (err) {
      $('waiver-row').hidden = false;
      notice($('msg'), err);
    }
  }),
);
$('go-pro').addEventListener('click', () => openProDialog(t('pro.why.image3d')));
$('generate').addEventListener('click', () => generate());
$opt('dl-sample')?.addEventListener('click', async () => {
  const r = await cdnFetch(SAMPLE.url);
  download(await gunzip(await r.arrayBuffer()), SAMPLE.name, 'model/stl');
});
onAuthChange(() => refreshMe());
initToolPage(PAGE, render);
onHealth((h) => {
  health = h;
  refreshMe().then(resume);
});
showExample();
render();
// A photo sent from the photo relief page ("make a figurine of this photo"): read once, then erased from the browser.
if (MODE !== 'text') {
  const handed = takePhoto();
  if (handed) openImage(handed);
}
