// Optional plugins: APIs of other sites that run inside this server and share its GPU and CPU queues. `.env` PLUGINS
// lists their ESM bundles (absolute paths, comma-separated); each exports
//   mount(router, host) → { name, origins?, webhookKinds?, webhook? }
// Their routes go on `pluginRouter`, mounted before the /api 404 handler. A plugin that fails to load is logged and
// skipped: SplitSTL keeps running without it. Plugins get Express, the queues, the Python tool runner, a few helpers
// and only the settings listed in `hostConfig` (never the Stripe, Resend or other keys of SplitSTL).
import express, { type Router } from 'express';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config } from './config';
import { cpuQueue, gpuQueue, runTool } from './tasks';

type Log = (...a: unknown[]) => void;

/** Helpers of index.ts handed to plugins. */
export interface PluginDeps {
  log: Log;
  rateLimited: (key: string, perHour: number, windowMs?: number) => boolean;
  isAllowedOrigin: (origin: string) => boolean;
  isOwner: (uid: string, email?: string) => boolean;
  engineAvailable: () => Promise<boolean>;
  imageType: (b: Buffer) => 'png' | 'jpg' | 'webp' | null;
  imageSize: (b: Buffer, ext: 'png' | 'jpg' | 'webp') => [number, number] | null;
}

interface Plugin {
  name: string;
  /** Browser origins of the plugin's site, added to the API's CORS list. */
  origins?: string[];
  /** Stripe Checkout `metadata.kind` values the plugin owns. */
  webhookKinds?: string[];
  webhook?: (kind: string, session: unknown) => Promise<void>;
}

export const pluginRouter: Router = express.Router();
const loaded: Plugin[] = [];
let logger: Log = console.log;

const hostConfig = () => ({
  dataDir: config.dataDir,
  authEnabled: config.authEnabled,
  comfyUrl: config.comfyUrl,
  image3dPython: config.image3dPython,
  image3dScript: config.image3dScript,
  image3dEngineDir: config.image3dEngineDir,
  image3dMinFreeMb: config.image3dMinFreeMb,
  image3dTimeoutMin: config.image3dTimeoutMin,
  alertEmail: config.alertEmail,
  stripeApiBase: config.stripeApiBase,
});

export async function loadPlugins(deps: PluginDeps) {
  logger = deps.log;
  for (const file of config.plugins) {
    try {
      if (!existsSync(file)) throw new Error('file not found');
      const mod = (await import(pathToFileURL(file).href)) as { mount?: (router: Router, host: unknown) => Plugin | Promise<Plugin> };
      if (typeof mod.mount !== 'function') throw new Error('no mount() export');
      const p = await mod.mount(pluginRouter, { express, config: hostConfig(), gpuQueue, cpuQueue, runTool, ...deps });
      for (const o of p.origins ?? []) if (!config.allowedOrigins.includes(o)) config.allowedOrigins.push(o);
      loaded.push(p);
      deps.log(`[plugins] ${p.name} loaded (${file})`);
    } catch (e) {
      deps.log(`[plugins] ${file} not loaded:`, e instanceof Error ? e.message : e);
    }
  }
}

/** Stripe webhook events whose `metadata.kind` belongs to a plugin. Returns false when no plugin owns the kind. */
export function pluginWebhook(kind: string, session: unknown): boolean {
  const p = loaded.find((x) => x.webhookKinds?.includes(kind));
  if (!p?.webhook) return false;
  p.webhook(kind, session).catch((e) => logger(`[stripe] ${p.name} webhook error`, e instanceof Error ? e.message : e));
  return true;
}

export const pluginNames = () => loaded.map((p) => p.name);
