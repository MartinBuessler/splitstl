// Heavy files (the depth model, WebAssembly engines, home figure videos, example meshes) come from the backend PC
// through its tunnel (/cdn/ on the API host, server/cdn.ts), so Firebase Hosting only serves the pages and stays
// under its monthly transfer quota. When the PC is off they come from the site itself, as before.
import { apiBase, initApi } from './api';

let probe: Promise<string> | null = null;

/** '' (same origin) or the backend's file prefix, e.g. https://x.trycloudflare.com/cdn . */
export function cdnBase(): Promise<string> {
  probe ??= (async () => {
    await initApi();
    const api = apiBase();
    if (!/^https?:\/\//.test(api) || new URL(api).origin === location.origin) return '';
    try {
      const r = await fetch(api + '/cdn/ping', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      return r.ok && (await r.json()).ok === true ? api + '/cdn' : '';
    } catch {
      return '';
    }
  })();
  return probe;
}

/** Absolute URL of a site file (path from the site root, or a URL Vite resolved) on the backend, or on the site. */
export async function cdnUrl(path: string): Promise<string> {
  const u = new URL(path, location.href);
  if (u.origin !== location.origin) return u.href;
  const base = await cdnBase();
  return base ? base + u.pathname : u.href;
}

/** fetch() of a site file from the backend, falling back to the site when the backend fails. */
export async function cdnFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = await cdnUrl(path);
  const local = new URL(path, location.href).href;
  if (url === local) return fetch(local, init);
  try {
    const r = await fetch(url, init);
    if (r.ok) return r;
  } catch {
    /* tunnel gone: the site's own copy */
  }
  return fetch(local, init);
}
