// "Upscale x4 (AI)" for the photo tools: small photos get sharper lithophanes and reliefs. Runs Real-ESRGAN on the
// server through the shared GPU queue; Pro (and Business) with a daily cap, one free upscale a day.
import { api, ApiError } from '../api';
import { openProDialog, requireSignIn } from '../account';
import { $, notice, t } from './common';
import { jobLine, runJob } from './jobs';

/** Long side under which the option is offered (a 150 mm lithophane at 0.1 mm per pixel needs ~1500 px). */
const SMALL = 1500;

export function initUpscale(o: { feature: 'lithophane' | 'relief'; faceSafe: boolean; onUpscaled: (file: File) => void | Promise<void> }) {
  const box = document.getElementById('upscale-box');
  if (!box) return { offer: (_f: File, _w: number, _h: number) => {} };
  box.innerHTML = `
    <p class="upscale-text" id="upscale-text"></p>
    <label class="check small"><input type="checkbox" id="upscale-face" ${o.faceSafe ? 'checked' : ''} /><span data-i18n="up.face"></span></label>
    <button type="button" class="btn btn-sm" id="upscale-go" data-i18n="up.go"></button>
    <p class="hint" id="upscale-progress" hidden></p>`;
  let file: File | null = null;
  let busy = false;

  $('upscale-go').addEventListener('click', async () => {
    if (!file || busy) return;
    busy = true;
    const btn = $('upscale-go') as HTMLButtonElement;
    btn.disabled = true;
    const line = $('upscale-progress');
    line.hidden = false;
    try {
      const params = { faceSafe: ($('upscale-face') as HTMLInputElement).checked, maxSide: 3072 };
      const go = () => runJob('upscale', file!, params, (s) => (line.textContent = jobLine(s)), file!.name);
      // An account is needed when accounts are on: ask only then, and try again once signed in.
      const v = await go().catch(async (e) => {
        if (e instanceof ApiError && e.code === 'login_required' && (await requireSignIn())) return go();
        throw e;
      });
      if (v.status !== 'done' || !v.files[0]) throw new ApiError(v.error || 'tool_failed');
      const buf = await api.toolJobFile(v.id, v.files[0]);
      const type = v.files[0].endsWith('.jpg') ? 'image/jpeg' : 'image/png';
      const name = file.name.replace(/\.\w+$/, '') + '_x4' + (type === 'image/jpeg' ? '.jpg' : '.png');
      const size = v.result?.out_size as number[] | undefined;
      line.textContent = t('up.done', { w: size?.[0] ?? '?', h: size?.[1] ?? '?' });
      box.dataset.done = '1';
      await o.onUpscaled(new File([buf], name, { type }));
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'network';
      line.hidden = true;
      if (code === 'upscale_pro') openProDialog(t('pro.why.upscale'));
      else notice($('msg'), t('err.' + code));
    } finally {
      busy = false;
      btn.disabled = false;
    }
  });

  return {
    /** Called with each new photo: shows the option for small photos only. */
    offer(f: File, w: number, h: number) {
      if (box.dataset.done === '1' && f.name.includes('_x4')) return;
      file = f;
      delete box.dataset.done;
      $('upscale-progress').hidden = true;
      $('upscale-text').textContent = t('up.text', { n: Math.max(w, h) });
      box.hidden = Math.max(w, h) >= SMALL;
    },
  };
}
