// OpenSCAD customizer: pick a sample or drop a .scad (with its local includes), set its Customizer parameters in a
// form built from the file (tabs, sliders, drop-downs…), render with the official OpenSCAD WebAssembly build in a
// worker (Manifold backend), preview, download STL or 3MF, or the .scad with the new values. Everything runs in the
// browser and is free. Presets are kept in this browser's localStorage under `splitstl.openscad.presets`.
import { $, download, fmt, initToolPage, notice, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import type { RenderJob, WorkerMsg } from './openscad-worker';
import { cdnBase } from '../cdn';
import { OPENSCAD_SOURCE, OPENSCAD_VERSION, SCAD_SAMPLES, type SampleId } from '../../shared/openscad';
import {
  bakeValues,
  fromParamSet,
  libraryOf,
  paramSetValue,
  parseScadParams,
  scadIncludes,
  scadLiteral,
  stripComments,
  usesText,
  type ScadParam,
  type ScadValue,
} from '../../shared/scad-params';
import { parseSTL } from '../../shared/stl';
import { measureSoup, meshHealth, writeModel } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
const enc = new TextEncoder(), dec = new TextDecoder();
const PRESETS_KEY = 'splitstl.openscad.presets';
const MAX_BYTES = 64 * 1024 * 1024;

interface Model {
  files: Map<string, Uint8Array>;
  main: string;
  name: string;
  sample: SampleId | null;
  /** The sample's own parameters, to translate its captions while the visitor hasn't rewritten them. */
  original: ScadParam[];
}
let model: Model | null = null;
let params: ScadParam[] = [];
let values: Record<string, ScadValue> = {};
let result: { stl: Uint8Array; soup: Float32Array; size: [number, number, number] } | null = null;
let reframe = true;
const closedGroups = new Set<string>();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const auto = () => ($('auto') as HTMLInputElement).checked;
const source = () => (model ? dec.decode(model.files.get(model.main)) : '');

// ---------- translated captions of our samples (a visitor's own file is shown as written) ----------
const tr = (key: string, fallback: string) => {
  const s = t(key);
  return s === key ? fallback : s;
};
const orig = (p: ScadParam) => model?.original.find((o) => o.name === p.name);
const paramLabel = (p: ScadParam) => {
  const o = orig(p);
  return o && o.caption === p.caption ? tr(`tos.p.${model!.sample}.${p.name}`, p.caption ?? p.name) : p.caption ?? p.name;
};
const groupLabel = (g: string) => (model?.original.some((o) => o.group === g) ? tr(`tos.g.${model.sample}.${slug(g)}`, g) : g);
const optLabel = (p: ScadParam, value: ScadValue, name: string) => {
  const o = orig(p)?.options?.find((x) => x.value === value && x.name === name);
  return o ? tr(`tos.o.${model!.sample}.${p.name}.${value}`, name) : name;
};

// ---------- the form ----------
const same = (a: ScadValue, b: ScadValue) => scadLiteral(a) === scadLiteral(b);

function field(p: ScadParam, i: number): string {
  const v = values[p.name];
  const id = `osp-${i}`;
  const label = `<span class="os-label"><span>${esc(paramLabel(p))}</span><code>${esc(p.name)}</code></span>`;
  const data = `data-p="${esc(p.name)}"`;
  if (p.type === 'boolean') return `<label class="check os-check"><input type="checkbox" ${data} ${v ? 'checked' : ''} />${label}</label>`;
  if (p.options)
    return `<label class="field">${label}<select ${data}>${p.options
      .map((o, k) => `<option value="${k}" ${same(o.value, v) ? 'selected' : ''}>${esc(optLabel(p, o.value, o.name))}</option>`)
      .join('')}</select></label>`;
  if (p.type === 'string')
    return `<label class="field">${label}<div class="input-unit"><input type="text" ${data} value="${esc(v as string)}" ${p.maxLength ? `maxlength="${p.maxLength}"` : ''} /></div></label>`;
  const range = p.min !== undefined && p.max !== undefined;
  const step = range || p.explicitStep ? p.step : 'any';
  const lim = range ? `min="${p.min}" max="${p.max}"` : '';
  if (Array.isArray(v))
    return `<div class="field">${label}<div class="os-vec" style="--n:${v.length}">${v
      .map((x, k) => `<div class="input-unit"><input type="number" ${data} data-i="${k}" value="${x}" ${lim} step="${step}" aria-label="${esc(p.name)}[${k}]" /></div>`)
      .join('')}</div></div>`;
  if (range)
    return `<div class="field">${label}<div class="os-range"><input type="range" ${data} id="${id}" value="${v}" ${lim} step="${step}" aria-label="${esc(paramLabel(p))}" /><div class="input-unit"><input type="number" ${data} value="${v}" ${lim} step="${step}" aria-label="${esc(p.name)}" /></div></div></div>`;
  return `<label class="field">${label}<div class="input-unit"><input type="number" ${data} value="${v}" step="${step}" /></div></label>`;
}

function renderForm() {
  const box = $('params');
  $('params-title').hidden = !params.length;
  $('reset').hidden = !params.length;
  if (!params.length) {
    box.innerHTML = model ? `<p class="hint">${esc(t('tos.noParams'))}</p>` : '';
    return;
  }
  // "Global" first: OpenSCAD shows its parameters on every tab.
  const groups = [...new Set(params.map((p) => p.group))].sort((a, b) => Number(b === 'Global') - Number(a === 'Global'));
  box.innerHTML = groups
    .map(
      (g) =>
        `<details class="os-group" data-group="${esc(g)}" ${closedGroups.has(g) ? '' : 'open'}><summary>${esc(groupLabel(g))}</summary><div class="os-fields">${params
          .map((p, i) => (p.group === g ? field(p, i) : ''))
          .join('')}</div></details>`,
    )
    .join('');
  box.querySelectorAll<HTMLDetailsElement>('details').forEach((d) =>
    d.addEventListener('toggle', () => (d.open ? closedGroups.delete(d.dataset.group!) : closedGroups.add(d.dataset.group!))),
  );
}

function onInput(e: Event) {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const name = el.dataset.p;
  const p = params.find((x) => x.name === name);
  if (!p) return;
  if (p.type === 'boolean') values[p.name] = (el as HTMLInputElement).checked;
  else if (p.options) values[p.name] = p.options[Number(el.value)].value;
  else if (p.type === 'string') values[p.name] = el.value;
  else {
    const n = parseFloat(el.value.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    if (Array.isArray(values[p.name])) {
      const v = [...(values[p.name] as number[])];
      v[Number(el.dataset.i)] = n;
      values[p.name] = v;
    } else {
      values[p.name] = n;
      // keep the slider and its number box together
      $('params').querySelectorAll<HTMLInputElement>(`input[data-p="${CSS.escape(p.name)}"]`).forEach((x) => x !== el && (x.value = String(n)));
    }
  }
  ($('preset') as HTMLSelectElement).value = '';
  $('preset-del').hidden = true;
  changed();
}

let timer = 0;
/** A value changed: render again shortly (auto) or show that the preview is out of date. */
function changed(delay = 450) {
  $('render').classList.toggle('stale', !!result);
  clearTimeout(timer);
  timer = 0;
  if (auto()) {
    document.documentElement.dataset.osPending = '1';
    timer = window.setTimeout(() => void runRender(), delay);
  }
}

// ---------- the model ----------
function setModel(m: Model) {
  model = m;
  result = null;
  reframe = true;
  closedGroups.clear();
  const src = source();
  params = parseScadParams(src);
  values = Object.fromEntries(params.map((p) => [p.name, p.initial]));
  ($('code') as HTMLTextAreaElement).value = src;
  const extra = new Set(m.files.values()).size - 1; // (an include alias shares its file's bytes)
  $('file-name').textContent = extra > 0 ? t('tos.withFiles', { file: m.main, n: extra }) : m.main;
  document.querySelectorAll<HTMLButtonElement>('#samples button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sample === m.sample)));
  ($('download') as HTMLButtonElement).disabled = true;
  ($('dl-scad') as HTMLButtonElement).disabled = false;
  $('results').hidden = true;
  $('split-it').hidden = true;
  notice($('msg'), null);
  notice($('render-msg'), null);
  notice($('preset-msg'), null);
  // A new model: the old preview goes until the new one is rendered.
  viewer.show([], false);
  $('empty').hidden = false;
  $('badge').hidden = true;
  renderForm();
  renderPresets();
  checkIncludes();
  // A slow render of the previous model doesn't hold the new one up.
  cancel();
  void runRender();
}

/** The visitor rewrote the code: read the parameters again, keeping the values of those still there. */
function codeEdited() {
  if (!model) return;
  const src = ($('code') as HTMLTextAreaElement).value;
  model.files.set(model.main, enc.encode(src));
  const old = values;
  params = parseScadParams(src);
  values = Object.fromEntries(
    params.map((p) => {
      const v = old[p.name];
      const fits = v !== undefined && typeof v === typeof p.initial && Array.isArray(v) === Array.isArray(p.initial) && (!Array.isArray(v) || v.length === (p.initial as number[]).length);
      return [p.name, fits ? v : p.initial];
    }),
  );
  renderForm();
  checkIncludes();
  changed(900);
}

/** Includes that are not among the dropped files: a library we don't bundle (BOSL2, MCAD…) or a missing local file. */
function checkIncludes() {
  if (!model) return;
  const libs = new Set<string>(), missing = new Set<string>();
  for (const [path, data] of model.files) {
    if (!/\.scad$/i.test(path)) continue;
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
    for (const inc of scadIncludes(dec.decode(data))) {
      if (model.files.has(inc) || model.files.has(dir + inc)) continue;
      const lib = libraryOf(inc);
      if (lib) libs.add(lib);
      else missing.add(inc);
    }
  }
  const parts = [];
  if (libs.size) parts.push(t('tos.lib', { lib: [...libs].join(', ') }));
  if (missing.size) parts.push(t('tos.missing', { files: [...missing].join(', ') }));
  notice($('lib-note'), parts.length ? parts.join(' ') : null);
}

async function loadSample(id: SampleId) {
  const s = SCAD_SAMPLES.find((x) => x.id === id)!;
  try {
    const r = await fetch(`/scad-samples/${s.file}`);
    if (!r.ok) throw new Error('http ' + r.status);
    const text = await r.text();
    setModel({ files: new Map([[s.file, enc.encode(text)]]), main: s.file, name: s.file.replace(/\.scad$/, ''), sample: id, original: parseScadParams(text) });
  } catch {
    notice($('msg'), t('tools.error'));
  }
}

const safeName = (n: string) => n.replace(/[\\/:*?"<>|]+/g, '_');

async function openFiles(list: File[]) {
  notice($('msg'), null);
  const scads = list.filter((f) => /\.scad$/i.test(f.name));
  const jsons = list.filter((f) => /\.json$/i.test(f.name));
  if (!scads.length) {
    if (jsons.length && model) return importPresets(jsons);
    return notice($('msg'), t('tos.err.noScad'));
  }
  if (list.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return notice($('msg'), t('tos.err.tooBig'));
  const files = new Map<string, Uint8Array>();
  for (const f of list) files.set(safeName(f.name), new Uint8Array(await f.arrayBuffer()));
  const texts = scads.map((f) => [safeName(f.name), dec.decode(files.get(safeName(f.name)))] as const);
  // The main file is the .scad that the others don't include (the one with parameters if there are several).
  const included = new Set(texts.flatMap(([, s]) => scadIncludes(s).map((p) => p.split('/').pop()!)));
  const tops = texts.filter(([n]) => !included.has(n));
  const pool = tops.length ? tops : texts;
  const main = (pool.find(([, s]) => parseScadParams(s).length) ?? pool[0])[0];
  // include <lib/gear.scad> with a dropped gear.scad: put it there too.
  for (const [, s] of texts)
    for (const p of scadIncludes(s)) {
      if (files.has(p) || p.includes('..') || p.startsWith('/')) continue;
      const same = files.get(p.split('/').pop()!);
      if (same) files.set(p, same);
    }
  setModel({ files, main, name: main.replace(/\.scad$/i, ''), sample: null, original: [] });
  if (jsons.length) await importPresets(jsons);
}

// ---------- rendering (worker) ----------
let worker: Worker | null = null;
let jobs = 0, seq = 0;
let running: { id: number; finish: (state: 'ok' | 'error' | 'stopped') => void } | null = null;
let renders = 0;
let pending = false;
let tick = 0;

function getWorker(): Worker {
  // A fresh worker now and then gives the memory of old renders back.
  if (!worker || jobs >= 25) {
    worker?.terminate();
    worker = new Worker(new URL('./openscad-worker.ts', import.meta.url), { type: 'module', name: 'openscad' });
    jobs = 0;
  }
  jobs++;
  return worker;
}

function busy(on: boolean) {
  $('progress').hidden = !on;
  $('stop').hidden = !on;
  ($('render') as HTMLButtonElement).disabled = on;
  if (on) $('badge').hidden = false;
  if (!on) clearInterval(tick);
}

function status(text: string, frac: number | null) {
  $('progress-text').textContent = text;
  const bar = $('bar');
  bar.parentElement!.classList.toggle('os-busy', frac === null);
  bar.style.width = frac === null ? '' : `${Math.max(2, Math.round(frac * 100))}%`;
  $('badge').textContent = text;
}

const LOG_NOISE = /^Could not initialize localization/;
function log(text: string) {
  if (LOG_NOISE.test(text)) return;
  const pre = $('console');
  const cls = /^(ERROR|Parser error)|^\s*ERROR:/.test(text) ? 'err' : /^WARNING|^DEPRECATED/.test(text) ? 'warn' : /^ECHO/.test(text) ? 'echo' : '';
  const line = document.createElement('span');
  if (cls) line.className = cls;
  line.textContent = text + '\n';
  pre.appendChild(line);
  if (pre.childNodes.length > 600) pre.firstChild?.remove();
  pre.scrollTop = pre.scrollHeight;
}

async function runRender() {
  if (!model) return;
  clearTimeout(timer);
  timer = 0;
  if (running) {
    pending = true;
    return;
  }
  // Busy until this render and any queued one are done (read by the tests).
  document.documentElement.dataset.osPending = '1';
  const id = ++seq;
  const w = getWorker();
  const defs = params.filter((p) => !same(values[p.name], p.initial)).flatMap((p) => ['-D', `${p.name}=${scadLiteral(values[p.name])}`]);
  const sources = [...model.files].filter(([n]) => /\.scad$/i.test(n)).map(([, d]) => dec.decode(d));
  const job: RenderJob = {
    id,
    files: [...model.files].map(([path, data]) => ({ path, data })),
    main: model.main,
    args: defs,
    fontText: sources.some(usesText) ? sources.map(stripComments).join('\n') + '\n' + defs.join(' ') : null,
    base: await cdnBase(),
  };
  $('console').textContent = '';
  log(`openscad ${model.main} ${defs.filter((d) => d !== '-D').map((d) => `-D ${d}`).join(' ')}`.trim());
  notice($('render-msg'), null);
  $('render').classList.remove('stale');
  busy(true);
  status(t('tos.starting'), null);
  const errors: string[] = [];
  await new Promise<void>((resolve) => {
    const started = performance.now();
    let stage = 'start';
    // The page's state for tests and the screen: renders done and how the last one ended.
    const finish = (state: 'ok' | 'error' | 'stopped') => {
      running = null;
      clearInterval(tick);
      document.documentElement.dataset.osState = state;
      document.documentElement.dataset.osRenders = String(++renders);
      resolve();
    };
    running = { id, finish };
    tick = window.setInterval(() => {
      if (stage === 'running') status(t('tos.running', { s: fmt((performance.now() - started) / 1000, 0) }), null);
    }, 500);
    w.onmessage = (e: MessageEvent<WorkerMsg>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'load') status(t('tos.loading', { mb: fmt(m.loaded / 1e6, 1), total: fmt(m.total / 1e6, 0) }), m.loaded / m.total);
      else if (m.type === 'stage') {
        stage = m.stage;
        status(m.stage === 'fonts' ? t('tos.fonts') : t('tos.running', { s: 0 }), null);
      } else if (m.type === 'log') {
        log(m.text);
        if (/ERROR|Parser error/.test(m.text)) errors.push(m.text.trim());
      } else if (m.type === 'done') {
        const ok = m.code === 0 && m.stl ? showResult(new Uint8Array(m.stl), m.ms) : failed(errors);
        finish(ok ? 'ok' : 'error');
      } else if (m.type === 'fail') {
        worker?.terminate();
        worker = null;
        notice($('render-msg'), /memory|OOM|Aborted/i.test(m.error) ? t('tos.err.memory') : /engine_http|font_http|fetch|Failed to/i.test(m.error) ? t('tos.err.load') : t('tos.err.render', { msg: m.error }));
        log(m.error);
        finish('error');
      }
    };
    w.onerror = () => {
      worker?.terminate();
      worker = null;
      notice($('render-msg'), t('tos.err.load'));
      finish('error');
    };
    w.postMessage(job);
  });
  // A newer render already started (another model was opened during this one): it owns the progress now.
  if (running) return;
  busy(false);
  if (pending) {
    pending = false;
    void runRender();
  } else if (!timer) delete document.documentElement.dataset.osPending;
}

/** Ends the running render now (the worker and its OpenSCAD instance are dropped). */
function cancel(): boolean {
  if (!running) return false;
  worker?.terminate();
  worker = null;
  pending = false;
  running.finish('stopped');
  return true;
}

function stop() {
  if (!cancel()) return;
  notice($('render-msg'), t('tos.stopped'), 'info');
  log(t('tos.stopped'));
  $('badge').textContent = t('tos.stopped');
}

function failed(errors: string[]): false {
  const all = errors.join('\n');
  const msg = /top level object is empty/i.test(all)
    ? t('tos.err.empty')
    : /not a 3D object|top level object is a 2D/i.test(all)
      ? t('tos.err.2d')
      : t('tos.err.render', { msg: errors[0] ?? '?' });
  notice($('render-msg'), msg);
  ($('console-box') as HTMLDetailsElement).open = true;
  $('badge').textContent = t('tos.failed');
  return false;
}

function showResult(stl: Uint8Array, ms: number): boolean {
  let soup: Float32Array;
  try {
    soup = parseSTL(stl);
  } catch {
    return failed([]);
  }
  if (!soup.length) return failed(['empty']);
  const m = measureSoup(soup);
  const health = meshHealth(soup);
  const prev = result?.size;
  // Reframe the camera when the model changed, or when its size changed a lot.
  const far = !prev || m.size.some((v, i) => v > prev[i] * 1.3 || v < prev[i] / 1.3);
  result = { stl, soup, size: m.size };
  viewer.show([{ soup }], reframe || far);
  reframe = false;
  $('empty').hidden = true;
  $('badge').textContent = `${m.size.map((v) => fmt(v, 1)).join(' × ')} mm`;
  renderResults(ms, m.volume, m.triangles, health.watertight);
  ($('download') as HTMLButtonElement).disabled = false;
  $('split-it').hidden = false;
  return true;
}

let lastStats: [number, number, number, boolean] | null = null;
function renderResults(ms = lastStats?.[0] ?? 0, volume = lastStats?.[1] ?? 0, tris = lastStats?.[2] ?? 0, closed = lastStats?.[3] ?? false) {
  if (!result) return;
  lastStats = [ms, volume, tris, closed];
  const rows: [string, string][] = [
    [t('tos.res.size'), `${result.size.map((v) => fmt(v, 1)).join(' × ')} mm`],
    [t('tos.res.volume'), `${fmt(volume / 1000, 1)} cm³`],
    [t('tos.res.tris'), fmt(tris, 0)],
    [t('tos.res.closed'), closed ? t('tos.closed.yes') : t('tos.closed.no')],
    [t('tos.res.time'), ms < 1000 ? `${fmt(ms, 0)} ms` : `${fmt(ms / 1000, 1)} s`],
  ];
  $('results').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('results').hidden = false;
}

// ---------- presets (this browser only) ----------
type Store = Record<string, Record<string, Record<string, ScadValue>>>;
function readStore(): Store {
  try {
    const s = JSON.parse(localStorage.getItem(PRESETS_KEY) || '{}');
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}
function writeStore(s: Store) {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(s));
    return true;
  } catch {
    notice($('preset-msg'), t('tos.err.storage'));
    return false;
  }
}
/** Store keys come from file and preset names: keep them off the object prototype. */
const safeKey = (k: string) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? '_' + k : k);
const modelKey = () => safeKey(model!.main.split('/').pop()!);

function renderPresets(selected = '') {
  $('presets-box').hidden = !model || !params.length;
  if (!model) return;
  const sets = readStore()[modelKey()] ?? {};
  const names = Object.keys(sets).sort((a, b) => a.localeCompare(b));
  ($('preset') as HTMLSelectElement).innerHTML =
    `<option value="">${esc(t('tos.presetDefault'))}</option>` + names.map((n) => `<option value="${esc(n)}" ${n === selected ? 'selected' : ''}>${esc(n)}</option>`).join('');
  $('preset-del').hidden = !selected;
}

/** Values of a stored set, typed like the parameters (others keep their defaults). */
function applySet(set: Record<string, unknown>, fromJson = false) {
  values = Object.fromEntries(
    params.map((p) => {
      const raw = set[p.name];
      let v: ScadValue | undefined;
      if (raw !== undefined) v = fromJson ? fromParamSet(p, raw) : fromParamSet(p, typeof raw === 'string' ? raw : paramSetValue(raw as ScadValue));
      return [p.name, v ?? p.initial];
    }),
  );
}

function selectPreset() {
  const name = ($('preset') as HTMLSelectElement).value;
  $('preset-del').hidden = !name;
  if (!name) return;
  applySet(readStore()[modelKey()]?.[name] ?? {});
  renderForm();
  changed(0);
}

function resetValues() {
  values = Object.fromEntries(params.map((p) => [p.name, p.initial]));
  ($('preset') as HTMLSelectElement).value = '';
  $('preset-del').hidden = true;
  renderForm();
  changed(0);
}

function savePreset() {
  if (!model) return;
  const store = readStore();
  const sets = (store[modelKey()] ??= {});
  const name = safeKey(($('preset-name') as HTMLInputElement).value.trim().slice(0, 60) || t('tos.presetN', { n: Object.keys(sets).length + 1 }));
  sets[name] = { ...values };
  if (!writeStore(store)) return;
  ($('preset-name') as HTMLInputElement).value = '';
  renderPresets(name);
  notice($('preset-msg'), t('tos.presetSaved', { name }), 'ok');
}

function deletePreset() {
  const name = ($('preset') as HTMLSelectElement).value;
  if (!model || !name) return;
  const store = readStore();
  delete store[modelKey()]?.[name];
  if (store[modelKey()] && !Object.keys(store[modelKey()]).length) delete store[modelKey()];
  writeStore(store);
  renderPresets();
}

/** OpenSCAD's own parameter set file (model.json next to model.scad): the presets, or the current values. */
function exportPresets() {
  if (!model) return;
  const sets = readStore()[modelKey()] ?? {};
  const all = Object.keys(sets).length ? sets : { SplitSTL: values };
  const json = {
    parameterSets: Object.fromEntries(
      Object.entries(all).map(([n, set]) => [n, Object.fromEntries(params.filter((p) => set[p.name] !== undefined).map((p) => [p.name, paramSetValue(set[p.name])]))]),
    ),
    fileFormatVersion: '1',
  };
  download(enc.encode(JSON.stringify(json, null, 4) + '\n'), `${model.name}.json`, 'application/json');
}

async function importPresets(files: File[]) {
  if (!model) return;
  const store = readStore();
  const sets = (store[modelKey()] ??= {});
  let n = 0;
  for (const f of files) {
    try {
      const json = JSON.parse(await f.text()) as { parameterSets?: Record<string, Record<string, unknown>> };
      for (const [name, set] of Object.entries(json.parameterSets ?? {})) {
        const typed = Object.fromEntries(params.map((p) => [p.name, set[p.name] === undefined ? undefined : fromParamSet(p, set[p.name])]).filter(([, v]) => v !== undefined));
        if (!Object.keys(typed).length) continue;
        sets[safeKey(name.slice(0, 60))] = typed as Record<string, ScadValue>;
        n++;
      }
    } catch {
      /* not a parameter set */
    }
  }
  if (!n) return notice($('msg'), t('tos.err.noSets'));
  if (writeStore(store)) {
    renderPresets();
    notice($('msg'), t('tos.presetsImported', { n }), 'ok');
  }
}

// ---------- downloads ----------
$('download').addEventListener('click', () => {
  if (!result || !model) return;
  trackUse('openscad');
  const format = ($('format') as HTMLSelectElement).value;
  if (format === '3mf') download(writeModel('3mf', [{ name: model.name, soup: result.soup }], model.name), `${model.name}.3mf`, 'model/3mf');
  else download(result.stl, `${model.name}.stl`, 'model/stl');
});
$('dl-scad').addEventListener('click', () => {
  if (!model) return;
  download(enc.encode(bakeValues(source(), params, values)), model.main.split('/').pop()!, 'text/plain');
});

// ---------- wiring ----------
$('samples').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => void loadSample(b.dataset.sample as SampleId)));
const fileInput = $('file') as HTMLInputElement;
fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) void openFiles([...fileInput.files]);
  fileInput.value = '';
});
const drop = $('drop');
drop.addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('button, a, input')) fileInput.click();
});
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('drag');
});
drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('drag');
  if (e.dataTransfer?.files.length) void openFiles([...e.dataTransfer.files]);
});
$('params').addEventListener('input', onInput);
$('params').addEventListener('change', (e) => {
  if ((e.target as HTMLElement).tagName === 'SELECT' || (e.target as HTMLInputElement).type === 'checkbox') onInput(e);
});
$('render').addEventListener('click', () => void runRender());
$('stop').addEventListener('click', stop);
$('reset').addEventListener('click', resetValues);
$('auto').addEventListener('change', () => auto() && $('render').classList.contains('stale') && changed(0));
$('preset').addEventListener('change', selectPreset);
$('preset-save').addEventListener('click', savePreset);
$('preset-name').addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && savePreset());
$('preset-del').addEventListener('click', deletePreset);
$('preset-export').addEventListener('click', exportPresets);
let codeTimer = 0;
$('code').addEventListener('input', () => {
  clearTimeout(codeTimer);
  codeTimer = window.setTimeout(codeEdited, 500);
});

function renderTexts() {
  $('os-licence').innerHTML = t('tos.licence', { version: OPENSCAD_VERSION, src: OPENSCAD_SOURCE });
  renderForm();
  renderPresets(($('preset') as HTMLSelectElement).value);
  renderResults();
}

initToolPage('openscad', renderTexts);
renderTexts();
const first = new URLSearchParams(location.search).get('sample') as SampleId | null;
void loadSample(SCAD_SAMPLES.some((s) => s.id === first) ? first! : 'box');
