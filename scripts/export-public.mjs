// Public copy of SplitSTL (AGPL-3.0-or-later, https://github.com/MartinBuessler/splitstl), made from HEAD.
//   node scripts/export-public.mjs [target]     default target E:\SplitSTL\public\splitstl (a git repo, remote = the public one)
// Takes the committed files only, drops the internal notes, puts docs/public-README.md in place of the working README,
// blanks the operator's e-mail and business line in code defaults (generic patterns, so this file spells no address),
// then fails if a secret, a home-folder path, a .env file, a file over 50 MB or an e-mail address outside the legal
// notice is left. It never commits or pushes: review `git status` in the target, then commit and push from there.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.resolve(process.argv[2] || String.raw`E:\SplitSTL\public\splitstl`);
const git = (args, opts = {}) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts });

/** Internal notes that stay private: working guide, history, strategy, operations of the reference machine. */
const PRIVATE = ['CLAUDE.md', 'README.md', 'docs/PROGRESS.md', 'docs/STRATEGY.md', 'docs/TOOLBOX-PLAN.md', 'docs/OPERATIONS.md'];
/** The only files that may carry the operator's own contact: the legal notice and the about page (public on the site). */
const LEGAL = new Set(['legal.html', 'about.html', 'en/about.html', 'de/about.html', 'scripts/content/about.mjs', 'scripts/content-pages.ts']);
const MAIL_OK = /@(example\.(com|org|net|test)|[a-z0-9-]+\.test|splitstl\.com|grid\.space)$/i;

if (path.resolve(target) === path.resolve(ROOT)) throw new Error('target is the working repo');
if (git(['status', '--porcelain', '--untracked-files=no']).trim()) console.warn('warning: uncommitted changes are not exported (HEAD only)');

// 1. Empty the target except its .git, then write HEAD's files into it through a throwaway index.
fs.mkdirSync(target, { recursive: true });
if (!fs.existsSync(path.join(target, '.git'))) execFileSync('git', ['init', '-b', 'main'], { cwd: target, stdio: 'inherit' });
for (const e of fs.readdirSync(target)) if (e !== '.git') fs.rmSync(path.join(target, e), { recursive: true, force: true });
const index = path.join(os.tmpdir(), `splitstl-export-${process.pid}.index`);
const env = { ...process.env, GIT_INDEX_FILE: index };
try {
  git(['read-tree', 'HEAD'], { env });
  git([`--work-tree=${target}`, 'checkout-index', '--all', '--force'], { env });
} finally {
  fs.rmSync(index, { force: true });
}
const head = git(['rev-parse', '--short', 'HEAD']).trim();

// 2. Private notes out, public README in.
for (const f of PRIVATE) fs.rmSync(path.join(target, f), { force: true });
fs.renameSync(path.join(target, 'docs/public-README.md'), path.join(target, 'README.md'));

// 3. Code defaults that name the operator (each pattern must still match: if one stops matching, look at the code).
const edit = (f, pairs) => {
  const file = path.join(target, f);
  let s = fs.readFileSync(file, 'utf8');
  for (const [re, to, label] of pairs) {
    if (!re.test(s)) throw new Error(`${f}: no match for ${label}`);
    re.lastIndex = 0;
    s = s.replace(re, to);
  }
  fs.writeFileSync(file, s);
};
edit('server/config.ts', [
  [/adminEmails: \(env\.ADMIN_EMAILS \|\| '[^']*'\)/, "adminEmails: (env.ADMIN_EMAILS || '')", 'ADMIN_EMAILS default'],
  [/seller: env\.SELLER_LINE \|\| '[^']*'/, "seller: env.SELLER_LINE || 'Set SELLER_LINE: business name, address, registration number, contact e-mail'", 'SELLER_LINE default'],
  [/alertEmail: env\.ALERT_EMAIL \|\| \(env\.ADMIN_EMAILS \|\| '[^']*'\)/, "alertEmail: env.ALERT_EMAIL || (env.ADMIN_EMAILS || '')", 'ALERT_EMAIL default'],
  [/,\s*'C:\\\\Users\\\\[^']*'/g, '', 'home-folder engine paths'],
]);
edit('gpu/image3d.py', [[/,\s*Path\(r"C:\\{1}Users\\[^"]*"\)/g, '', 'home-folder engine paths']]);
edit('.env.example', [[/^ADMIN_EMAILS=.*$/m, 'ADMIN_EMAILS=', 'ADMIN_EMAILS value']]);
// Firebase web config: public by design (every visitor's browser gets it), but a fork must use its own project.
const fb = (name) => `(import.meta.env.${name} as string | undefined) || ''`;
edit('src/client/firebase.ts', [
  [/^\/\/ Public web config:.*$/m, '// Firebase web config of your own project, from Vite env variables (VITE_FIREBASE_*, see .env.example).', 'config comment'],
  [/apiKey: '[^']*'/, `apiKey: ${fb('VITE_FIREBASE_API_KEY')}`, 'apiKey'],
  [/(authDomain: \(import\.meta\.env\.VITE_AUTH_DOMAIN as string \| undefined\) \|\| )'[^']*'/, "$1''", 'authDomain default'],
  [/projectId: '[^']*'/, `projectId: ${fb('VITE_FIREBASE_PROJECT_ID')}`, 'projectId'],
  [/appId: '[^']*'/, `appId: ${fb('VITE_FIREBASE_APP_ID')}`, 'appId'],
  [/messagingSenderId: '[^']*'/, `messagingSenderId: ${fb('VITE_FIREBASE_SENDER_ID')}`, 'messagingSenderId'],
]);
fs.appendFileSync(
  path.join(target, '.env.example'),
  '\n# Firebase web config of your own project (only with AUTH_ENABLED=true; read by the browser build)\n' +
    'VITE_FIREBASE_API_KEY=\nVITE_FIREBASE_PROJECT_ID=\nVITE_FIREBASE_APP_ID=\nVITE_FIREBASE_SENDER_ID=\nVITE_AUTH_DOMAIN=\n',
);

// 4. Leak checks over every file.
const SECRETS = [
  /\b[sr]k_(live|test)_[A-Za-z0-9]{10,}/, // Stripe keys
  /\bwhsec_[A-Za-z0-9]{10,}/, // Stripe webhook secret
  /\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{10,}/, // Resend key
  /\bgh[pousr]_[A-Za-z0-9]{30,}/, // GitHub token
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJhIjoi[A-Za-z0-9+/=]{40,}/, // Cloudflare tunnel token
  /\bAIza[0-9A-Za-z_-]{35}/, // Google API key (the Firebase web key is blanked above)
];
const HOME = /\b[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}/i;
// The operator's other projects (built from pieces, so the public copy never names them).
const NAMES = new RegExp([['face', 'the', 'wind'].join(''), ['face', 'the', 'wind'].join('-'), ['bike', 'cap'].join('-')].join('|'), 'i');
const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const problems = [];
let files = 0;
let bytes = 0;
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { walk(full); continue; }
    const rel = path.relative(target, full).split(path.sep).join('/');
    const size = fs.statSync(full).size;
    files++;
    bytes += size;
    if (size > 50 * 1024 * 1024) problems.push(`${rel}: ${(size / 1048576).toFixed(0)} MB (GitHub limit)`);
    if (/^\.env($|\.(?!example$))/.test(e.name)) problems.push(`${rel}: environment file`);
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    const text = buf.toString('utf8');
    for (const re of SECRETS) if (re.test(text)) problems.push(`${rel}: looks like a secret (${re.source.slice(0, 24)}…)`);
    if (HOME.test(text)) problems.push(`${rel}: home-folder path`);
    if (NAMES.test(text)) problems.push(`${rel}: names another project`);
    for (const m of new Set(text.match(MAIL) || [])) {
      if (MAIL_OK.test(m) || /\.(png|jpe?g|webp|svg|js|css|woff2?)$/i.test(m)) continue;
      if (!LEGAL.has(rel)) problems.push(`${rel}: e-mail address outside the legal notice`);
    }
  }
};
walk(target);

const status = execFileSync('git', ['status', '--short'], { cwd: target, encoding: 'utf8' }).trim();
console.log(`exported ${head}: ${files} files, ${(bytes / 1048576).toFixed(1)} MB, ${status ? status.split('\n').length : 0} changed paths in ${target}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s), do not publish:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`checks passed. Next: cd "${target}" && git add -A && git commit -m "Release from ${head}" && git push`);
