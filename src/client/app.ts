import * as THREE from 'three';
import { DEFAULT_ESTIMATE, estimatePart, estimateTotal, MATERIALS, meshArea, type EstimateSettings } from '../shared/estimate';
import { hasTilt, planesMatrix, quarterTurnMatrix, soupBounds, tiltFrame, transformSoup } from '../shared/geometry';
import { autoGrid, countCells, effectiveBed, evenCuts, PRINTERS, round2, sanitizeCuts, UNITS } from '../shared/plan';
import { DEFAULT_PRICING, exportPrice, formatPrice, type Pricing } from '../shared/pricing';
import { parseSTL, soupToSTL } from '../shared/stl';
import type { ConnectorShape, ConnectorType, SplitParams, SplitResult, Vec3, Warning, SplitMode } from '../shared/types';
import { api, ApiError, initApi, track, type Health, type JobView, type Me } from './api';
import { initAccount, isSignedIn, onAuthChange, planLine, requireSignIn, setAccountPricing, subscribe } from './account';
import { EngineCallError, EngineClient } from './engine-client';
import { applyI18n, bindLangToggle, getLang, locale, onLangChange, setPricing, t } from './i18n';
import { gunzip, gzip, LoadError, loadModelFile, soupFromGeometry } from './loaders';
import { PALETTE, Viewer } from './viewer';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string) => Number(($(id) as HTMLInputElement).value);

const MAX_CELLS = 400;
const AUTO_PREVIEW_TRIANGLES = 600_000;

interface ModelState {
  name: string;
  soup: Float32Array;
  rawSize: Vec3;
  triangles: number;
}

type CheckState = 'none' | 'running' | 'ok' | 'repaired' | 'broken' | 'gpu';
/** Models repaired on the GPU, with the repair method ('local' keeps the triangles, 'remesh' rebuilds from voxels). */
const repairedNames = new Map<string, string>();

const state = {
  model: null as ModelState | null,
  check: 'none' as CheckState,
  units: 'mm',
  pct: 100,
  rotation: [0, 0, 0] as Vec3,
  /** Free rotation around Z, degrees. */
  yaw: 0,
  /** Tilt of the cut planes around X, then Y, degrees (grid split only). */
  tilt: [0, 0] as [number, number],
  printer: 'bambu-p1s',
  bed: [256, 256, 256] as Vec3,
  margin: 5,
  autoGrid: true,
  counts: [1, 1, 1] as Vec3,
  cuts: [[], [], []] as [number[], number[], number[]],
  customCuts: false,
  /** "grid": planes through the whole model; "natural": each piece cut at its joints (Pro). */
  mode: 'grid' as SplitMode,
  orient: true,
  labels: true,
  connector: { type: 'pins' as ConnectorType, diameter: 6, depth: 10, clearance: 0.15, shape: 'round' as ConnectorShape },
  estimate: { ...DEFAULT_ESTIMATE } as EstimateSettings,
  preview: null as SplitResult | null,
  previewAreas: [] as number[],
  previewKey: '',
  computing: false,
  rerun: false,
  exporting: false,
  health: null as Health | null,
  job: null as JobView | null,
  /** Entitlements of the signed-in account. */
  me: null as Me | null,
};

const engine = new EngineClient();
let viewer: Viewer;

// ---------------------------------------------------------------- settings
const SETTINGS_KEY = 'splitstl.settings.v1';
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!s) return;
    if (s.printer) state.printer = s.printer;
    if (Array.isArray(s.bed)) state.bed = s.bed;
    if (typeof s.margin === 'number') state.margin = s.margin;
    if (s.connector) state.connector = { ...state.connector, ...s.connector };
    if (typeof s.orient === 'boolean') state.orient = s.orient;
    if (typeof s.labels === 'boolean') state.labels = s.labels;
    if (s.estimate) state.estimate = { ...state.estimate, ...s.estimate };
  } catch {
    /* storage unavailable */
  }
}
function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ printer: state.printer, bed: state.bed, margin: state.margin, connector: state.connector, orient: state.orient, labels: state.labels, estimate: state.estimate }),
    );
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- derived
const scale = () => UNITS[state.units] * (state.pct / 100);

let sizeCache: { key: string; model: ModelState; size: Vec3 } | null = null;
function modelSize(): Vec3 {
  if (!state.model) return [0, 0, 0];
  if (!state.yaw) {
    const m = quarterTurnMatrix(state.rotation);
    const r = state.model.rawSize;
    return [0, 1, 2].map((i) => (Math.abs(m[i * 3]) * r[0] + Math.abs(m[i * 3 + 1]) * r[1] + Math.abs(m[i * 3 + 2]) * r[2]) * scale()) as Vec3;
  }
  // A free rotation changes the bounding box: measure it on the transformed mesh (cached).
  const key = `${state.rotation.join(',')}|${state.yaw}|${scale()}`;
  if (sizeCache?.key !== key || sizeCache.model !== state.model)
    sizeCache = { key, model: state.model, size: transformSoup(state.model.soup, state.rotation, scale(), state.yaw).size };
  return sizeCache.size;
}

/** Tilt sent to the engine: grid split only (a natural-joint split chooses its own planes). */
const activeTilt = (): [number, number] | null => (state.mode === 'grid' && hasTilt(state.tilt) ? state.tilt : null);

let frameCache: { key: string; model: ModelState; frame: ReturnType<typeof tiltFrame> } | null = null;
/** Frame of the tilted cut planes (null when untilted): the model's size in it and the matrix back to the model. */
function cutFrame() {
  const tilt = activeTilt();
  if (!state.model || !tilt) return null;
  const key = `${state.rotation.join(',')}|${state.yaw}|${scale()}|${tilt.join(',')}`;
  if (frameCache?.key !== key || frameCache.model !== state.model)
    frameCache = { key, model: state.model, frame: tiltFrame(state.model.soup, state.rotation, scale(), state.yaw, tilt) };
  return frameCache.frame;
}

/** Size of the model along the cut planes' axes: what the grid and the cut positions are measured on. */
function cutSize(): Vec3 {
  return cutFrame()?.size ?? modelSize();
}

/** Shows the cut planes (and the parts) in the tilted frame, or untilted. */
function applyFrame() {
  const f = cutFrame();
  viewer.setFrame(f?.matrix ?? null, f?.size ?? null);
}

function params(): SplitParams {
  const tilt = activeTilt();
  const { shape, ...connector } = state.connector;
  const shaped = (connector.type === 'pins' || connector.type === 'pegs') && shape !== 'round';
  return {
    rotation: [...state.rotation] as Vec3,
    yaw: state.yaw,
    ...(tilt ? { tilt: [...tilt] as [number, number] } : {}),
    scale: scale(),
    bed: [...state.bed] as Vec3,
    margin: state.margin,
    cuts: state.cuts.map((c) => [...c]) as [number[], number[], number[]],
    connector: shaped ? { ...connector, shape } : connector,
    orient: state.orient,
    labels: state.labels,
    mode: state.mode,
    estimate: { ...state.estimate },
  };
}

/** Cut planes drawn in the viewer: none for a natural-joint split (each piece has its own). */
const viewerCuts = () => (state.mode === 'natural' ? ([[], [], []] as number[][]) : state.cuts);

// The material estimate does not change the geometry, so it is left out of the preview key.
const paramsKey = () => JSON.stringify({ ...params(), estimate: undefined });

function pricing(): Pricing {
  return state.health?.pricing ?? DEFAULT_PRICING;
}

type Offer = 'beta' | 'free_first' | 'pass' | 'login' | 'pay';

/** How the current preview would be exported: free beta, first free export, pass, sign-in needed, or payment. */
/** The current preview is a natural-joint split and this account would have to go Pro to export it. */
function naturalNeedsPro(): boolean {
  return state.mode === 'natural' && state.health?.paymentMode === 'stripe' && offer() !== 'pass';
}

function offer(): Offer {
  if (isFree()) return 'beta';
  const p = pricing();
  const parts = state.preview?.parts.length ?? Infinity;
  if (state.health?.authEnabled && isSignedIn() && state.me) {
    if (state.me.pass && state.me.passExports30 < p.fairUse) return 'pass';
    if (state.me.freeExportAvailable && parts <= p.smallMaxParts) return 'free_first';
  }
  if (state.health?.requireLogin && !isSignedIn()) return 'login';
  return 'pay';
}

async function refreshMe() {
  state.me = null;
  if (state.health?.authEnabled && isSignedIn()) {
    try {
      state.me = await api.me();
    } catch {
      state.me = null;
    }
  }
  const line = $('account-pass');
  const text = planLine(state.me);
  line.textContent = text;
  line.hidden = !text;
  const pro = document.getElementById('menu-pro'), manage = document.getElementById('menu-manage');
  if (pro) pro.hidden = !state.me || !!state.me.pro;
  if (manage) manage.hidden = !state.me?.canManage;
  const admin = document.getElementById('menu-admin');
  if (admin) admin.hidden = !state.me?.admin;
  updateExportUI();
}
function currency() {
  return state.health?.currency ?? 'eur';
}
function money(cents: number) {
  return formatPrice(cents, locale(), currency());
}
function isFree() {
  return state.health?.paymentMode === 'free';
}

// ---------------------------------------------------------------- cuts
function recomputeCuts() {
  if (!state.model) return;
  const size = cutSize();
  if (state.autoGrid) state.counts = autoGrid(size, effectiveBed(state.bed, state.margin, state.connector), state.orient);
  if (!state.customCuts) state.cuts = [0, 1, 2].map((a) => evenCuts(size[a], state.counts[a])) as [number[], number[], number[]];
  else state.cuts = sanitizeCuts(state.cuts, size);
}

// ---------------------------------------------------------------- model loading
async function openFile(file: File) {
  showNotice(null);
  setModelLoading(true);
  try {
    const soup = await loadModelFile(file);
    await setModel(file.name, soup);
  } catch (e) {
    setModelLoading(false);
    const code = e instanceof LoadError ? e.message : 'unsupported';
    showNotice(t('err.' + code));
  }
}

async function openSample(name: string) {
  showNotice(null);
  setModelLoading(true);
  try {
    let soup: Float32Array;
    if (name === 'knot') soup = soupFromGeometry(new THREE.TorusKnotGeometry(110, 34, 320, 48, 2, 3));
    else soup = await engine.sample(name);
    await setModel(`sample-${name}.stl`, soup);
  } catch {
    setModelLoading(false);
    showNotice(t('err.generic', { code: 'sample' }));
  }
}

async function setModel(name: string, soup: Float32Array, keepTransform = false) {
  const triangles = soup.length / 9;
  const max = state.health?.maxTriangles ?? 4_000_000;
  if (triangles > max) {
    setModelLoading(false);
    showNotice(t('err.too_large', { n: triangles.toLocaleString(locale()), max: max.toLocaleString(locale()) }));
    return;
  }
  const b = soupBounds(soup);
  state.model = { name, soup, triangles, rawSize: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] };
  if (!keepTransform) {
    state.units = 'mm';
    state.pct = 100;
    state.rotation = [0, 0, 0];
    state.yaw = 0;
    state.tilt = [0, 0];
  }
  state.customCuts = false;
  state.autoGrid = true;
  state.preview = null;
  state.previewKey = '';
  state.job = null;
  ($('auto-preview') as HTMLInputElement).checked = triangles <= AUTO_PREVIEW_TRIANGLES;
  history.replaceState(null, '', location.pathname);
  setModelLoading(false);
  $('model-card').hidden = false;
  $('dropzone').hidden = true;
  $('samples').hidden = true;
  document.body.classList.add('has-model');
  $('model-name').textContent = name;
  $('model-tris').textContent = triangles.toLocaleString(locale());
  for (const id of ['step-size', 'step-printer', 'step-cut', 'step-conn', 'export-card']) $(id).classList.remove('locked');
  $('stage-empty').hidden = true;
  $('stage-toolbar').hidden = false;
  $('ready-box').hidden = true;
  ($('export-btn') as HTMLButtonElement).onclick = null;
  recomputeCuts();
  refreshModelView(true);
  syncInputs();
  await engine.load(soup);
  await runCheck();
}

function setModelLoading(on: boolean) {
  const dz = $('dropzone');
  dz.classList.toggle('busy', on);
  dz.querySelector('strong')!.textContent = on ? t('model.loading') : t('drop.title');
}

async function runCheck() {
  setCheck('running');
  try {
    const r = await engine.check();
    setCheck(state.model && repairedNames.has(state.model.name) ? 'gpu' : r.repaired ? 'repaired' : 'ok');
    schedulePreview(true);
  } catch (e) {
    setCheck('broken');
    if (!(e instanceof EngineCallError && e.code === 'not_manifold')) showNotice(t('err.generic', { code: e instanceof EngineCallError ? e.code : 'check' }));
  }
}

function setCheck(c: CheckState) {
  state.check = c;
  const el = $('check-status');
  const method = state.model ? repairedNames.get(state.model.name) : undefined;
  const known = method === 'local' || method === 'remesh';
  const label: Record<CheckState, string> = {
    none: '–', running: t('check.running'), ok: t('check.ok'), repaired: t('check.repaired'), broken: t('check.broken'),
    gpu: t(known ? 'repair.done.' + method : 'repair.done'),
  };
  el.className = 'pill ' + ({ ok: 'ok', repaired: 'ok', gpu: 'ok', broken: 'err', running: '', none: '' } as Record<CheckState, string>)[c];
  el.lastElementChild!.textContent = label[c];
  el.title = c === 'gpu' && known ? t('repair.method.' + method) : '';
  $('repair-box').hidden = !(c === 'broken' || c === 'repaired');
  $('repair-help').textContent = t(c === 'repaired' ? 'check.repaired.help' : 'check.broken.help');
  $('repair-btn').classList.toggle('btn-primary', c === 'broken');
  $('preview-btn').toggleAttribute('disabled', c === 'broken' || c === 'running');
  updateExportUI();
}

async function repairOnGpu() {
  if (!state.model) return;
  if (!state.health?.gpuRepair) {
    showNotice(t('repair.unavailable'));
    return;
  }
  if (state.health?.authEnabled && !isSignedIn() && !(await requireSignIn())) return;
  const btn = $('repair-btn') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t('repair.running');
  setProgress(t('repair.running'), -1);
  try {
    const body = await gzip(soupToSTL(state.model.soup));
    const res = await api.repair(body, Number(($('repair-res') as HTMLSelectElement).value));
    const soup = parseSTL(await gunzip(res.data));
    // The check pill then says how it was repaired: local fix (sharp edges kept) or voxel rebuild.
    repairedNames.set(state.model.name, String(res.stats.method ?? ''));
    await setModel(state.model.name, soup, true);
  } catch (e) {
    showNotice(e instanceof ApiError && e.code === 'repair_unavailable' ? t('repair.unavailable') : t('repair.failed'));
  } finally {
    btn.disabled = false;
    btn.textContent = t('repair.button');
    setProgress(null);
  }
}

// ---------------------------------------------------------------- view sync
function refreshModelView(refit = false) {
  if (!state.model) return;
  const { positions, size } = transformSoup(state.model.soup, state.rotation, scale(), state.yaw);
  viewer.setModel(positions, size, refit);
  viewer.setBed(state.bed);
  applyFrame();
  viewer.setCuts(viewerCuts());
  if (refit) viewer.frame();
}

function onParamsChanged(opts: { recut?: boolean; remodel?: boolean } = {}) {
  if (!state.model) return;
  if (opts.recut !== false) recomputeCuts();
  if (opts.remodel) refreshModelView();
  else {
    viewer.setBed(state.bed);
    applyFrame();
    viewer.setCuts(viewerCuts());
  }
  syncInputs();
  saveSettings();
  if (paramsKey() !== state.previewKey) {
    viewer.clearParts();
    $('parts-drawer').hidden = true;
    $('summary').hidden = true;
    state.job = null;
    $('ready-box').hidden = true;
    updateExportUI();
    schedulePreview();
  }
}

function syncInputs() {
  const size = modelSize();
  setVal('units', state.units);
  setVal('scale-pct', round2(state.pct));
  setVal('size-x', Math.round(size[0] * 10) / 10);
  setVal('size-y', Math.round(size[1] * 10) / 10);
  setVal('size-z', Math.round(size[2] * 10) / 10);
  $('model-size').textContent = size.map((v) => fmtLen(v)).join(' × ');
  const rawMax = state.model ? Math.max(...state.model.rawSize) : 100;
  $('tiny-hint').hidden = !(state.model && state.units === 'mm' && rawMax < 10);
  setVal('printer', state.printer);
  setVal('bed-x', state.bed[0]);
  setVal('bed-y', state.bed[1]);
  setVal('bed-z', state.bed[2]);
  setVal('margin', state.margin);
  ($('auto-grid') as HTMLInputElement).checked = state.autoGrid;
  ($('orient') as HTMLInputElement).checked = state.orient;
  ($('labels') as HTMLInputElement).checked = state.labels;
  ['x', 'y', 'z'].forEach((k, a) => {
    const el = $('count-' + k) as HTMLInputElement;
    el.value = String(state.counts[a]);
    el.disabled = state.autoGrid;
  });
  document.querySelectorAll<HTMLButtonElement>('#conn-type button').forEach((b) =>
    b.setAttribute('aria-checked', String(b.dataset.value === state.connector.type)),
  );
  setVal('conn-d', state.connector.diameter);
  setVal('conn-depth', state.connector.depth);
  setVal('conn-clear', state.connector.clearance);
  $('conn-fields').hidden = state.connector.type === 'none';
  const magnets = state.connector.type === 'magnets';
  const dovetail = state.connector.type === 'dovetail';
  const shapes = state.connector.type === 'pins' || state.connector.type === 'pegs';
  // Dovetails are sized from each face: only the clearance is the user's.
  $('conn-d-field').hidden = dovetail;
  $('conn-depth-field').hidden = dovetail;
  $('conn-shape-row').hidden = !shapes;
  $('conn-shape-help').hidden = !shapes || state.connector.shape === 'round';
  document.querySelectorAll<HTMLButtonElement>('#conn-shape button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === state.connector.shape)));
  const hex = shapes && state.connector.shape === 'hex';
  for (const [id, key] of [['conn-d-label', magnets ? 'conn.magnetD' : hex ? 'conn.hexD' : 'conn.diameter'], ['conn-depth-label', magnets ? 'conn.magnetT' : 'conn.depth']]) {
    $(id).dataset.i18n = key;
    $(id).textContent = t(key);
  }
  const depthInput = $('conn-depth') as HTMLInputElement;
  depthInput.min = magnets ? '0.5' : '3';
  depthInput.step = magnets ? '0.5' : '1';
  setVal('yaw', state.yaw);
  (['x', 'y'] as const).forEach((k, i) => {
    setVal('tilt-' + k, state.tilt[i]);
    $('tilt-' + k + '-out').textContent = fmtDeg(state.tilt[i]);
  });
  $('tilt-reset').hidden = !hasTilt(state.tilt);
  setVal('material', state.estimate.material);
  setVal('infill', state.estimate.infill);
  setVal('price-kg', state.estimate.pricePerKg);
  $('conn-help').textContent = t('conn.help.' + state.connector.type);
  $('no-cut-hint').hidden = !state.model || countCells(state.cuts) > 1;
  renderCutSliders();
  syncCutMode();
}

function setVal(id: string, v: string | number) {
  const el = $(id) as HTMLInputElement | HTMLSelectElement;
  if (document.activeElement !== el) el.value = String(v);
}

function fmtDeg(v: number) {
  return v.toLocaleString(locale(), { maximumFractionDigits: 1 }) + '°';
}

function fmtLen(mm: number) {
  if (mm >= 1000) return (mm / 1000).toLocaleString(locale(), { maximumFractionDigits: 2 }) + ' m';
  if (mm >= 100) return (mm / 10).toLocaleString(locale(), { maximumFractionDigits: 1 }) + ' cm';
  return mm.toLocaleString(locale(), { maximumFractionDigits: 1 }) + ' mm';
}

let sliderSignature = '';
function renderCutSliders() {
  const host = $('cut-sliders');
  const size = cutSize();
  const sig = state.cuts.map((c) => c.length).join(',') + '|' + size.map((v) => v.toFixed(1)).join(',');
  if (sig === sliderSignature) {
    // Only refresh values.
    host.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((r) => {
      const a = Number(r.dataset.axis), i = Number(r.dataset.index);
      if (document.activeElement !== r) r.value = String(state.cuts[a][i]);
      (r.nextElementSibling as HTMLOutputElement).textContent = `${state.cuts[a][i].toFixed(0)} mm`;
    });
    return;
  }
  sliderSignature = sig;
  host.innerHTML = '';
  state.cuts.forEach((list, a) =>
    list.forEach((c, i) => {
      const row = document.createElement('label');
      row.className = 'cut-slider';
      row.innerHTML = `<span>${'XYZ'[a]}${i + 1}</span><input type="range" min="1" max="${Math.floor(size[a] - 1)}" step="0.5" value="${c}" data-axis="${a}" data-index="${i}" /><output>${c.toFixed(0)} mm</output>`;
      host.appendChild(row);
    }),
  );
}

// ---------------------------------------------------------------- preview
let previewTimer = 0;
function schedulePreview(immediate = false) {
  updatePreviewButton();
  if (!state.model || state.check === 'broken' || state.check === 'running') return;
  if (!($('auto-preview') as HTMLInputElement).checked) return;
  clearTimeout(previewTimer);
  previewTimer = window.setTimeout(runPreview, immediate ? 0 : 450);
}

async function runPreview() {
  if (!state.model) return;
  if (state.mode === 'grid' && countCells(state.cuts) > MAX_CELLS) {
    showNotice(t('err.too_many_parts', { max: MAX_CELLS }));
    return;
  }
  if (state.computing) {
    state.rerun = true;
    return;
  }
  state.computing = true;
  showNotice(null);
  const key = paramsKey();
  const p = params();
  setProgress(t('stage.prepare'), 0);
  try {
    const res = await engine.split(p, (stage, f) => setProgress(t('stage.' + stage), f));
    if (paramsKey() === key) {
      state.preview = res;
      state.previewKey = key;
      showPreview(res);
    }
  } catch (e) {
    const code = e instanceof EngineCallError ? e.code : 'internal';
    if (code === 'not_manifold') setCheck('broken');
    showNotice(t('err.' + code) !== 'err.' + code ? t('err.' + code) : t('err.generic', { code }));
  } finally {
    state.computing = false;
    setProgress(null);
    updatePreviewButton();
    if (state.rerun) {
      state.rerun = false;
      if (paramsKey() !== state.previewKey) runPreview();
    }
  }
}

function updatePreviewButton() {
  const fresh = !!state.preview && paramsKey() === state.previewKey;
  const btn = $('preview-btn') as HTMLButtonElement;
  btn.textContent = fresh ? t('preview.fresh') : state.preview ? t('preview.update') : t('preview.button');
  btn.classList.toggle('btn-primary', !fresh);
  updateExportUI();
}

let trackedModel: unknown = null;
function showPreview(res: SplitResult) {
  if (state.model && trackedModel !== state.model) {
    trackedModel = state.model;
    track('preview');
  }
  viewer.showParts(res.parts, res.connectors, res.grid, res.mode === 'natural');
  if (res.mode === 'natural') track('tool', 'natural');
  viewer.setExplode(num('explode'));
  $('summary').hidden = false;
  $('sum-parts').textContent = String(res.parts.length);
  const type = state.connector.type;
  const pins = type === 'pins' ? res.pins.reduce((n, p) => n + p.count, 0) : type === 'magnets' ? 2 * res.connectors.length : res.connectors.length;
  $('sum-pins').textContent = String(pins);
  $('sum-pins-label').textContent = t(type === 'pegs' ? 'sum.pegs' : type === 'magnets' ? 'sum.magnets' : type === 'dovetail' ? 'sum.dovetails' : 'sum.pins', type === 'dovetail' ? { n: pins } : undefined);
  const bad = res.parts.filter((p) => !p.fits).length;
  const fit = $('sum-fit');
  fit.className = 'sum-line ' + (bad ? 'err' : 'ok');
  fit.textContent = bad ? t('sum.notFit', { n: bad }) : '✓ ' + t('sum.allFit');
  state.previewAreas = res.parts.map((p) => meshArea(p.mesh));
  renderWarnings(res.warnings);
  renderEstimate();
  renderPartsTable(res);
  updatePreviewButton();
}

function renderEstimate() {
  const res = state.preview;
  const el = $('sum-estimate');
  if (!res) {
    el.textContent = '';
    return;
  }
  const e = estimateTotal(
    res.parts.map((p, i) => ({ volume: p.volume, area: state.previewAreas[i] ?? 0, printSize: p.printSize })),
    state.connector.type === 'pins' ? res.pins.map((g) => ({ volume: Math.PI * (g.diameter / 2) ** 2 * g.length * g.count })) : [],
    state.bed,
    state.estimate,
    state.margin,
  );
  const weight = e.grams >= 1000 ? `${(e.grams / 1000).toLocaleString(locale(), { maximumFractionDigits: 2 })} kg` : `${Math.round(e.grams)} g`;
  const cost = formatPrice(Math.round(e.cost * 100), locale(), 'eur');
  el.textContent = e.material.resin
    ? t('sum.estimateResin', { weight, cost, plates: e.plates })
    : t('sum.estimate', { weight, material: e.material.label, cost, plates: e.plates, hours: Math.max(1, Math.round(e.hours)) });
}

/** Things the engine cleaned up on its own: shown as quiet information, not warnings. */
const INFO_CODES = new Set(['removed_debris', 'dropped_slivers', 'merged_fragments']);

function renderWarnings(ws: Warning[]) {
  const ul = $('warnings');
  ul.innerHTML = '';
  const sorted = [...ws].sort((a, b) => Number(INFO_CODES.has(a.code)) - Number(INFO_CODES.has(b.code)));
  for (const w of sorted) {
    const li = document.createElement('li');
    const info = INFO_CODES.has(w.code);
    li.className = info ? 'info' : '';
    li.textContent = (info ? 'ℹ ' : '⚠ ') + t('warn.' + w.code, w.params);
    ul.appendChild(li);
  }
}

function renderPartsTable(res: SplitResult) {
  const body = $('parts-body');
  body.innerHTML = '';
  res.parts.forEach((p, i) => {
    const tr = document.createElement('tr');
    tr.dataset.id = p.id;
    const color = p.fits ? PALETTE[i % PALETTE.length] : '#c62828';
    tr.innerHTML =
      `<td><span class="swatch" style="background:${color}"></span>${p.id}</td>` +
      `<td>${p.printSize.map((v) => Math.round(v)).join(' × ')} mm</td>` +
      `<td>${Math.round(estimatePart(p.volume, state.previewAreas[i] ?? 0, state.estimate).grams)} g</td>` +
      `<td>${p.downFace ?? '–'}</td>` +
      `<td class="${p.fits ? 'fit-yes' : 'fit-no'}">${p.fits ? '✓' : '✗'}</td>`;
    tr.addEventListener('mouseenter', () => viewer.highlight(p.id));
    tr.addEventListener('mouseleave', () => viewer.highlight(null));
    body.appendChild(tr);
  });
  $('parts-count').textContent = String(res.parts.length);
  const drawer = $('parts-drawer') as HTMLDetailsElement;
  if (drawer.hidden) drawer.open = !matchMedia('(max-width: 900px)').matches;
  drawer.hidden = false;
}

function setProgress(label: string | null, fraction = 0) {
  const box = $('progress');
  if (label === null) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.classList.toggle('indeterminate', fraction < 0);
  $('progress-label').textContent = fraction >= 0 ? `${label} · ${Math.round(fraction * 100)} %` : label;
  ($('progress-fill') as HTMLElement).style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
}

// ---------------------------------------------------------------- export & payment
function updateExportUI() {
  const box = $('export-box');
  const fresh = !!state.preview && paramsKey() === state.previewKey;
  const ready = !!state.job?.paid && state.job.status === 'done';
  box.hidden = !fresh || ready || state.check === 'broken';
  if (box.hidden) return;
  const parts = state.preview!.parts.length;
  const p = pricing();
  const cents = state.job?.priceCents ?? exportPrice(parts, p);
  const o = offer();
  const btn = $('export-btn') as HTMLButtonElement;
  btn.disabled = state.exporting || !state.health?.ok;
  const hint = $('offer-hint');
  hint.hidden = true;
  if (o === 'beta') {
    $('price').textContent = t('export.free');
    btn.textContent = t('export.getFree');
  } else if (o === 'free_first') {
    $('price').textContent = t('export.firstFree');
    btn.textContent = t('export.getFirstFree');
  } else if (o === 'pass') {
    $('price').textContent = t('export.inPass');
    btn.textContent = t('export.withPass');
  } else if (o === 'login') {
    $('price').textContent = money(cents);
    btn.textContent = t('export.signInToExport');
    if (p.freeFirstExport && parts <= p.smallMaxParts) {
      hint.hidden = false;
      hint.textContent = t('export.loginHint', { n: p.smallMaxParts });
    }
  } else {
    $('price').textContent = money(cents);
    btn.textContent = t('export.pay', { price: money(cents) });
  }
  if (naturalNeedsPro()) {
    $('price').textContent = t('export.naturalPro');
    btn.textContent = isSignedIn() ? t('export.naturalBtn') : t('export.signInToExport');
    hint.hidden = false;
    hint.textContent = t('export.naturalHint');
  }
  $('waiver-row').hidden = o !== 'pay' && !naturalNeedsPro();
  // Passes are offered next to a paid export, once accounts and Stripe are on.
  const passBox = $('pass-offer');
  passBox.hidden = naturalNeedsPro() || !(o === 'pay' && state.health?.authEnabled && state.health?.paymentMode === 'stripe');
  if (!passBox.hidden) $('pass-offer-text').textContent = t('pro.offer', { price: money(p.proMonthly) });
  if (!state.health?.ok && $('notice').hidden) showNotice(t('export.needServer'), 'info');
}

async function startExport(pro = false) {
  if (!state.model || !state.preview || state.exporting) return;
  // A natural-joint split is exported with SplitSTL Pro.
  if (naturalNeedsPro()) pro = true;
  if ((state.health?.requireLogin || pro) && !isSignedIn()) {
    // Sign-in is free and keeps the export in "My exports"; the preview never needs an account.
    if (!(await requireSignIn())) return;
    await refreshMe();
  }
  if ((pro || offer() === 'pay') && !($('waiver') as HTMLInputElement).checked) {
    $('waiver-row').hidden = false;
    showNotice(t('err.waiver_required'));
    return;
  }
  state.exporting = true;
  updateExportUI();
  showNotice(null);
  try {
    let job = state.job && state.job.status === 'done' && state.previewKey === paramsKey() ? state.job : null;
    if (!job) {
      setProgress(t('stage.compress'), -1);
      const body = await gzip(soupToSTL(state.model.soup));
      setProgress(t('stage.uploading'), 0);
      let preview: Blob | null = null;
      try {
        preview = viewer.snapshot(0.45);
      } catch {
        /* the assembly guide simply has no picture */
      }
      job = await api.createJob(body, params(), state.model.name, (f) => setProgress(t('stage.uploading'), f), preview);
      job = await waitForJob(job.id);
      state.job = job;
    }
    if (job.status === 'error') throw new ApiError(job.error || 'internal');
    rememberJob(job);
    await pay(job, pro);
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'internal';
    showNotice(t('err.' + code) !== 'err.' + code ? t('err.' + code) : t('err.generic', { code }));
  } finally {
    state.exporting = false;
    setProgress(null);
    updateExportUI();
  }
}

async function waitForJob(id: string): Promise<JobView> {
  for (;;) {
    const job = await api.job(id);
    if (job.status === 'done' || job.status === 'error') return job;
    if (job.status === 'queued' && (job.queuePosition ?? -1) >= 0) setProgress(t('stage.queuePos', { n: job.queuePosition! + 1 }), -1);
    else setProgress(t('stage.' + job.stage) !== 'stage.' + job.stage ? t('stage.' + job.stage) : t('stage.queued'), job.fraction);
    await new Promise((r) => setTimeout(r, 1200));
  }
}

async function pay(job: JobView, pro = false) {
  if (job.paid) return showReady(job);
  if (pro) {
    // Subscribe to Pro; the export unlocks on the way back (?job=…&sub_session=…).
    await subscribe('monthly', { jobId: job.id, returnPath: '/app.html', waiverChecked: true });
    return;
  }
  const res = await api.checkout(job.id, { origin: location.origin, locale: getLang(), acceptWaiver: true });
  if (res.paid) {
    showReady(await api.job(job.id));
    const msg = res.via === 'free_first' ? 'export.firstFreeUsed' : res.via === 'pass' ? 'export.viaPass' : res.via === 'reexport' ? 'export.reexportFree' : null;
    if (msg) showNotice(t(msg, { days: pricing().reexportDays }), 'ok');
    refreshMe();
    return;
  }
  if (res.url) {
    location.href = res.url;
    await new Promise(() => {});
  }
  if (res.demo) {
    const dlg = $('demo-dialog') as HTMLDialogElement;
    $('demo-pay-btn').textContent = t('demo.pay', { price: money(job.priceCents ?? 0) });
    dlg.returnValue = '';
    dlg.showModal();
    const choice = await new Promise<string>((r) => dlg.addEventListener('close', () => r(dlg.returnValue), { once: true }));
    if (choice !== 'pay') return;
    showReady(await api.demoPay(job.id));
  }
}

function showReady(job: JobView) {
  state.job = job;
  $('export-card').classList.remove('locked');
  $('export-box').hidden = true;
  $('ready-box').hidden = false;
  const s = job.summary;
  $('dl-zip').textContent = t('export.zip') + (s ? ` · ${t('export.size', { size: (s.zipBytes / 1e6).toFixed(1) })}` : '');
  $('dl-3mf').textContent = t('export.3mf') + (s ? ` · ${t('export.size', { size: (s.threeMFBytes / 1e6).toFixed(1) })}` : '');
  $('expires').textContent = t('export.expires', {
    date: new Date(job.expiresAt).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }),
  });
}

async function download(kind: 'zip' | '3mf') {
  if (!state.job) return;
  const btn = $(kind === 'zip' ? 'dl-zip' : 'dl-3mf') as HTMLButtonElement;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('export.downloading');
  try {
    await api.download(state.job.id, kind, `${state.job.name}_SplitSTL.${kind}`);
  } catch (e) {
    showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

function rememberJob(job: JobView) {
  try {
    localStorage.setItem('splitstl.lastJob', job.id);
  } catch {
    /* ignore */
  }
}

/** Handles the return from Stripe Checkout (?job=…&session_id=…). */
async function resumeFromUrl() {
  const q = new URLSearchParams(location.search);
  const id = q.get('job');
  const passSession = q.get('pass_session');
  if (passSession) {
    // Back from buying a pass: confirm it, then unlock the export it was bought for.
    showNotice(t('pass.pending'), 'info');
    try {
      let res: Awaited<ReturnType<typeof api.confirmPass>> | null = null;
      for (let i = 0; i < 6 && !res; i++) {
        try {
          res = await api.confirmPass(passSession, id ?? undefined);
        } catch (e) {
          if (!(e instanceof ApiError && e.code === 'payment_pending')) throw e;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      await refreshMe();
      if (state.me?.pass)
        showNotice(t('pass.active', { date: new Date(state.me.pass.end).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) }), 'ok');
      if (res?.job?.paid) {
        $('export-card').classList.remove('locked');
        showReady(res.job);
        return;
      }
    } catch (e) {
      showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
    }
  }
  if (!id) return;
  $('export-card').classList.remove('locked');
  try {
    let job = await api.job(id);
    state.job = job;
    const sessionId = q.get('session_id');
    if (!job.paid && sessionId) {
      showNotice(t('export.verifying'), 'info');
      for (let i = 0; i < 6 && !job.paid; i++) {
        job = await api.confirm(id, sessionId);
        if (!job.paid) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (job.paid) {
      showReady(job);
      showNotice(t('export.paidOk'), 'ok');
    } else if (q.get('canceled')) {
      showNotice(t('export.canceled'), 'info');
      showRetryPay(job);
    } else showRetryPay(job);
  } catch (e) {
    showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
  }
}

function showRetryPay(job: JobView) {
  if (job.status !== 'done') return;
  const box = $('export-box');
  box.hidden = false;
  $('price').textContent = money(job.priceCents ?? 0);
  const btn = $('export-btn') as HTMLButtonElement;
  btn.textContent = t('export.pay', { price: money(job.priceCents ?? 0) });
  btn.disabled = false;
  btn.onclick = async () => {
    if (!($('waiver') as HTMLInputElement).checked) return showNotice(t('err.waiver_required'));
    try {
      await pay(job);
    } catch (e) {
      showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
    }
  };
}

function showNotice(msg: string | null, kind: 'err' | 'ok' | 'info' = 'err') {
  const el = $('notice');
  el.hidden = !msg;
  el.className = 'notice ' + (kind === 'err' ? '' : kind);
  el.textContent = msg ?? '';
}

// ---------------------------------------------------------------- server status
async function refreshHealth() {
  const pill = $('server-status');
  try {
    state.health = await api.health();
    if (state.health.pricing) state.health.pricing = { ...DEFAULT_PRICING, ...state.health.pricing };
    setAccountPricing(pricing());
    pill.className = 'pill ok';
    pill.lastElementChild!.textContent = t('server.online') + (state.health.gpu ? ' · ' + t('server.gpu', { name: shortGpu(state.health.gpu) }) : '');
    pill.title = pill.lastElementChild!.textContent;
  } catch {
    state.health = null;
    pill.className = 'pill warn';
    pill.lastElementChild!.textContent = t('server.offline');
    pill.title = t('server.offline');
  }
  setPricing(pricing());
  if (state.health?.ok && $('notice').textContent === t('export.needServer')) showNotice(null);
  updateExportUI();
}

function shortGpu(name: string) {
  return name.replace(/NVIDIA GeForce /i, '').replace(/NVIDIA /i, '');
}

// ---------------------------------------------------------------- wiring
function bind() {
  const fileInput = $('file-input') as HTMLInputElement;
  fileInput.addEventListener('change', () => fileInput.files?.[0] && openFile(fileInput.files[0]));
  $('replace-btn').addEventListener('click', () => fileInput.click());
  const dz = $('dropzone');
  const stage = $('stage');
  for (const el of [dz, stage]) {
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('drag');
    });
    el.addEventListener('dragleave', () => dz.classList.remove('drag'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
      const f = e.dataTransfer?.files?.[0];
      if (f) openFile(f);
    });
  }
  document.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach((b) => b.addEventListener('click', () => openSample(b.dataset.sample!)));
  $('repair-btn').addEventListener('click', repairOnGpu);

  $('units').addEventListener('change', () => {
    state.units = ($('units') as HTMLSelectElement).value;
    state.customCuts = false;
    onParamsChanged({ remodel: true });
    viewer.frame();
  });
  $('scale-pct').addEventListener('change', () => {
    const v = num('scale-pct');
    if (v > 0) state.pct = v;
    state.customCuts = false;
    onParamsChanged({ remodel: true });
    viewer.frame();
  });
  ['x', 'y', 'z'].forEach((k, a) =>
    $('size-' + k).addEventListener('change', () => {
      const v = num('size-' + k);
      const cur = modelSize()[a];
      if (v > 0 && cur > 0) state.pct = (state.pct * v) / cur;
      state.customCuts = false;
      onParamsChanged({ remodel: true });
      viewer.frame();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((b) =>
    b.addEventListener('click', () => {
      const a = Number(b.dataset.rot);
      state.rotation[a] = (state.rotation[a] + 1) % 4;
      state.customCuts = false;
      onParamsChanged({ remodel: true });
      viewer.frame();
    }),
  );

  const sel = $('printer') as HTMLSelectElement;
  sel.innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name} — ${p.bed.join('×')}</option>`).join('') + `<option value="custom" data-i18n="printer.custom">${t('printer.custom')}</option>`;
  sel.addEventListener('change', () => {
    state.printer = sel.value;
    const p = PRINTERS.find((x) => x.id === sel.value);
    if (p) state.bed = [...p.bed] as Vec3;
    if (state.connector.type !== 'none') {
      const resin = /resin|mars|saturn|photon/i.test(p?.name ?? '');
      if (resin) state.connector.clearance = 0.08;
    }
    state.customCuts = false;
    onParamsChanged();
    viewer.frame();
  });
  ['x', 'y', 'z'].forEach((k, a) =>
    $('bed-' + k).addEventListener('change', () => {
      const v = num('bed-' + k);
      if (v >= 20) state.bed[a] = v;
      state.printer = 'custom';
      state.customCuts = false;
      onParamsChanged();
    }),
  );
  $('margin').addEventListener('change', () => {
    state.margin = Math.max(0, Math.min(50, num('margin')));
    state.customCuts = false;
    onParamsChanged();
  });

  document.querySelectorAll<HTMLButtonElement>('#cut-mode button').forEach((b) =>
    b.addEventListener('click', () => {
      state.mode = b.dataset.value === 'natural' ? 'natural' : 'grid';
      syncCutMode();
      // The tilt only applies to the grid: the cut positions are measured in another frame.
      if (hasTilt(state.tilt)) state.customCuts = false;
      applyFrame();
      viewer.setCuts(viewerCuts());
      onParamsChanged();
    }),
  );

  $('auto-grid').addEventListener('change', () => {
    state.autoGrid = ($('auto-grid') as HTMLInputElement).checked;
    state.customCuts = false;
    onParamsChanged();
  });
  ['x', 'y', 'z'].forEach((k, a) =>
    $('count-' + k).addEventListener('change', () => {
      state.counts[a] = Math.max(1, Math.min(20, Math.round(num('count-' + k)) || 1));
      state.customCuts = false;
      onParamsChanged();
    }),
  );
  $('labels').addEventListener('change', () => {
    state.labels = ($('labels') as HTMLInputElement).checked;
    onParamsChanged({ recut: false });
  });
  $('orient').addEventListener('change', () => {
    state.orient = ($('orient') as HTMLInputElement).checked;
    onParamsChanged();
  });
  const sliders = $('cut-sliders');
  sliders.addEventListener('input', (e) => {
    const r = e.target as HTMLInputElement;
    if (r.type !== 'range') return;
    state.cuts[Number(r.dataset.axis)][Number(r.dataset.index)] = Number(r.value);
    (r.nextElementSibling as HTMLOutputElement).textContent = `${Number(r.value).toFixed(0)} mm`;
    viewer.clearParts();
    viewer.setCuts(viewerCuts());
  });
  sliders.addEventListener('change', (e) => {
    if ((e.target as HTMLInputElement).type !== 'range') return;
    state.customCuts = true;
    state.autoGrid = false;
    onParamsChanged();
  });
  // Tilt of the cut planes: the planes follow the slider live, the preview runs once it is let go.
  let tiltFrameReq = 0;
  const tiltInput = () => {
    state.tilt = [num('tilt-x'), num('tilt-y')];
    $('tilt-x-out').textContent = fmtDeg(state.tilt[0]);
    $('tilt-y-out').textContent = fmtDeg(state.tilt[1]);
    if (tiltFrameReq) return;
    tiltFrameReq = requestAnimationFrame(() => {
      tiltFrameReq = 0;
      if (!state.model) return;
      viewer.clearParts();
      state.customCuts = false;
      recomputeCuts();
      applyFrame();
      viewer.setCuts(viewerCuts());
    });
  };
  const tiltChange = () => {
    state.tilt = [num('tilt-x'), num('tilt-y')];
    state.customCuts = false;
    onParamsChanged();
  };
  for (const k of ['x', 'y']) {
    $('tilt-' + k).addEventListener('input', tiltInput);
    $('tilt-' + k).addEventListener('change', tiltChange);
  }
  $('tilt-reset').addEventListener('click', () => {
    state.tilt = [0, 0];
    state.customCuts = false;
    onParamsChanged();
  });
  $('reset-cuts').addEventListener('click', () => {
    state.customCuts = false;
    state.autoGrid = true;
    onParamsChanged();
  });
  $('smart-cuts').addEventListener('click', async () => {
    const btn = $('smart-cuts') as HTMLButtonElement;
    btn.disabled = true;
    setProgress(t('cut.smart'), -1);
    try {
      state.cuts = await engine.smart(params());
      state.customCuts = true;
      state.autoGrid = false;
      onParamsChanged({ recut: false });
    } catch {
      showNotice(t('err.generic', { code: 'smart' }));
    } finally {
      btn.disabled = false;
      setProgress(null);
    }
  });

  // Magnets and dowels have very different sizes: each kind keeps its own diameter and depth.
  const family = (type: ConnectorType): 'magnet' | 'dowel' => (type === 'magnets' ? 'magnet' : 'dowel');
  document.querySelectorAll<HTMLButtonElement>('#conn-shape button').forEach((b) =>
    b.addEventListener('click', () => {
      state.connector.shape = (b.dataset.value as ConnectorShape) || 'round';
      onParamsChanged();
    }),
  );
  const savedDims = { magnet: { diameter: 6, depth: 3 }, dowel: { diameter: 6, depth: 10 } };
  let dimsFamily = family(state.connector.type);
  document.querySelectorAll<HTMLButtonElement>('#conn-type button').forEach((b) =>
    b.addEventListener('click', () => {
      const next = b.dataset.value as ConnectorType;
      if (next !== 'none' && family(next) !== dimsFamily) {
        savedDims[dimsFamily] = { diameter: state.connector.diameter, depth: state.connector.depth };
        dimsFamily = family(next);
        Object.assign(state.connector, savedDims[dimsFamily]);
      }
      state.connector.type = next;
      state.customCuts = false;
      onParamsChanged();
    }),
  );
  const connField = (id: string, key: 'diameter' | 'depth' | 'clearance', min: number, max: number) =>
    $(id).addEventListener('change', () => {
      const v = num(id);
      const lo = key === 'depth' && state.connector.type === 'magnets' ? 0.5 : min;
      if (Number.isFinite(v)) state.connector[key] = Math.max(lo, Math.min(max, v));
      onParamsChanged();
    });
  connField('conn-d', 'diameter', 2, 30);
  connField('conn-depth', 'depth', 3, 60);
  connField('conn-clear', 'clearance', 0, 1);
  const matSel = $('material') as HTMLSelectElement;
  matSel.innerHTML = MATERIALS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
  matSel.addEventListener('change', () => {
    const mat = MATERIALS.find((m) => m.id === matSel.value) ?? MATERIALS[0];
    state.estimate.material = mat.id;
    // Each material shrinks differently: adopt its usual pin clearance.
    state.connector.clearance = mat.clearance;
    onParamsChanged();
    refreshEstimate();
  });
  const estimateField = (id: string, key: 'infill' | 'pricePerKg', max: number) =>
    $(id).addEventListener('change', () => {
      const v = num(id);
      if (Number.isFinite(v)) state.estimate[key] = Math.max(0, Math.min(max, v));
      saveSettings();
      refreshEstimate();
    });
  estimateField('infill', 'infill', 100);
  estimateField('price-kg', 'pricePerKg', 1000);
  $('yaw').addEventListener('change', () => {
    $('yaw-hint').hidden = true;
    const v = num('yaw');
    if (Number.isFinite(v)) state.yaw = ((((v + 180) % 360) + 360) % 360) - 180;
    state.customCuts = false;
    onParamsChanged({ remodel: true });
    viewer.frame();
  });
  $('optimize-yaw').addEventListener('click', optimizeYaw);

  $('preview-btn').addEventListener('click', () => {
    clearTimeout(previewTimer);
    runPreview();
  });
  $('auto-preview').addEventListener('change', () => schedulePreview());
  $('export-btn').addEventListener('click', () => startExport());
  $('buy-pass').addEventListener('click', () => startExport(true));
  $('dl-zip').addEventListener('click', () => download('zip'));
  $('dl-3mf').addEventListener('click', () => download('3mf'));
  $('new-export').addEventListener('click', () => {
    state.job = null;
    $('ready-box').hidden = true;
    history.replaceState(null, '', location.pathname);
    if (!state.model) ($('file-input') as HTMLInputElement).click();
    updateExportUI();
  });

  $('explode').addEventListener('input', () => viewer.setExplode(num('explode')));
  $('show-planes').addEventListener('change', () => viewer.setOptions({ planes: ($('show-planes') as HTMLInputElement).checked }));
  $('show-bed').addEventListener('change', () => {
    viewer.setOptions({ bed: ($('show-bed') as HTMLInputElement).checked });
    viewer.frame();
  });
  $('recenter').addEventListener('click', () => viewer.frame());

  const tip = $('tooltip');
  viewer.onHover = (id, x, y) => {
    document.querySelectorAll('#parts-body tr').forEach((tr) => tr.classList.toggle('active', (tr as HTMLElement).dataset.id === id));
    const part = id ? state.preview?.parts.find((p) => p.id === id) : null;
    if (!part) {
      tip.hidden = true;
      return;
    }
    tip.hidden = false;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
    tip.innerHTML = `<strong>${part.id}</strong> · ${part.printSize.map((v) => Math.round(v)).join(' × ')} mm<br>${(part.volume / 1000).toFixed(0)} cm³ · ${part.fits ? '✓' : '✗'}`;
  };

  onLangChange(() => {
    syncInputs();
    setCheck(state.check);
    updatePreviewButton();
    if (state.preview && paramsKey() === state.previewKey) showPreview(state.preview);
    if (state.job?.paid) showReady(state.job);
    refreshHealth();
  });
}

function refreshEstimate() {
  syncInputs();
  if (state.preview && paramsKey() === state.previewKey) {
    renderEstimate();
    renderPartsTable(state.preview);
  }
}

/** Tries free rotations around Z (on a vertex sample) and keeps the one needing the fewest parts. */
function optimizeYaw() {
  if (!state.model) return;
  const soup = state.model.soup;
  const n = soup.length / 3;
  const stride = Math.max(1, Math.floor(n / 60000));
  const q = quarterTurnMatrix(state.rotation);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  let zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < n; i += stride) {
    const x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
    xs.push(q[0] * x + q[1] * y + q[2] * z);
    ys.push(q[3] * x + q[4] * y + q[5] * z);
    const Z = q[6] * x + q[7] * y + q[8] * z;
    zs.push(Z);
    if (Z < zMin) zMin = Z;
    if (Z > zMax) zMax = Z;
  }
  // Tilted cut planes: measure the extents along their axes (the inverse of their rotation).
  const tilt = activeTilt();
  const g = tilt ? planesMatrix(tilt) : null;
  const sc = scale();
  const eff = effectiveBed(state.bed, state.margin, state.connector);
  const countAt = (deg: number) => {
    const r = (deg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = zMin, z1 = zMax;
    if (g) (z0 = Infinity), (z1 = -Infinity);
    for (let k = 0; k < xs.length; k++) {
      let X = c * xs[k] - sn * ys[k], Y = sn * xs[k] + c * ys[k];
      if (g) {
        const Z = zs[k];
        const tx = g[0] * X + g[3] * Y + g[6] * Z, ty = g[1] * X + g[4] * Y + g[7] * Z, tz = g[2] * X + g[5] * Y + g[8] * Z;
        X = tx;
        Y = ty;
        if (tz < z0) z0 = tz;
        if (tz > z1) z1 = tz;
      }
      if (X < x0) x0 = X;
      if (X > x1) x1 = X;
      if (Y < y0) y0 = Y;
      if (Y > y1) y1 = Y;
    }
    const grid = autoGrid([(x1 - x0) * sc, (y1 - y0) * sc, (z1 - z0) * sc], eff, state.orient);
    return { count: grid[0] * grid[1] * grid[2], area: (x1 - x0) * (y1 - y0) };
  };
  const current = countAt(state.yaw);
  let best = { deg: state.yaw, ...current };
  // Fewest parts first; among equals, the most compact footprint (usually the model's own axes).
  for (let deg = 0; deg < 90; deg += 0.5) {
    const c = countAt(deg);
    if (c.count < best.count || (c.count === best.count && c.count < current.count && c.area < best.area - 1e-6)) best = { deg, ...c };
  }
  const hint = $('yaw-hint');
  hint.hidden = false;
  if (best.count >= current.count) {
    hint.textContent = t('size.optimal');
    return;
  }
  state.yaw = best.deg;
  state.customCuts = false;
  onParamsChanged({ remodel: true });
  viewer.frame();
  hint.textContent = t('size.optimized', { deg: best.deg, from: current.count, to: best.count });
}

async function main() {
  loadSettings();
  applyUrlPresets();
  applyI18n();
  bindLangToggle();
  viewer = new Viewer($('viewer'));
  bind();
  syncInputs();
  await initApi();
  track('visit');
  await refreshHealth();
  setInterval(refreshHealth, 30_000);
  onAuthChange(() => refreshMe());
  try {
    await initAccount(!!state.health?.authEnabled);
  } catch (e) {
    console.warn('accounts unavailable', e);
  }
  await refreshMe();
  await resumeFromUrl();
  await importFigure();
  await importToolJob();
  await importRemoteModel();
}

/** Printer pages link to /app.html?printer=<id>; the toolbox links the natural-joint split with ?mode=natural. */
function applyUrlPresets() {
  const q = new URLSearchParams(location.search);
  const p = PRINTERS.find((x) => x.id === q.get('printer'));
  if (p) {
    state.printer = p.id;
    state.bed = [...p.bed] as Vec3;
  }
  if (q.get('mode') === 'natural') state.mode = 'natural';
}

function syncCutMode() {
  document.querySelectorAll<HTMLButtonElement>('#cut-mode button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === state.mode)));
  $('grid-controls').hidden = state.mode === 'natural';
  $('natural-help').hidden = state.mode !== 'natural';
}

/** Hosts whose open-access scans the collection page links to the editor with ?model=<url>&name=<label>. */
const MODEL_HOSTS = ['api.smk.dk'];

/** Opens a public-domain museum scan straight from the museum's server (CORS-open), ready to split. */
async function importRemoteModel() {
  const q = new URLSearchParams(location.search);
  const raw = q.get('model');
  if (!raw) return;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || !MODEL_HOSTS.includes(url.hostname)) return;
  const name = (q.get('name') || url.pathname.split('/').pop() || 'model').replace(/[^\w.-]+/g, '_').slice(0, 60);
  try {
    showNotice(t('import3d.loading'), 'info');
    setModelLoading(true);
    const r = await fetch(url.href);
    if (!r.ok) throw new Error('http ' + r.status);
    const ext = /\.(stl|obj|glb|3mf)$/i.exec(url.pathname)?.[1]?.toLowerCase() ?? 'stl';
    await openFile(new File([await r.arrayBuffer()], `${name}.${ext}`));
    showNotice(null);
    // ?h=<mm>: the work's real height from the museum record (scans come in arbitrary units)
    const h = Number(q.get('h'));
    if (h > 0 && h < 20000 && state.model) {
      setVal('size-z', h);
      $('size-z').dispatchEvent(new Event('change'));
    }
  } catch {
    setModelLoading(false);
    showNotice(t('err.network'));
  }
}

/** Opens a figure made with the image → 3D tool (?image3d=<job id>), ready to split. */
async function importFigure() {
  const id = new URLSearchParams(location.search).get('image3d');
  if (!id) return;
  if (state.health?.authEnabled && !isSignedIn() && !(await requireSignIn())) return;
  try {
    showNotice(t('import3d.loading'), 'info');
    const [job, data] = await Promise.all([api.image3dJob(id), api.image3dFile(id, 'stl')]);
    await openFile(new File([data], `${job.name}.stl`, { type: 'model/stl' }));
    showNotice(null);
  } catch (e) {
    showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
  }
}

/** Opens the STL of a server-side tool job (?tooljob=<id>&file=scan.stl&name=<label>), e.g. a photo scan, ready to split. */
async function importToolJob() {
  const q = new URLSearchParams(location.search);
  const id = q.get('tooljob');
  const file = q.get('file') || 'scan.stl';
  if (!id || !/^[\w-]{16}$/.test(id) || !/^[\w-]+\.stl$/.test(file)) return;
  if (state.health?.authEnabled && !isSignedIn() && !(await requireSignIn())) return;
  const name = (q.get('name') || file.replace(/\.stl$/, '')).replace(/[^\w.-]+/g, '_').slice(0, 60);
  try {
    showNotice(t('import3d.loading'), 'info');
    const data = await api.toolJobFile(id, file);
    await openFile(new File([data], `${name}.stl`, { type: 'model/stl' }));
    showNotice(null);
  } catch (e) {
    showNotice(t('err.' + (e instanceof ApiError ? e.code : 'network')));
  }
}

main();
