// Server-side tool jobs on the page: create, follow the shared GPU/CPU queue ("2 jobs before yours, about 3 min"),
// download the results. Every GPU or heavy CPU tool page uses this.
import { api, ApiError, type ToolJobView } from '../api';
import { t } from '../i18n';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "About 4 min" / "under a minute". */
export function etaText(sec: number): string {
  if (sec < 60) return t('jobs.etaSoon');
  return t('jobs.eta', { n: Math.round(sec / 60) });
}

/** One line for the progress area: queue position, then the tool's own stage. */
export function jobLine(v: ToolJobView): string {
  if (v.status === 'queued' && v.position > 0) return `${t(v.position === 1 ? 'jobs.queued.one' : 'jobs.queued', { n: v.position })} · ${etaText(v.etaSec)}`;
  if (v.status === 'queued') return t('jobs.starting');
  if (v.status === 'running') {
    const stage = t(`jobs.stage.${v.stage}`);
    return `${stage.startsWith('jobs.stage.') ? t('jobs.working') : stage} · ${Math.round(v.fraction * 100)} %${v.etaSec ? ` · ${etaText(v.etaSec)}` : ''}`;
  }
  if (v.status === 'error') return t('err.' + (v.error ?? 'tool_failed'));
  return t('jobs.done');
}

/** Polls a job until it ends; `onUpdate` gets every state. Resolves with the final view (done or error). */
export async function followJob(id: string, onUpdate: (v: ToolJobView) => void, signal?: AbortSignal): Promise<ToolJobView> {
  let delay = 1500, misses = 0;
  for (;;) {
    if (signal?.aborted) throw new ApiError('canceled');
    try {
      const v = await api.toolJob(id);
      misses = 0;
      onUpdate(v);
      if (v.status === 'done' || v.status === 'error') return v;
      // Long waits in the queue: poll less often.
      delay = v.status === 'queued' && v.position > 2 ? 5000 : 1500;
    } catch (e) {
      if (++misses > 20) throw e;
      delay = 4000;
    }
    await sleep(delay);
  }
}

/** Creates a job and follows it to the end. */
export async function runJob(tool: string, body: Blob | null, params: Record<string, unknown>, onUpdate: (v: ToolJobView) => void, name = '', signal?: AbortSignal): Promise<ToolJobView> {
  const created = await api.toolJobCreate(tool, body, params, name);
  onUpdate(created);
  return followJob(created.id, onUpdate, signal);
}

/** Downloads a result file and offers it to the browser. */
export async function saveJobFile(v: ToolJobView, name: string, as: string) {
  const buf = await api.toolJobFile(v.id, name);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf]));
  a.download = as;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
