// Runs the SplitSTL backend on this PC and publishes it to the internet:
//  1. starts the API server (restarted if it crashes),
//  2. opens a Cloudflare quick tunnel to it and reads the public URL,
//  3. writes dist/config.json with that URL and redeploys Firebase Hosting when it changed,
//  4. watches the tunnel and reopens it if it stops answering.
// Usage: node scripts/launch.mjs   (build first with: npm run build)
// One launcher at a time (a lock port), so the scheduled task can try every 5 minutes and only starts one when none
// runs (scripts/install-autostart.ps1). stop-backend.cmd leaves data/launcher.stopped: no start until start-backend.cmd.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
if (existsSync('.env')) process.loadEnvFile('.env');

const PORT = Number(process.env.PORT || 8787);
const PROJECT = process.env.FIREBASE_PROJECT || 'splitstl-app';
const CLOUDFLARED = process.env.CLOUDFLARED || join(root, 'tools', 'cloudflared', 'cloudflared.exe');
// Named tunnel (fixed address such as https://api.splitstl.com): set both in .env. Otherwise a quick tunnel is used.
const TUNNEL_TOKEN = process.env.CLOUDFLARE_TUNNEL_TOKEN || '';
const FIXED_URL = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
const logDir = join(root, 'data', 'logs');
mkdirSync(logDir, { recursive: true });

function log(scope, msg) {
  const line = `${new Date().toISOString()} [${scope}] ${msg}`;
  console.log(line);
  appendFileSync(join(logDir, 'launcher.log'), line + '\n');
}

// ---------- one launcher at a time ----------
const LOCK_PORT = Number(process.env.LAUNCHER_LOCK_PORT || 8786);
const STOPPED = join(root, 'data', 'launcher.stopped');
if (existsSync(STOPPED) && !process.argv.includes('--force')) {
  console.log('SplitSTL backend stopped on purpose (data/launcher.stopped): run start-backend.cmd to start it.');
  process.exit(0);
}
const lock = createServer();
const locked = await new Promise((ok) => {
  lock.once('error', () => ok(false));
  lock.listen(LOCK_PORT, '127.0.0.1', () => ok(true));
});
if (!locked) {
  console.log(`another SplitSTL launcher is running (lock port ${LOCK_PORT} in use)`);
  process.exit(0);
}

/** Pid of the process listening on a local port (Windows), or 0. */
function listener(port) {
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    const m = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(':' + port) && c[3] === 'LISTENING');
    return m ? Number(m[4]) : 0;
  } catch {
    return 0;
  }
}
/** Command line of a process (Windows), '' when unknown. */
function commandLine(pid) {
  try {
    return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return '';
  }
}

function pipe(child, file) {
  const write = (d) => appendFileSync(join(logDir, file), d);
  child.stdout?.on('data', write);
  child.stderr?.on('data', write);
}

// ---------- API server ----------
let server = null;
function startServer() {
  if (!existsSync('dist-server/server/index.mjs')) {
    log('server', 'dist-server missing: run "npm run build" first');
    process.exit(1);
  }
  // An API left behind by a launcher that died still holds the port: ours (dist-server), so stop it and start afresh.
  const holder = listener(PORT);
  if (holder) {
    const cmd = commandLine(holder);
    if (/dist-server.server.index\.mjs/.test(cmd)) {
      log('server', `stopping an orphan API (pid ${holder}) on port ${PORT}`);
      try {
        process.kill(holder);
      } catch {
        /* gone */
      }
    } else {
      log('server', `port ${PORT} is held by another program (pid ${holder}: ${cmd.slice(0, 120)}); retrying in 30 s`);
      setTimeout(startServer, 30_000);
      return;
    }
  }
  // Re-read .env on every (re)start so edits apply after a simple API restart.
  const fileEnv = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
  server = spawn(process.execPath, ['dist-server/server/index.mjs'], { cwd: root, env: { ...process.env, ...fileEnv }, windowsHide: true });
  pipe(server, 'server.log');
  log('server', `started (pid ${server.pid}) on port ${PORT}`);
  server.on('exit', (code) => {
    log('server', `exited with code ${code}; restarting in 3 s`);
    setTimeout(startServer, 3000);
  });
}

// ---------- tunnel ----------
let tunnel = null;
let publicUrl = null;
let failures = 0;

function startTunnel() {
  publicUrl = null;
  const named = Boolean(TUNNEL_TOKEN && FIXED_URL);
  const args = named
    ? ['tunnel', '--no-autoupdate', 'run', '--token', TUNNEL_TOKEN]
    : ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`];
  tunnel = spawn(CLOUDFLARED, args, { windowsHide: true });
  log('tunnel', `cloudflared started (pid ${tunnel.pid}, ${named ? 'named tunnel -> ' + FIXED_URL : 'quick tunnel'})`);
  if (named) {
    publicUrl = FIXED_URL;
    publish(FIXED_URL).catch((e) => log('deploy', `failed: ${e.message}`));
  }
  const onData = (d) => {
    const text = String(d);
    appendFileSync(join(logDir, 'tunnel.log'), text);
    const m = named ? null : /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(text);
    if (m && !publicUrl) {
      publicUrl = m[0];
      log('tunnel', `public URL ${publicUrl}`);
      publish(publicUrl).catch((e) => log('deploy', `failed: ${e.message}`));
    }
  };
  tunnel.stdout.on('data', onData);
  tunnel.stderr.on('data', onData);
  tunnel.on('exit', (code) => {
    log('tunnel', `cloudflared exited with code ${code}; reopening in 5 s`);
    setTimeout(startTunnel, 5000);
  });
}

async function healthy(url) {
  try {
    const r = await fetch(url + '/api/health', { signal: AbortSignal.timeout(8000) });
    return r.ok;
  } catch {
    return false;
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, shell: process.platform === 'win32', windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(out.slice(-1500)))));
  });
}

// The Firebase CLI: from PATH, else npm's global folder (a task started at boot may run without the logon PATH).
const npmFirebase = join(process.env.APPDATA || '', 'npm', 'firebase.cmd');
const FIREBASE = process.env.FIREBASE_BIN || (process.platform === 'win32' && existsSync(npmFirebase) ? `"${npmFirebase}"` : 'firebase');

let deploying = Promise.resolve();
async function publish(url) {
  // Wait until the new hostname answers before pointing the website at it.
  for (let i = 0; i < 30 && !(await healthy(url)); i++) await new Promise((r) => setTimeout(r, 2000));
  const configPath = join(root, 'dist', 'config.json');
  writeFileSync(configPath, JSON.stringify({ apiBase: url }) + '\n');
  deploying = deploying.then(async () => {
    if ((await liveApiBase()) === url) {
      log('deploy', 'website already points to this URL');
      return;
    }
    log('deploy', `deploying Firebase Hosting (${PROJECT}) with apiBase=${url}`);
    await run(FIREBASE, ['deploy', '--only', 'hosting', '--project', PROJECT, '--non-interactive']);
    writeFileSync(join(root, 'data', 'deployed-api.txt'), url);
    log('deploy', `done: https://${PROJECT}.web.app now uses ${url}`);
  });
  return deploying;
}

async function liveApiBase() {
  try {
    const r = await fetch(`https://${PROJECT}.web.app/config.json`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return r.ok ? (await r.json()).apiBase : null;
  } catch {
    return null;
  }
}

// ---------- watchdog ----------
setInterval(async () => {
  if (!publicUrl) return;
  if (await healthy(publicUrl)) {
    failures = 0;
    return;
  }
  failures++;
  log('watchdog', `tunnel health check failed (${failures})`);
  if (failures >= 3 && tunnel) {
    failures = 0;
    log('watchdog', 'restarting tunnel');
    tunnel.kill();
  }
}, 60_000);

// ---------- ComfyUI (image → 3D engine) ----------
// Started here only when it is installed and not already running (it may have been started by hand).
const COMFY_DIR = process.env.COMFY_DIR || 'E:\\PortraitChessCNC\\ComfyUI';
const COMFY_PY = process.env.IMAGE3D_PYTHON || 'E:\\PortraitChessCNC\\venv311\\Scripts\\python.exe';
let comfy = null;
async function comfyUp() {
  try {
    return (await fetch('http://127.0.0.1:8188/system_stats', { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}
async function startComfy() {
  if (process.env.IMAGE3D_ENABLED === 'false' || !existsSync(COMFY_PY) || !existsSync(join(COMFY_DIR, 'main.py'))) return;
  if (await comfyUp()) return log('comfy', 'already running on :8188');
  comfy = spawn(COMFY_PY, ['main.py', '--listen', '127.0.0.1', '--port', '8188', '--disable-auto-launch'], { cwd: COMFY_DIR, windowsHide: true });
  pipe(comfy, 'comfyui.log');
  log('comfy', `started (pid ${comfy.pid})`);
  comfy.on('exit', (code) => {
    log('comfy', `exited with code ${code}; restarting in 30 s`);
    comfy = null;
    setTimeout(startComfy, 30_000);
  });
}

function shutdown() {
  log('launcher', 'stopping');
  server?.removeAllListeners('exit');
  tunnel?.removeAllListeners('exit');
  comfy?.removeAllListeners('exit');
  server?.kill();
  tunnel?.kill();
  comfy?.kill();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown); // console window closed
process.on('uncaughtException', (e) => log('launcher', `error: ${e?.stack || e}`));
process.on('unhandledRejection', (e) => log('launcher', `error: ${e?.stack || e}`));

log('launcher', `SplitSTL backend launcher in ${root}`);
startServer();
startTunnel();
startComfy().catch((e) => log('comfy', `not started: ${e.message}`));
