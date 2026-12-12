// Tells Bing, Yandex, Seznam, Naver… (IndexNow; Bing also feeds ChatGPT search) which pages of the live site exist
// or changed. Google does not take part: for Google, the sitemap in Search Console.
//   node scripts/indexnow.mjs              every URL of the live sitemap
//   node scripts/indexnow.mjs <url>…       only these URLs
// The key is the file public/<key>.txt (served at the site root, it proves we own the host). Sends public URLs only.
import { readdirSync, readFileSync } from 'node:fs';

const SITE = (process.env.SITE_URL || 'https://splitstl.com').replace(/\/+$/, '');
const keyFile = readdirSync('public').find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) throw new Error('no IndexNow key file public/<32 hex>.txt');
const key = readFileSync(`public/${keyFile}`, 'utf8').trim();

const live = await fetch(`${SITE}/${keyFile}`);
if (!live.ok || (await live.text()).trim() !== key) throw new Error(`${SITE}/${keyFile} is not live yet: deploy the site first`);

let urls = process.argv.slice(2);
if (!urls.length) {
  const xml = await (await fetch(`${SITE}/sitemap.xml`)).text();
  urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}
urls = [...new Set(urls)].filter((u) => u.startsWith(SITE + '/'));
const r = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation: `${SITE}/${keyFile}`, urlList: urls }),
});
console.log(`IndexNow: ${urls.length} URLs → HTTP ${r.status} ${r.status === 200 || r.status === 202 ? '(accepted)' : await r.text()}`);
if (!(r.status === 200 || r.status === 202)) process.exit(1);
