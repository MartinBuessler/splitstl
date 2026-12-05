// 3D printed QR codes and signs: Wi-Fi, link, contact card, e-mail or phone in a QR code on a plate or a keychain
// tag (raised two-colour code or code cut into the face), with a caption, a Wi-Fi icon, a hanging hole or a stand.
// Sign mode: plain text plates with a border (house number, door sign, Wi-Fi sign). Everything runs in the browser.
import { $, download, fmt, initToolPage, notice, num, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { manifold } from './manifold';
import { loadFont, textShapes } from './text3d';
import { Ecc, QrCode } from '../../shared/qrcode';
import { buildPlate, MIN_MODULE, qrPayload, shapeRings, type PlateOptions, type PlateResult, type QrContent } from '../../shared/qrplate';
import { writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
type Kind = QrContent['kind'];
let mode: 'qr' | 'sign' = 'qr';
let shape: 'rect' | 'tag' = 'rect';
let style: 'raised' | 'inset' = 'raised';
let result: PlateResult | null = null;
let lastQr: QrCode | null = null;
let captionTouched = false;
let iconTouched = false;
let frameNext = true;

const val = (id: string) => ($(id) as HTMLInputElement).value;
const checked = (id: string) => ($(id) as HTMLInputElement).checked;
const kind = () => val('qr-kind') as Kind;

function content(): QrContent {
  switch (kind()) {
    case 'wifi':
      return { kind: 'wifi', ssid: val('wifi-ssid'), password: val('wifi-pass'), security: val('wifi-sec') as 'WPA' | 'WEP' | 'nopass', hidden: checked('wifi-hidden') };
    case 'vcard':
      return { kind: 'vcard', first: val('vc-first'), last: val('vc-last'), org: val('vc-org'), title: val('vc-title'), phone: val('vc-phone'), email: val('vc-email'), url: val('vc-url'), street: val('vc-street'), city: val('vc-city'), zip: val('vc-zip'), country: val('vc-country') };
    case 'email':
      return { kind: 'email', to: val('mail-to'), subject: val('mail-subject'), body: val('mail-body') };
    case 'phone':
      return { kind: 'phone', number: val('tel-number') };
    default:
      return { kind: 'url', text: val('qr-url') };
  }
}

/** Is there something to encode? (the payload of an empty form still has its prefix) */
function filled(c: QrContent): boolean {
  switch (c.kind) {
    case 'wifi': return !!c.ssid.trim();
    case 'vcard': return !!(c.first + c.last + c.org + c.phone + c.email + c.url).trim();
    case 'email': return !!c.to.trim();
    case 'phone': return !!c.number.replace(/[^\d]/g, '');
    default: return !!c.text.trim();
  }
}

/** Caption suggested by the content, until the visitor types their own. */
function suggestedCaption(c: QrContent): string {
  switch (c.kind) {
    case 'wifi': return c.ssid.trim();
    case 'vcard': return [c.first, c.last].map((s) => s.trim()).filter(Boolean).join(' ') || c.org.trim();
    case 'email': return c.to.trim();
    case 'phone': return c.number.trim();
    default:
      try {
        return new URL(c.text.trim()).hostname.replace(/^www\./, '');
      } catch {
        return c.text.trim().slice(0, 30);
      }
  }
}

/** The QR code as squares on a canvas (white quiet zone), at the device's pixel ratio. */
function drawQr(qr: QrCode | null, quiet: number) {
  const cv = $('qr-canvas') as HTMLCanvasElement;
  const css = cv.clientWidth || 168;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  cv.width = cv.height = Math.round(css * dpr);
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  if (!qr) return;
  const n = qr.size + 2 * quiet;
  const px = cv.width / n;
  g.fillStyle = '#1f2a36';
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.getModule(x, y)) g.fillRect(Math.floor((x + quiet) * px), Math.floor((y + quiet) * px), Math.ceil(px), Math.ceil(px));
}

async function textRings(text: string, cap: number) {
  if (!text.trim()) return null;
  const font = await loadFont(val('font'));
  const { shapes } = textShapes(font, text, cap);
  return shapes.length ? shapeRings(shapes) : null;
}

let busy = 0;
async function build() {
  const ticket = ++busy;
  notice($('msg'), null);
  $('qr-warn').hidden = true;
  const opts: PlateOptions = {
    mode,
    quiet: Math.max(0, Math.round(num('quiet', 2))),
    width: Math.max(15, num('width', 60)),
    shape,
    radius: Math.max(0, num('radius', 3)),
    thickness: Math.max(1, num('thick', 3)),
    relief: Math.max(0.4, num('relief', 1)),
    style,
    text: null,
    textPos: val('line-pos') as 'above' | 'below',
    icon: val('icon') as 'none' | 'wifi',
    mount: val('mount') as 'none' | 'hole' | 'stand',
    holeD: Math.max(2, num('hole-d', 5)),
    border: mode === 'sign' ? Math.max(0, num('border', 2)) : 0,
  };
  try {
    if (mode === 'qr') {
      const c = content();
      if (!captionTouched) ($('line-text') as HTMLInputElement).value = suggestedCaption(c);
      if (!filled(c)) {
        lastQr = null;
        drawQr(null, 0);
        $('qr-info').textContent = '';
        result = null;
        ($('download') as HTMLButtonElement).disabled = true;
        return notice($('msg'), t('qr.empty'), 'info');
      }
      let qr: QrCode;
      try {
        qr = QrCode.encodeText(qrPayload(c), Ecc.of(val('ecc')));
      } catch {
        lastQr = null;
        drawQr(null, 0);
        result = null;
        ($('download') as HTMLButtonElement).disabled = true;
        return notice($('msg'), t('qr.tooLong'));
      }
      lastQr = qr;
      drawQr(qr, opts.quiet);
      opts.matrix = { size: qr.size, dark: qr.matrix() };
      opts.text = await textRings(val('line-text'), Math.max(2, num('line-size', 5)));
    } else {
      const cap = Math.max(3, num('sign-size', 20));
      opts.cap = cap;
      opts.text = await textRings(val('sign-text'), cap);
      if (!opts.text && opts.icon === 'none') {
        result = null;
        ($('download') as HTMLButtonElement).disabled = true;
        return notice($('msg'), t('qr.signEmpty'), 'info');
      }
    }
    const w = await manifold();
    if (ticket !== busy) return;
    const r = buildPlate(w, opts);
    result = r;
    viewer.show(r.bodies.map((b) => ({ soup: b.soup, color: b.color })), frameNext, [0.25, -1.1, 1.35]);
    frameNext = false;
    $('empty').hidden = true;
    $('badge').hidden = false;
    $('badge').textContent = `${r.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
    $('out-size').textContent = t('qr.size', { size: r.size.map((v) => fmt(v, 1)).join(' × ') });
    if (mode === 'qr' && lastQr) {
      const boosted = lastQr.errorCorrectionLevel.name !== val('ecc') ? ' ' + t('qr.boosted', { from: val('ecc') }) : '';
      $('qr-info').textContent = t('qr.info', { v: lastQr.version, n: lastQr.size, ecc: lastQr.errorCorrectionLevel.name, m: fmt(r.module, 2) }) + boosted;
      if (r.module < MIN_MODULE) {
        $('qr-warn').hidden = false;
        $('qr-warn').textContent = t('qr.small', { m: fmt(r.module, 2), w: fmt(Math.ceil(r.minWidth), 0) });
      }
      if (r.textScale < 0.999) notice($('msg'), t('qr.shrunk', { pct: Math.round(r.textScale * 100) }), 'info');
    }
    $('swap-hint').textContent = t(style === 'raised' ? 'qr.swapRaised' : 'qr.swapInset', { z: fmt(r.swapZ, 2) });
    ($('download') as HTMLButtonElement).disabled = false;
  } catch (e) {
    console.error(e);
    result = null;
    ($('download') as HTMLButtonElement).disabled = true;
    notice($('msg'), t('tools.error'));
  }
}

let timer = 0;
const later = (ms = 180) => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void build(), ms);
};

function segment(id: string, onPick: (v: string) => void) {
  document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      document.querySelectorAll(`#${id} button`).forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      onPick(b.dataset.value!);
    }),
  );
}
const pickSeg = (id: string, v: string) => ($(id).querySelector(`button[data-value="${v}"]`) as HTMLButtonElement | null)?.click();

function showKind() {
  const k = kind();
  document.querySelectorAll<HTMLElement>('[data-kind]').forEach((el) => (el.hidden = el.dataset.kind !== k));
  if (!iconTouched) ($('icon') as HTMLSelectElement).value = k === 'wifi' ? 'wifi' : 'none';
}

function showMode() {
  $('qr-opts').hidden = mode !== 'qr';
  $('line-opts').hidden = mode !== 'qr';
  $('sign-opts').hidden = mode !== 'sign';
  $('qr-width-row').hidden = mode !== 'qr';
  ($('hole-d') as HTMLInputElement).disabled = shape !== 'tag' && val('mount') !== 'hole';
  ($('mount') as HTMLSelectElement).disabled = shape === 'tag';
}

const PRESETS: Record<string, { text: string; font: string; size: number; border: number; icon: 'none' | 'wifi'; mount: string; shape: 'rect' | 'tag' }> = {
  house: { text: '12', font: 'ArchivoBlack-Regular.ttf', size: 45, border: 3, icon: 'none', mount: 'hole', shape: 'rect' },
  door: { text: 'qr.p.doorText', font: 'BebasNeue-Regular.ttf', size: 16, border: 2, icon: 'none', mount: 'hole', shape: 'rect' },
  wifi: { text: 'qr.p.wifiText', font: 'ArchivoBlack-Regular.ttf', size: 12, border: 2, icon: 'wifi', mount: 'stand', shape: 'rect' },
};

segment('qr-mode', (v) => {
  mode = v as typeof mode;
  frameNext = true;
  showMode();
  void build();
});
segment('shape', (v) => {
  shape = v as typeof shape;
  frameNext = true;
  showMode();
  void build();
});
segment('style', (v) => {
  style = v as typeof style;
  void build();
});
$('qr-kind').addEventListener('change', () => {
  showKind();
  frameNext = true;
  void build();
});
$('line-text').addEventListener('input', () => {
  captionTouched = true;
  later();
});
$('icon').addEventListener('change', () => {
  iconTouched = true;
  void build();
});
$('mount').addEventListener('change', () => {
  showMode();
  frameNext = true;
  void build();
});
document.querySelectorAll<HTMLElement>('#qr-opts input, #qr-opts textarea, #sign-text').forEach((el) => el.addEventListener('input', () => later()));
for (const id of ['ecc', 'wifi-sec', 'wifi-hidden', 'width', 'quiet', 'line-size', 'line-pos', 'font', 'sign-size', 'border', 'radius', 'thick', 'relief', 'hole-d'])
  $(id).addEventListener('change', () => {
    if (id === 'width' || id === 'sign-size') frameNext = true;
    void build();
  });
document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
  b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset!];
    ($('sign-text') as HTMLTextAreaElement).value = p.text.startsWith('qr.') ? t(p.text) : p.text;
    ($('font') as HTMLSelectElement).value = p.font;
    ($('sign-size') as HTMLInputElement).value = String(p.size);
    ($('border') as HTMLInputElement).value = String(p.border);
    ($('icon') as HTMLSelectElement).value = p.icon;
    ($('mount') as HTMLSelectElement).value = p.mount;
    iconTouched = true;
    frameNext = true;
    pickSeg('shape', p.shape);
    showMode();
    void build();
  }),
);
$('download').addEventListener('click', () => {
  if (!result) return;
  const format = val('format') as '3mf' | 'stl';
  trackUse('qrcode');
  const name = mode === 'qr' ? `qr_${kind()}` : `sign_${(val('sign-text').trim().split(/\s+/)[0] || 'sign').replace(/[^\w-]+/g, '').slice(0, 24) || 'sign'}`;
  const data =
    format === '3mf'
      ? writeModel('3mf', result.bodies.map(({ name: n, soup }) => ({ name: n, soup })), name)
      : writeModel('stl', result.solids.map((soup, i) => ({ name: `part${i + 1}`, soup })), name);
  download(data, `${name}_${style}.${format}`, format === '3mf' ? 'model/3mf' : 'model/stl');
});
window.addEventListener('resize', () => lastQr && drawQr(lastQr, Math.max(0, Math.round(num('quiet', 2)))));

showKind();
showMode();
initToolPage('qrcode', () => void build());
void build();
