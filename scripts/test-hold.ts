// Image → 3D jobs while the engine is down (server/image3d.ts) and the end-of-job e-mails (server/notify.ts), with a
// fake ComfyUI that this script switches on and off and a tiny Node stand-in for gpu/image3d.py: no GPU, no network.
//   node scripts/run-ts.mjs scripts/test-hold.ts
// Checks: a job is held while ComfyUI is down and runs once it answers; position counts the jobs before it; a job held
// too long fails (engine_offline) and goes through onFail; an engine error during a run puts the job back on hold and
// it runs again; per-account and global caps count held jobs; the owner alert fires after the down delay; the e-mail
// rule (verified address, page closed or job held, once) and the FR/EN/DE texts.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DATA = resolve(process.env.DATA_DIR || 'E:/SplitSTL/tmp/data-test-hold');
rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });

// The stand-in worker: reads FAIL_ONCE (engine_offline once), then writes a tiny STL and the final JSON.
const stub = join(DATA, 'image3d-stub.mjs');
const failFlag = join(DATA, 'fail-once');
writeFileSync(
  stub,
  `import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out = process.argv[3];
if (existsSync(${JSON.stringify(failFlag)})) {
  rmSync(${JSON.stringify(failFlag)});
  console.log(JSON.stringify({ ok: false, error: 'engine_offline' }));
  process.exit(0);
}
console.log('PROGRESS 0.500 generating');
writeFileSync(join(out, 'figure.stl'), 'solid x\\nendsolid x\\n');
console.log(JSON.stringify({ ok: true, size_mm: [10, 10, 10], faces: 12, volume_cm3: 1, watertight: true }));
`,
);

// Fake ComfyUI health endpoint.
let comfyUp = false;
const comfy = createServer((_q, r) => {
  r.statusCode = comfyUp ? 200 : 503;
  r.end('{}');
});
await new Promise<void>((ok) => comfy.listen(0, '127.0.0.1', ok));
const port = (comfy.address() as { port: number }).port;

Object.assign(process.env, {
  DATA_DIR: DATA,
  AUTH_ENABLED: 'false',
  VRAM_GUARD: 'false',
  IMAGE3D_PYTHON: process.execPath,
  IMAGE3D_SCRIPT: stub,
  IMAGE3D_ENGINE_DIR: DATA,
  COMFY_HEALTH_URL: `http://127.0.0.1:${port}/system_stats`,
  IMAGE3D_CHECK_MS: '150',
  IMAGE3D_HOLD_HOURS: String(2.5 / 3600), // 2.5 s
  IMAGE3D_DOWN_ALERT_MIN: String(0.4 / 60), // 0.4 s
  IMAGE3D_MAX_HELD: '3',
  GPU_PER_USER: '2',
  PUBLIC_SITE_URL: 'https://splitstl.com',
});

// Imported after the environment is set (config.ts reads it once).
const { Image3dStore, engineState } = await import('../server/image3d');
const { endMail, readyMail, failedMail, workUrl } = await import('../server/notify');
type Job = import('../server/image3d').Image3dJob;

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(50);
  return cond();
}

const done: string[] = [], fails: string[] = [], alerts: number[] = [];
const store = new Image3dStore(
  (j) => done.push(j.id),
  (j) => fails.push(j.id),
);
store.onEngineDown = (held) => alerts.push(held);

const make = (uid: string, extra: Partial<Job> = {}) =>
  store.create(
    { uid, email: `${uid}@example.com`, emailOk: true, lang: 'fr', name: 'test', ext: 'png', sizeMm: 120, quality: 'standard', mode: 'figure', status: 'awaiting_payment', stage: 'awaiting_payment', fraction: 0, paid: true, paidVia: 'credits', priceCents: 0, ...extra },
    Buffer.alloc(600),
  );

// 1. Engine down: the job is held, shown in the queue, and runs once ComfyUI answers.
check((await engineState()) === 'down', 'engine state is "down" while ComfyUI does not answer');
const a = make('alice');
store.enqueue(a);
check(a.status === 'queued' && a.stage === 'waiting_engine' && store.heldCount() === 1, 'job held while the engine is down');
const view = store.publicView(a) as { waitingEngine?: boolean; emailNotify?: boolean; position: number };
check(view.waitingEngine === true && view.emailNotify === true && view.position === 0, 'public view: waitingEngine, emailNotify, position 0');
const b = make('bob');
store.enqueue(b);
check(store.position(b.id) === 1, 'second held job has one job before it');
check(await until(() => alerts.length > 0, 2000), 'owner alert after the down delay');
check(alerts[0] === 2, 'alert counts the 2 waiting jobs');
comfyUp = true;
check(await until(() => done.includes(a.id) && done.includes(b.id)), 'held jobs run once ComfyUI answers');
check(a.held === true && a.status === 'done', 'a held job stays marked held (its e-mail always goes out)');

// 2. Caps count held jobs.
comfyUp = false;
await sleep(400);
const c1 = make('carol'), c2 = make('carol');
store.enqueue(c1);
store.enqueue(c2);
check(store.canAccept('carol', false)?.code === 'user_queue_full', 'per-account cap counts held jobs');
const d1 = make('dave');
store.enqueue(d1);
check(store.canAccept('erin', false)?.code === 'queue_full', 'global cap of held jobs (IMAGE3D_MAX_HELD)');

// 3. Held too long: the job fails as engine_offline and goes through onFail.
check(await until(() => fails.includes(c1.id) && fails.includes(c2.id) && fails.includes(d1.id), 6000), 'jobs held past IMAGE3D_HOLD_HOURS fail');
check(c1.status === 'error' && c1.error === 'engine_offline' && store.heldCount() === 0, 'failed with engine_offline, hold list empty');

// 4. The engine disappears during a run: the job waits again and runs on the next try.
comfyUp = true;
await sleep(400);
writeFileSync(failFlag, '1');
const e = make('erin');
store.enqueue(e);
check(await until(() => done.includes(e.id), 6000), 'job hit by an engine error waits and then runs');
check(e.retries === 1 && !existsSync(failFlag), 'one retry recorded');

// 5. The e-mail rule.
const j = (x: Partial<Job>) => ({ id: 'abc', email: 'x@example.com', emailOk: true, lang: 'fr' as const, ...x });
check(endMail('ready', j({}), 'figure', 1000, 14) === null, 'no e-mail while the page is open');
check(endMail('ready', j({ held: true }), 'figure', 1000, 14) !== null, 'e-mail for a held job even with the page open');
check(endMail('ready', j({ emailOk: false }), 'figure', Infinity, 14) === null, 'no e-mail to an unverified address');
const once = j({});
check(endMail('ready', once, 'figure', Infinity, 14) !== null && endMail('ready', once, 'figure', Infinity, 14) === null, 'one e-mail per job');
const m = endMail('ready', j({ lang: 'de' }), 'text', Infinity, 14);
check(!!m && m.text.includes('https://splitstl.com/de/tools/text-to-3d.html?job=abc'), 'German link opens the job on the German page');
const fr = failedMail('gift', 'fr', 'credits', true);
check(fr.subject.includes('calculée') && fr.text.includes('crédits') && fr.text.includes('trop longtemps'), 'French failure text: agreement, credits, the wait');
const en = failedMail('figure', 'en', 'card', false);
check(en.text.includes('refund') && en.text.includes('https://splitstl.com/en/about.html'), 'English card failure says how to get the refund');
check(workUrl('scan', 'fr', 'zz') === 'https://splitstl.com/tools/photo-scan.html', 'scan link opens the scan page (its history shows the result)');
for (const lang of ['fr', 'en', 'de'] as const)
  for (const work of ['figure', 'gift', 'text', 'scan'] as const) {
    const r = readyMail(work, lang, 'id1', 14), f = failedMail(work, lang, 'free', false);
    if (/[{}]|undefined/.test(r.subject + r.text + f.subject + f.text)) check(false, `raw placeholder in ${lang}/${work}`);
  }
check(true, 'FR/EN/DE texts have no raw placeholder');

store.close();
comfy.close();
rmSync(DATA, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all PASS');
process.exit(failed ? 1 : 0);
