// Resin hollowing: a hollow shell with a uniform wall and drain holes, plus matching plugs (CPU queue on the server).
// Free once a day with the default settings; Pro: custom wall and holes, plugs, unlimited within fair use.
import { $, baseName, download, fmt, initToolPage, notice, num, onFile, requirePro, t, trackUse } from './common';
import { MiniViewer } from './mini-viewer';
import { manifold, toManifold, toSoup } from './manifold';
import { jobLine, runJob } from './jobs';
import { api, ApiError, type ToolJobView } from '../api';
import { requireSignIn } from '../account';
import { parseSTL } from '../../shared/stl';
import { measureSoup } from '../../shared/writers';

const viewer = new MiniViewer($('stage'));
let file: File | null = null;
let name = 'model';
let side: 'bottom' | 'top' | 'auto' = 'bottom';
let result: { job: ToolJobView; shell: Float32Array; plugs: Float32Array | null } | null = null;
const DEFAULTS = { wall: 2, holes: 2, holeD: 3, side: 'bottom' };

onFile($('file') as HTMLInputElement, $('drop'), async (f) => {
  notice($('msg'), null);
  if (!/\.(stl|obj|3mf|glb|ply)$/i.test(f.name)) return notice($('msg'), t('rh.badFile'));
  file = f;
  name = baseName(f.name);
  $('file-name').textContent = f.name;
  result = null;
  $('result').hidden = true;
  if (/\.stl$/i.test(f.name)) {
    try {
      const soup = parseSTL(await f.arrayBuffer());
      const m = measureSoup(soup);
      viewer.show([{ soup, color: '#9aa3ad' }], true);
      $('empty').hidden = true;
      $('badge').hidden = false;
      $('badge').textContent = `${m.size.map((v) => fmt(v, 0)).join(' × ')} mm`;
      $('model-info').textContent = t('rh.modelInfo', { v: fmt(m.volume / 1000, 1) });
    } catch {
      return notice($('msg'), t('rh.badFile'));
    }
  }
  ($('run') as HTMLButtonElement).disabled = false;
});

document.querySelectorAll<HTMLButtonElement>('#side button').forEach((b) =>
  b.addEventListener('click', () => {
    side = b.dataset.value as typeof side;
    document.querySelectorAll('#side button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  }),
);

/** Half of the shell, cut through its middle, so the cavity and the holes show; the cut face apart, to colour the wall. */
async function cutaway(shell: Float32Array): Promise<{ half: Float32Array; cap: Float32Array | null }> {
  try {
    const wasm = await manifold();
    const m = toManifold(wasm, shell);
    const box = m.boundingBox();
    const x0 = (box.min[0] + box.max[0]) / 2;
    const [, below] = m.splitByPlane([1, 0, 0], x0);
    const soup = toSoup(below);
    m.delete();
    below.delete();
    // Triangles lying in the cut plane form the cap: the wall's cross-section.
    const eps = 1e-3 * Math.max(1, box.max[0] - box.min[0]);
    const half: number[] = [], cap: number[] = [];
    for (let i = 0; i < soup.length; i += 9) {
      const flat = Math.abs(soup[i] - x0) < eps && Math.abs(soup[i + 3] - x0) < eps && Math.abs(soup[i + 6] - x0) < eps;
      (flat ? cap : half).push(...soup.subarray(i, i + 9));
    }
    return { half: new Float32Array(half), cap: cap.length ? new Float32Array(cap) : null };
  } catch {
    return { half: shell, cap: null };
  }
}

/** Camera looking into the cut face (+X), a little from the front and above. */
const CUT_VIEW: [number, number, number] = [1.4, -0.75, 0.6];

$('run').addEventListener('click', async () => {
  if (!file) return;
  notice($('msg'), null);
  const params = { wall: num('wall', 2), holes: Math.round(num('holes', 2)), holeD: num('hole-d', 3), side, plugs: ($('plugs') as HTMLInputElement).checked };
  const custom = params.wall !== DEFAULTS.wall || params.holes !== DEFAULTS.holes || params.holeD !== DEFAULTS.holeD || params.side !== DEFAULTS.side;
  if (custom && !(await requirePro('hollow'))) return;
  const btn = $('run') as HTMLButtonElement;
  btn.disabled = true;
  $('progress').hidden = false;
  const line = $('progress-text');
  try {
    const go = () => runJob('hollow', file!, params, (v) => (line.textContent = jobLine(v)), file!.name);
    const v = await go().catch(async (e) => {
      if (e instanceof ApiError && e.code === 'login_required' && (await requireSignIn())) return go();
      throw e;
    });
    if (v.status !== 'done') throw new ApiError(v.error ?? 'tool_failed');
    const shell = parseSTL(await api.toolJobFile(v.id, 'hollow.stl'));
    const plugs = v.files.includes('plugs.stl') ? parseSTL(await api.toolJobFile(v.id, 'plugs.stl')) : null;
    result = { job: v, shell, plugs };
    const cut = await cutaway(shell);
    viewer.show([{ soup: cut.half, color: '#3b5f8f' }, ...(cut.cap ? [{ soup: cut.cap, color: '#b0894f' }] : [])], true, CUT_VIEW);
    const r = v.result ?? {};
    const rows: [string, string][] = [
      [t('rh.saved'), `${fmt(Number(r.resin_saved_pct ?? 0), 0)} %`],
      [t('rh.before'), `${fmt(Number(r.volume_before_mm3 ?? 0) / 1000, 1)} cm³`],
      [t('rh.after'), `${fmt(Number(r.volume_after_mm3 ?? 0) / 1000, 1)} cm³`],
      [t('rh.wallOut'), `${fmt(Number(r.wall_mm ?? params.wall), 2)} mm`],
      [t('rh.holesOut'), String((r.holes as unknown[] | undefined)?.length ?? 0)],
    ];
    $('results').innerHTML = rows.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
    const warnings = (r.warnings as string[] | undefined) ?? [];
    $('rh-warn').innerHTML = warnings.map((w) => `<li>${w}</li>`).join('');
    $('rh-warn').hidden = !warnings.length;
    ($('dl-plugs') as HTMLButtonElement).hidden = !plugs;
    $('result').hidden = false;
    trackUse('hollow');
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network';
    if (code === 'hollow_pro') return void requirePro('hollow');
    notice($('msg'), t('err.' + code));
  } finally {
    btn.disabled = false;
    $('progress').hidden = true;
  }
});

$('dl-shell').addEventListener('click', async () => result && download(await api.toolJobFile(result.job.id, 'hollow.stl'), `${name}_hollow.stl`, 'model/stl'));
$('dl-plugs').addEventListener('click', async () => result?.plugs && download(await api.toolJobFile(result.job.id, 'plugs.stl'), `${name}_plugs.stl`, 'model/stl'));
$('show-whole').addEventListener('click', () => result && viewer.show([{ soup: result.shell, color: '#3b5f8f' }, ...(result.plugs ? [{ soup: result.plugs, color: '#b0894f' }] : [])], true));

initToolPage('hollow');
