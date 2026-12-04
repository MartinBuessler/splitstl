// Parametric parts (build123d on the server, CPU queue): enclosures, hinges, bolts and nuts, knobs, standoffs,
// brackets, cable clips. The form is built from the generators' schema. Free STL; STEP and 3MF with Pro.
import { $, download, initToolPage, notice, requirePro, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { jobLine, runJob } from './jobs';
import { api, ApiError, type ToolJobView } from '../api';
import { requireSignIn } from '../account';
import { parseSTL } from '../../shared/stl';
import schemaJson from './cad-schema.json';

interface Opt { value: string; label: string }
interface Param {
  key: string; type: 'number' | 'integer' | 'boolean' | 'enum' | 'list'; label: string; default: unknown;
  min?: number; max?: number; step?: number; unit?: string; help?: string; options?: Opt[];
  visible_if?: Record<string, unknown>; item?: Param[]; max_items?: number;
}
interface Generator { kind: string; label: string; description: string; params: Param[] }
const schema = schemaJson as unknown as { generators: Generator[] };

const viewer = new MiniViewer($('stage'));
let gen = schema.generators[0];
let values: Record<string, unknown> = {};
let last: ToolJobView | null = null;

/** Translated text when the dictionary has one, else the schema's English. */
const tr = (key: string, fallback: string) => {
  const s = t(key);
  return s === key ? fallback : s;
};
const label = (p: Param) => tr(`cad.p.${gen.kind}.${p.key}`, p.label);
const optLabel = (p: Param, o: Opt) => tr(`cad.o.${gen.kind}.${p.key}.${o.value}`, o.label);
/** Options that need Pro (the rest of the form stays free). */
const PRO_OPTIONS: Record<string, (v: Record<string, unknown>) => boolean> = {
  enclosure: (v) => v.lid_type === 'snap' || v.pcb_mounts === true || ((v.cutouts as unknown[]) ?? []).length > 2,
  thread: (v) => v.pitch === 'fine' || v.hand === 'left',
  standoff: (v) => v.hole === 'thread' || Number(v.count) > 4,
};

function renderPicker() {
  $('gen-list').innerHTML = schema.generators
    .map((g) => `<button type="button" class="gen-btn" data-kind="${g.kind}" aria-pressed="${g.kind === gen.kind}"><strong>${tr(`cad.k.${g.kind}`, g.label)}</strong></button>`)
    .join('');
  $('gen-desc').textContent = tr(`cad.d.${gen.kind}`, gen.description);
  $('gen-list').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => select(b.dataset.kind!)));
}

function visible(p: Param) {
  if (!p.visible_if) return true;
  return Object.entries(p.visible_if).every(([k, v]) => (Array.isArray(v) ? v.includes(values[k]) : values[k] === v));
}

function field(p: Param): string {
  const v = values[p.key];
  const unit = p.unit && p.unit !== 'count' ? `<em>${p.unit}</em>` : '';
  if (p.type === 'boolean') return `<label class="check"><input type="checkbox" data-key="${p.key}" ${v ? 'checked' : ''} /><span>${label(p)}</span></label>`;
  if (p.type === 'enum')
    return `<label class="field"><span>${label(p)}</span><select data-key="${p.key}">${(p.options ?? []).map((o) => `<option value="${o.value}" ${o.value === v ? 'selected' : ''}>${optLabel(p, o)}</option>`).join('')}</select></label>`;
  if (p.type === 'list') return listField(p);
  return `<label class="field"><span>${label(p)}</span><div class="input-unit"><input type="number" data-key="${p.key}" value="${v}" min="${p.min ?? ''}" max="${p.max ?? ''}" step="${p.step ?? (p.type === 'integer' ? 1 : 'any')}" />${unit}</div></label>`;
}

/** Enclosure cut-outs: one row per hole (shape, offset, height, size). */
function listField(p: Param): string {
  const rows = (values[p.key] as Record<string, unknown>[]) ?? [];
  const item = p.item ?? [];
  const shape = item.find((i) => i.key === 'shape');
  return `<div class="field cad-list"><span>${label(p)}</span>${rows
    .map((r, i) => `<div class="cad-row" data-row="${i}">
      <select data-list="${p.key}" data-i="${i}" data-sub="shape">${(shape?.options ?? []).map((o) => `<option value="${o.value}" ${o.value === r.shape ? 'selected' : ''}>${tr(`cad.o.${gen.kind}.cutout.${o.value}`, o.label)}</option>`).join('')}</select>
      ${['x', 'z', 'w', 'h'].map((k) => `<input type="number" step="0.5" data-list="${p.key}" data-i="${i}" data-sub="${k}" value="${r[k] ?? 0}" title="${tr(`cad.cut.${k}`, item.find((x) => x.key === k)?.label ?? k)}" placeholder="${k}" />`).join('')}
      <button type="button" class="link-btn" data-remove="${i}">×</button></div>`)
    .join('')}<button type="button" class="btn btn-sm" id="cut-add" ${rows.length >= (p.max_items ?? 8) ? 'disabled' : ''}>${t('pp.addCut')}</button><p class="hint">${t('pp.cutHint')}</p></div>`;
}

function renderForm() {
  $('cad-form').innerHTML = gen.params.filter(visible).map(field).join('');
  const form = $('cad-form');
  form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]').forEach((el) =>
    el.addEventListener('change', () => {
      const p = gen.params.find((x) => x.key === el.dataset.key)!;
      values[p.key] = p.type === 'boolean' ? (el as HTMLInputElement).checked : p.type === 'enum' ? el.value : Number(el.value);
      // Shown/hidden fields depend on other values.
      if (gen.params.some((x) => x.visible_if && p.key in x.visible_if)) renderForm();
    }),
  );
  form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-list]').forEach((el) =>
    el.addEventListener('change', () => {
      const rows = values[el.dataset.list!] as Record<string, unknown>[];
      rows[Number(el.dataset.i)][el.dataset.sub!] = el.dataset.sub === 'shape' ? el.value : Number(el.value);
    }),
  );
  form.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach((b) =>
    b.addEventListener('click', () => {
      (values.cutouts as unknown[]).splice(Number(b.dataset.remove), 1);
      renderForm();
    }),
  );
  form.querySelector('#cut-add')?.addEventListener('click', () => {
    (values.cutouts as unknown[]).push({ shape: 'round', x: 0, z: 10, w: 0, h: 0 });
    renderForm();
  });
}

function select(kind: string) {
  gen = schema.generators.find((g) => g.kind === kind) ?? schema.generators[0];
  values = Object.fromEntries(gen.params.map((p) => [p.key, structuredClone(p.default)]));
  last = null;
  $('result').hidden = true;
  renderPicker();
  renderForm();
}

async function generate() {
  notice($('msg'), null);
  const formats = ['stl', ...(['step', '3mf'].filter((f) => ($(`fmt-${f}`) as HTMLInputElement).checked))];
  const pro = formats.length > 1 || (PRO_OPTIONS[gen.kind]?.(values) ?? false);
  if (pro && !(await requirePro('parts'))) return;
  const btn = $('generate') as HTMLButtonElement;
  btn.disabled = true;
  $('progress').hidden = false;
  $('result').hidden = true;
  const line = $('progress-text');
  const params = { kind: gen.kind, params: values, formats };
  try {
    const go = () => runJob('cad', null, params, (v) => (line.textContent = jobLine(v)));
    const v = await go().catch(async (e) => {
      if (e instanceof ApiError && e.code === 'login_required' && (await requireSignIn())) return go();
      throw e;
    });
    if (v.status !== 'done') throw new ApiError(v.error ?? 'tool_failed');
    last = v;
    const stl = v.files.find((f) => f.endsWith('.stl'));
    if (stl) {
      const buf = await api.toolJobFile(v.id, stl);
      viewer.show([{ soup: parseSTL(buf), color: '#3b5f8f' }], true);
      $('empty').hidden = true;
    }
    const r = v.result ?? {};
    const bbox = (r.bbox as number[] | undefined)?.map((x) => Math.round(x)).join(' × ');
    $('badge').hidden = !bbox;
    $('badge').textContent = bbox ? `${bbox} mm` : '';
    const notes = (r.notes as string[] | undefined) ?? [];
    $('notes').innerHTML = notes.map((n) => `<li>${n}</li>`).join('');
    $('notes').hidden = !notes.length;
    $('downloads').innerHTML = v.files.map((f) => `<button type="button" class="btn ${f.endsWith('.stl') ? 'btn-primary' : ''}" data-file="${f}">${f.split('.').pop()!.toUpperCase()}</button>`).join('');
    $('downloads').querySelectorAll<HTMLButtonElement>('[data-file]').forEach((b) =>
      b.addEventListener('click', async () => download(await api.toolJobFile(v.id, b.dataset.file!), b.dataset.file!)),
    );
    $('result').hidden = false;
    trackUse('parts');
  } catch (e) {
    notice($('msg'), t('err.' + (e instanceof ApiError ? e.code : 'network')));
  } finally {
    btn.disabled = false;
    $('progress').hidden = true;
  }
}

$('generate').addEventListener('click', () => void generate());
for (const f of ['step', '3mf'])
  $(`fmt-${f}`).addEventListener('change', async () => {
    const el = $(`fmt-${f}`) as HTMLInputElement;
    if (el.checked && !(await requirePro('parts'))) el.checked = false;
  });
void last;
select(new URLSearchParams(location.search).get('kind') ?? 'enclosure');
initToolPage('parts', () => {
  renderPicker();
  renderForm();
});
