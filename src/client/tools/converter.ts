// Converter & transform: units, scale or target size, 90° rotations, mirror, drop on bed, size reduction (meshoptimizer)
// and export to STL/OBJ/3MF/PLY/GLB, all free in the browser; STEP both ways runs on our PC (py/cad/step.py, OpenCascade,
// through the CPU queue as a 'step' tool job), free up to the server's triangle limit, larger models with Pro.
import { $, baseName, download, fmt, initToolPage, notice, num, onFile, onHealth, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { jobLine, runJob } from './jobs';
import { loadModelFile, LoadError } from '../loaders';
import { api, ApiError, type Health, type ToolJobView } from '../api';
import { isSignedIn, loadMe, openProDialog, requireSignIn } from '../account';
import { locale } from '../i18n';
import { parseSTL } from '../../shared/stl';
import { FORMAT_INFO, measureSoup, soupToMesh, writeModel, type OutFormat } from '../../shared/writers';
import type { ReduceResult } from '../../shared/reduce';

const viewer = new MiniViewer($('stage'));
/** The loaded mesh (or the mesh made from a STEP file on our PC). */
let source: Float32Array | null = null;
/** The reduced mesh, used instead of `source` until "Back to the original". */
let reduced: ReduceResult | null = null;
/** A STEP file waiting for its conversion to a mesh, then the finished job (its STL and 3MF stay downloadable). */
let stepFile: File | null = null;
let stepJob: ToolJobView | null = null;
let name = 'model';
let health: Health | null = null;
let stepLimits = { free: 100_000, pro: 500_000, maxMb: 25 };
/** Accumulated quarter turns, as a 3×3 matrix (row-major). */
let rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
let mode: 'scale' | 'target' = 'scale';
let reduceMode: 'pct' | 'count' = 'pct';

const mul = (a: number[], b: number[]) => {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
};
const QUARTER = [
  [1, 0, 0, 0, 0, -1, 0, 1, 0],
  [0, 0, 1, 0, 1, 0, -1, 0, 0],
  [0, -1, 0, 1, 0, 0, 0, 0, 1],
];
const base = () => reduced?.soup ?? source;
const tris = (s: Float32Array) => s.length / 9;
const stlSize = (n: number) => 84 + 50 * n;
const yesNo = (v: unknown) => t(v ? 'tc.yes' : 'tc.no');
const rows = (list: [string, string][]) => list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

/** "617 kB", "5.7 MB" in the page's language. */
function bytes(n: number): string {
  const mb = n >= 1e6;
  return new Intl.NumberFormat(locale(), { style: 'unit', unit: mb ? 'megabyte' : 'kilobyte', maximumFractionDigits: mb ? 1 : 0 }).format(mb ? n / 1e6 : Math.max(1, n / 1e3));
}

/** The transformed triangles, ready to export. */
function build(): Float32Array | null {
  const src = base();
  if (!src) return null;
  const k = num('units', 1);
  const mx = ($('mx') as HTMLInputElement).checked ? -1 : 1, my = ($('my') as HTMLInputElement).checked ? -1 : 1;
  const m = rot;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i] * k * mx, y = src[i + 1] * k * my, z = src[i + 2] * k;
    out[i] = m[0] * x + m[1] * y + m[2] * z;
    out[i + 1] = m[3] * x + m[4] * y + m[5] * z;
    out[i + 2] = m[6] * x + m[7] * y + m[8] * z;
  }
  const box = measureSoup(out);
  const s = mode === 'scale' ? num('scale', 100) / 100 : num('target', 200) / Math.max(1e-9, ...box.size);
  const bed = ($('drop-bed') as HTMLInputElement).checked;
  const cx = bed ? (box.min[0] + box.max[0]) / 2 : 0, cy = bed ? (box.min[1] + box.max[1]) / 2 : 0, cz = bed ? box.min[2] : 0;
  for (let i = 0; i < out.length; i += 3) {
    out[i] = (out[i] - cx) * s;
    out[i + 1] = (out[i + 1] - cy) * s;
    out[i + 2] = (out[i + 2] - cz) * s;
  }
  // A mirror turns the surface inside out: swap two corners of every triangle.
  if (mx * my < 0)
    for (let i = 0; i < out.length; i += 9)
      for (let r = 0; r < 3; r++) {
        const tmp = out[i + 3 + r];
        out[i + 3 + r] = out[i + 6 + r];
        out[i + 6 + r] = tmp;
      }
  return out;
}

/** Texts that depend on the language, the limits or the model. */
function texts() {
  const src = base();
  $('model-stats').textContent = src ? t('tc.modelStats', { n: fmt(tris(src), 0), size: bytes(stlSize(tris(src))) }) : '';
  $('step-note').textContent = t('tc.stepNote', { free: fmt(stepLimits.free, 0), pro: fmt(stepLimits.pro, 0) });
  $('step-out').hidden = ($('format') as HTMLSelectElement).value !== 'step';
  if (reduced) showReduceStats(reduced);
}

function render(frame?: unknown) {
  texts();
  const s = build();
  if (!s) return;
  const box = measureSoup(s);
  $('out-size').textContent = t('tc.result', { size: box.size.map((v) => fmt(v, 1)).join(' × ') });
  viewer.show([{ soup: s, ...(reduced ? { color: '#3b5f8f' } : {}) }], frame === true);
  $('badge').hidden = false;
  $('badge').textContent = `${box.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
}

/** A mesh is ready (loaded, or made from a STEP file): enable the tools. */
function meshReady(soup: Float32Array) {
  source = soup;
  rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  resetReduce();
  // Default reduction target: half the triangles, or the free STEP limit for heavier models.
  const n = tris(soup);
  ($('reduce-count') as HTMLInputElement).value = String(n > stepLimits.free * 2 ? stepLimits.free : Math.max(4, Math.round(n / 2)));
  $('empty').hidden = true;
  ($('download') as HTMLButtonElement).disabled = false;
  ($('reduce') as HTMLButtonElement).disabled = false;
  render(true);
}

async function open(f: File) {
  notice($('msg'), null);
  $('step-result').hidden = true;
  name = baseName(f.name);
  $('file-name').textContent = f.name;
  if (/\.(step|stp)$/i.test(f.name)) {
    // STEP: exact surfaces, turned into triangles on our PC when the visitor asks.
    stepFile = f;
    stepJob = null;
    source = null;
    resetReduce();
    viewer.show([], false);
    $('empty').hidden = false;
    $('badge').hidden = true;
    $('out-size').textContent = '';
    $('step-in').hidden = false;
    $('step-in-result').hidden = true;
    ($('download') as HTMLButtonElement).disabled = true;
    ($('reduce') as HTMLButtonElement).disabled = true;
    texts();
    return;
  }
  stepFile = null;
  $('step-in').hidden = true;
  try {
    const soup = await loadModelFile(f);
    if (!soup.length) throw new LoadError('empty');
    meshReady(soup);
  } catch (e) {
    notice($('msg'), t(e instanceof LoadError ? 'tools.badFile' : 'tools.error'));
  }
}

// ---------- server jobs (STEP) ----------

function proDialog() {
  openProDialog(t('pro.why.converter', { free: fmt(stepLimits.free, 0), pro: fmt(stepLimits.pro, 0) }));
}

/** Error message of a failed STEP job or request (the converter's own text first). */
function showError(e: unknown) {
  const code = e instanceof ApiError ? e.code : 'network';
  if (code === 'step_pro') return proDialog();
  const own = t('tc.err.' + code, { mb: stepLimits.maxMb });
  const generic = t('err.' + code);
  notice($('msg'), !own.startsWith('tc.err.') ? own : !generic.startsWith('err.') ? generic : t('tools.error'));
}

/** Larger STEP conversions need Pro (everyone while payments are off, as on the server). */
async function proAllowed(): Promise<boolean> {
  if (!health || health.paymentMode !== 'stripe' || !health.authEnabled) return true;
  if (isSignedIn() && (await loadMe())?.pro) return true;
  proDialog();
  return false;
}

/** Runs a 'step' job (sign-in asked when needed), with the progress shown under `near`. */
async function stepJobRun(body: Blob, params: Record<string, unknown>, fileName: string, near: HTMLElement): Promise<ToolJobView> {
  const box = $('progress'), line = $('progress-text'), bar = $('bar');
  near.after(box);
  box.hidden = false;
  line.textContent = t('jobs.starting');
  bar.style.width = '2%';
  const onUpdate = (v: ToolJobView) => {
    line.textContent = jobLine(v);
    bar.style.width = `${Math.max(2, Math.round(v.fraction * 100))}%`;
  };
  try {
    const go = () => runJob('step', body, params, onUpdate, fileName);
    const v = await go().catch(async (e) => {
      if (e instanceof ApiError && e.code === 'login_required' && (await requireSignIn())) return go();
      throw e;
    });
    if (v.status !== 'done') throw new ApiError(v.error ?? 'tool_failed');
    return v;
  } finally {
    box.hidden = true;
  }
}

/** STEP → STL on our PC; the mesh then goes through the browser tools like any other file. */
async function readStep() {
  if (!stepFile) return;
  notice($('msg'), null);
  if (stepFile.size > stepLimits.maxMb * 1048576) return showError(new ApiError('file_too_large'));
  const btn = $('step-read') as HTMLButtonElement;
  btn.disabled = true;
  try {
    const deflection = Number(($('deflection') as HTMLSelectElement).value);
    const v = await stepJobRun(stepFile, { deflection }, stepFile.name, btn);
    const soup = parseSTL(await api.toolJobFile(v.id, 'model.stl'));
    stepJob = v;
    const r = v.result ?? {};
    $('step-in-stats').innerHTML = rows([
      [t('tc.r.triangles'), fmt(Number(r.triangles ?? tris(soup)), 0)],
      [t('tc.r.bodies'), fmt(Number(r.bodies ?? 1), 0)],
      [t('tc.r.watertight'), yesNo(r.watertight)],
      [t('tc.r.precision'), `${fmt(Number(r.deflection ?? deflection), 3)} mm`],
    ]);
    ($('dl-step-3mf') as HTMLButtonElement).hidden = !v.files.includes('model.3mf');
    $('step-in-result').hidden = false;
    meshReady(soup);
    notice($('msg'), t('tc.meshReady'), 'ok');
    trackUse('converter');
  } catch (e) {
    showError(e);
  } finally {
    btn.disabled = false;
  }
}

/** Mesh → STEP on our PC: the transformed (and reduced) mesh goes up as a binary STL. */
async function exportStep(s: Float32Array) {
  const n = tris(s);
  if (n > stepLimits.pro) return notice($('msg'), t('tc.stepTooMany', { tris: fmt(n, 0), max: fmt(stepLimits.pro, 0) }));
  if (n > stepLimits.free && !(await proAllowed())) return;
  const btn = $('download') as HTMLButtonElement;
  btn.disabled = true;
  $('step-result').hidden = true;
  try {
    const stl = writeModel('stl', [{ name, soup: s }], name);
    const v = await stepJobRun(new Blob([stl as BlobPart]), {}, `${name}.stl`, btn);
    const zip = v.files.includes('model.step.zip');
    const buf = await api.toolJobFile(v.id, zip ? 'model.step.zip' : 'model.step');
    download(buf, zip ? `${name}_step.zip` : `${name}.step`, zip ? 'application/zip' : 'model/step');
    const r = v.result ?? {};
    $('step-result').innerHTML = rows([
      [t('tc.r.faces'), t('tc.r.facesVal', { faces: fmt(Number(r.faces ?? 0), 0), tris: fmt(Number(r.triangles ?? n), 0) })],
      [t('tc.r.solids'), fmt(Number(r.solids ?? 0), 0)],
      [t('tc.r.watertight'), yesNo(r.watertight)],
      [t('tc.r.file'), `${bytes(Number(r.step_bytes ?? buf.byteLength))}${zip ? ` · ZIP ${bytes(buf.byteLength)}` : ''}`],
    ]);
    $('step-result').hidden = false;
    notice($('msg'), zip ? t('tc.stepZip', { size: bytes(Number(r.step_bytes ?? 0)) }) : t('tc.stepReady', { faces: fmt(Number(r.faces ?? 0), 0) }), 'ok');
    trackUse('converter');
  } catch (e) {
    showError(e);
  } finally {
    btn.disabled = false;
  }
}

// ---------- size reduction (in the browser) ----------

function resetReduce() {
  reduced = null;
  $('reduce-stats').hidden = true;
  $('reduce-warn').hidden = true;
  ($('reduce-undo') as HTMLButtonElement).hidden = true;
}

function showReduceStats(r: ReduceResult) {
  $('reduce-stats').innerHTML = rows([
    [t('tc.r.triangles'), `${fmt(r.before, 0)} → ${fmt(r.after, 0)}`],
    [t('tc.r.stl'), `${bytes(stlSize(r.before))} → ${bytes(stlSize(r.after))}`],
    [t('tc.r.watertight'), `${yesNo(r.closedBefore)} → ${yesNo(r.closedAfter)}`],
    [t('tc.r.deviation'), `${fmt(r.errorMm * num('units', 1), 3)} mm`],
  ]);
  $('reduce-stats').hidden = false;
  const opened = r.closedBefore && !r.closedAfter;
  const warn = opened ? t('tc.openAfter') : !r.reachedTarget ? t('tc.notReached', { n: fmt(r.after, 0) }) : '';
  notice($('reduce-warn'), warn || null, opened ? 'err' : 'info');
}

async function reduce() {
  if (!source) return;
  notice($('msg'), null);
  const before = tris(source);
  const target = reduceMode === 'pct' ? (before * Math.min(99, Math.max(1, num('reduce-pct', 50)))) / 100 : num('reduce-count', before / 2);
  const btn = $('reduce') as HTMLButtonElement;
  btn.disabled = true;
  $('model-stats').textContent = t('tc.reducing');
  await new Promise((r) => setTimeout(r, 30)); // let the text show before the WebAssembly work
  try {
    const { reduceSoup } = await import('../../shared/reduce');
    reduced = await reduceSoup(source, target, { lockBorder: ($('lock-border') as HTMLInputElement).checked });
    ($('reduce-undo') as HTMLButtonElement).hidden = false;
    render(false);
    trackUse('converter');
  } catch {
    notice($('msg'), t('tools.error'));
    texts();
  } finally {
    btn.disabled = false;
  }
}

// ---------- export ----------

async function exportFile() {
  const s = build();
  if (!s) return;
  const format = ($('format') as HTMLSelectElement).value as OutFormat | 'glb' | 'step';
  if (format === 'step') return exportStep(s);
  // Everything else runs in the browser, free.
  trackUse('converter');
  if (format === 'glb') {
    const THREE = await import('three');
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    // glTF is Y-up.
    const mesh = soupToMesh(s);
    const p = new Float32Array(mesh.positions.length);
    for (let i = 0; i < p.length; i += 3) {
      p[i] = mesh.positions[i];
      p[i + 1] = mesh.positions[i + 2];
      p[i + 2] = -mesh.positions[i + 1];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    g.computeVertexNormals();
    const glb = (await new GLTFExporter().parseAsync(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf25a1d })), { binary: true })) as ArrayBuffer;
    download(glb, `${name}.glb`, 'model/gltf-binary');
    return;
  }
  const info = FORMAT_INFO[format];
  download(writeModel(format, [{ name, soup: s }], name), `${name}${format === 'stl-ascii' ? '_ascii' : ''}.${info.ext}`, info.mime);
}

onFile($('file') as HTMLInputElement, $('drop'), open);
document.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((b) =>
  b.addEventListener('click', () => {
    rot = mul(QUARTER[Number(b.dataset.rot)], rot);
    render(true);
  }),
);
document.querySelectorAll<HTMLButtonElement>('#size-mode button').forEach((b) =>
  b.addEventListener('click', () => {
    mode = b.dataset.value as 'scale' | 'target';
    document.querySelectorAll('#size-mode button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    syncModes();
    render(true);
  }),
);
document.querySelectorAll<HTMLButtonElement>('#reduce-mode button').forEach((b) =>
  b.addEventListener('click', () => {
    reduceMode = b.dataset.value as 'pct' | 'count';
    document.querySelectorAll('#reduce-mode button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    syncModes();
  }),
);
function syncModes() {
  ($('scale') as HTMLInputElement).disabled = mode !== 'scale';
  ($('target') as HTMLInputElement).disabled = mode !== 'target';
  ($('reduce-pct') as HTMLInputElement).disabled = reduceMode !== 'pct';
  ($('reduce-count') as HTMLInputElement).disabled = reduceMode !== 'count';
}
for (const id of ['units', 'scale', 'target', 'mx', 'my', 'drop-bed']) $(id).addEventListener('change', () => render(true));
$('format').addEventListener('change', texts);
$('download').addEventListener('click', () => exportFile().catch(() => notice($('msg'), t('tools.error'))));
$('reduce').addEventListener('click', () => void reduce());
$('reduce-undo').addEventListener('click', () => {
  resetReduce();
  render(false);
});
$('step-read').addEventListener('click', () => void readStep());
$('dl-step-stl').addEventListener('click', async () => stepJob && download(await api.toolJobFile(stepJob.id, 'model.stl'), `${name}.stl`, 'model/stl'));
$('dl-step-3mf').addEventListener('click', async () => stepJob && download(await api.toolJobFile(stepJob.id, 'model.3mf'), `${name}.3mf`, 'model/3mf'));
onHealth((h) => {
  health = h;
  if (h.step) stepLimits = { free: h.step.freeTriangles, pro: h.step.proTriangles, maxMb: h.step.maxStepMB };
  // No STEP engine on this server: the browser formats only.
  const opt = $('format').querySelector<HTMLOptionElement>('option[value="step"]');
  if (opt && h.step && !h.step.available) opt.disabled = true;
  texts();
});
syncModes();
texts();
initToolPage('converter', render);
