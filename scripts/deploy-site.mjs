// Rebuilds the website and deploys it to Firebase Hosting, keeping the live API address.
// Usage: npm run deploy:site
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const project = process.env.FIREBASE_PROJECT || 'splitstl-app';

let apiBase = process.env.API_BASE || '';
if (!apiBase) {
  try {
    const r = await fetch(`https://${project}.web.app/config.json`, { cache: 'no-store' });
    if (r.ok) apiBase = (await r.json()).apiBase || '';
  } catch {
    /* fall back to the launcher's record */
  }
}
if (!apiBase && existsSync('data/deployed-api.txt')) apiBase = readFileSync('data/deployed-api.txt', 'utf8').trim();

// Generated pages first (tool pages, guides, printer pages), so the site never ships stale HTML.
execSync('npm run pages', { stdio: 'inherit' });
execSync('npx vite build', { stdio: 'inherit' });
writeFileSync('dist/config.json', JSON.stringify({ apiBase }) + '\n');
console.log(`config.json -> apiBase=${apiBase || '(same origin)'}`);
execSync(`firebase deploy --only hosting --project ${project} --non-interactive`, { stdio: 'inherit' });
