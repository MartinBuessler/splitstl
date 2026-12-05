import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_PRICING, type Pricing } from '../src/shared/pricing';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;

export type PaymentMode = 'stripe' | 'free' | 'demo';

function paymentMode(): PaymentMode {
  const m = (env.PAYMENT_MODE || '').toLowerCase();
  if (m === 'free' || m === 'demo' || m === 'stripe') return m;
  return env.STRIPE_SECRET_KEY ? 'stripe' : 'demo';
}

/** Prices in cents; every value can be overridden in .env. */
function pricing(): Omit<Pricing, 'launchRemaining'> {
  const n = (name: string, fallback: number) => (env[name] !== undefined && env[name] !== '' ? Number(env[name]) : fallback);
  const d = DEFAULT_PRICING;
  return {
    currency: (env.CURRENCY || d.currency).toLowerCase(),
    exportSmall: n('PRICE_EXPORT_SMALL', d.exportSmall),
    exportLarge: n('PRICE_EXPORT_LARGE', n('PRICE_EXPORT_SMALL', d.exportLarge)),
    smallMaxParts: n('SMALL_MAX_PARTS', d.smallMaxParts),
    pass30: n('PRICE_PASS30', d.pass30),
    year: n('PRICE_YEAR', d.year),
    pass30Launch: n('PRICE_PASS30_LAUNCH', d.pass30Launch),
    yearLaunch: n('PRICE_YEAR_LAUNCH', d.yearLaunch),
    freeFirstExport: env.FREE_FIRST_EXPORT !== 'false',
    fairUse: n('PASS_FAIR_USE', d.fairUse),
    reexportDays: n('REEXPORT_DAYS', d.reexportDays),
    proMonthly: n('PRICE_PRO_MONTHLY', d.proMonthly),
    proYearly: n('PRICE_PRO_YEARLY', d.proYearly),
    proCredits: n('PRO_CREDITS', d.proCredits),
    businessMonthly: n('PRICE_BUSINESS_MONTHLY', d.businessMonthly),
    businessCredits: n('BUSINESS_CREDITS', d.businessCredits),
    businessFairUse: n('BUSINESS_FAIR_USE', d.businessFairUse),
    businessAiPerDay: n('IMAGE3D_PER_DAY_BUSINESS', d.businessAiPerDay),
    businessRepairsPerDay: n('REPAIRS_PER_DAY_BUSINESS', d.businessRepairsPerDay),
    figureCredits: { standard: n('FIGURE_CREDITS_STANDARD', d.figureCredits.standard), quick: n('FIGURE_CREDITS_QUICK', d.figureCredits.quick) },
    premiumCredits: n('PREMIUM_CREDITS', d.premiumCredits),
    premiumPrice: n('PRICE_PREMIUM', d.premiumPrice),
    figurePrice: n('PRICE_FIGURE', d.figurePrice),
    scanCredits: n('SCAN_CREDITS', d.scanCredits),
    // "10:999,30:2499" = 10 credits for €9.99, 30 credits for €24.99
    packs: env.CREDIT_PACKS
      ? env.CREDIT_PACKS.split(',').map((p) => {
          const [credits, cents] = p.split(':').map(Number);
          return { credits, cents };
        })
      : d.packs,
  };
}

export const config = {
  port: Number(env.PORT || 8787),
  dataDir: resolve(env.DATA_DIR || 'data'),
  publicSiteUrl: env.PUBLIC_SITE_URL || 'http://localhost:5173',
  allowedOrigins: [
    'http://localhost:5173',
    'http://localhost:4173',
    'http://localhost:8787',
    // plugins add their sites' origins when they load (server/plugins.ts)
    ...(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  ],
  paymentMode: paymentMode(),
  stripeSecretKey: env.STRIPE_SECRET_KEY || '',
  /** Test only: point the Stripe SDK at stripe-mock, e.g. http://localhost:12111 */
  stripeApiBase: env.STRIPE_API_BASE || '',
  firebaseProjectId: env.FIREBASE_PROJECT || 'splitstl-app',
  /** User accounts (Firebase Authentication). Turn on once sign-in providers are enabled in the console. */
  authEnabled: env.AUTH_ENABLED === 'true',
  /** Require a signed-in account to export (previews stay anonymous). */
  requireLogin: env.AUTH_ENABLED === 'true' && env.REQUIRE_LOGIN !== 'false',
  stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
  /** Accounts allowed on the admin dashboard (verified email, comma-separated). */
  adminEmails: (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  /** Seller identity printed in order confirmations (README of paid exports). */
  seller: env.SELLER_LINE || 'Set SELLER_LINE: business name, address, registration number, contact e-mail',
  currency: (env.CURRENCY || 'eur').toLowerCase(),
  pricing: pricing(),
  /** Passes sold at launch price before the regular price applies. */
  launchLimit: Number(env.LAUNCH_LIMIT ?? 0),
  workers: Math.max(1, Number(env.SPLIT_WORKERS || 2)),
  maxUploadBytes: Number(env.MAX_UPLOAD_MB || 150) * 1024 * 1024,
  maxTriangles: Number(env.MAX_TRIANGLES || 4_000_000),
  gpuPython: env.GPU_PYTHON || resolve('gpu/.venv/Scripts/python.exe'),
  gpuScript: resolve('gpu/repair.py'),
  jobsPerHour: Number(env.JOBS_PER_HOUR || 30),
  repairsPerHour: Number(env.REPAIRS_PER_HOUR || 5),
  repairsPerDay: Number(env.REPAIRS_PER_DAY || 15),
  /** GPU repairs per day without a pass (paid mode only). */
  repairsFreePerDay: Number(env.REPAIRS_FREE_PER_DAY || 1),
  jobsPerDay: Number(env.JOBS_PER_DAY || 60),
  /** Export jobs waiting at most; beyond that new exports get "server busy". */
  maxQueue: Number(env.MAX_QUEUE || 20),
  unpaidTtlHours: Number(env.UNPAID_TTL_HOURS || 48),
  paidTtlDays: Number(env.PAID_TTL_DAYS || 14),
  staticDir: resolve(env.STATIC_DIR || 'dist'),
  /** Image → 3D: TRELLIS.2 through the local ComfyUI, run by the Portrait_CNC_IA_project engine. */
  image3dPython: env.IMAGE3D_PYTHON || 'E:\\PortraitChessCNC\\venv311\\Scripts\\python.exe',
  image3dScript: resolve(env.IMAGE3D_SCRIPT || 'gpu/image3d.py'),
  // The owner moved the project to Coding\Legacy\ (Oct 2026), then to E:\Coding\Legacy\ (Nov 2026): take whichever exists.
  image3dEngineDir:
    env.IMAGE3D_ENGINE_DIR ||
    ['E:\\Coding\\Legacy\\Portrait_CNC_IA_project'].find((d) => existsSync(d)) ||
    'E:\\Coding\\Legacy\\Portrait_CNC_IA_project',
  comfyUrl: env.COMFY_URL || 'http://127.0.0.1:8188',
  comfyHealthUrl: env.COMFY_HEALTH_URL || `${env.COMFY_URL || 'http://127.0.0.1:8188'}/system_stats`,
  image3dPerDay: Number(env.IMAGE3D_PER_DAY || 5),
  /** Figures included in a pass per 30 days (GPU time is the scarce resource). */
  image3dPassPer30: Number(env.IMAGE3D_PASS_PER_30 || 20),
  image3dMaxQueue: Number(env.IMAGE3D_MAX_QUEUE || 6),
  image3dTimeoutMin: Number(env.IMAGE3D_TIMEOUT_MIN || 25),
  /** While ComfyUI is down (paused at night, crashed), paid jobs wait this long before they fail and give credits back. */
  image3dHoldHours: Number(env.IMAGE3D_HOLD_HOURS || 24),
  /** Jobs that may wait for the service at most (all accounts). */
  image3dMaxHeld: Number(env.IMAGE3D_MAX_HELD || 20),
  /** How often the engine is checked (ms): health answers and the release of waiting jobs. */
  image3dCheckMs: Number(env.IMAGE3D_CHECK_MS || 30_000),
  /** The owner is e-mailed when the engine has been down this long (minutes). */
  image3dDownAlertMin: Number(env.IMAGE3D_DOWN_ALERT_MIN || 5),
  /** Shared GPU queue (every GPU tool): tasks waiting at most, per account, VRAM guard. */
  gpuMaxWaiting: Number(env.GPU_MAX_WAITING || 20),
  gpuPerUser: Number(env.GPU_PER_USER || 2),
  /** Wait for free VRAM before a GPU task (the owner's other programs can hold memory); "false" in local tests. */
  vramGuard: env.VRAM_GUARD !== 'false',
  vramWaitMin: Number(env.VRAM_WAIT_MIN || 10),
  image3dMinFreeMb: Number(env.IMAGE3D_MIN_FREE_MB || 6000),
  repairMinFreeMb: Number(env.REPAIR_MIN_FREE_MB || 2500),
  /** Photo upscaler (Real-ESRGAN): script (a stub in local tests) and uses per day by plan. */
  upscaleScript: resolve(env.UPSCALE_SCRIPT || 'gpu/upscale.py'),
  upscalesFreePerDay: Number(env.UPSCALES_FREE_PER_DAY || 1),
  upscalesProPerDay: Number(env.UPSCALES_PRO_PER_DAY || 15),
  upscalesBusinessPerDay: Number(env.UPSCALES_BUSINESS_PER_DAY || 60),
  /** Parametric parts (build123d) and resin hollowing: their own Python environments on E:. */
  cadPython: env.CAD_PYTHON || 'E:\\SplitSTL\\venv-cad\\Scripts\\python.exe',
  cadScript: resolve('py/cad/generate.py'),
  cadFreePerDay: Number(env.CAD_FREE_PER_DAY || 30),
  meshPython: env.MESH_PYTHON || 'E:\\SplitSTL\\venv-mesh\\Scripts\\python.exe',
  hollowScript: resolve('py/hollow/hollow.py'),
  hollowsFreePerDay: Number(env.HOLLOWS_FREE_PER_DAY || 1),
  hollowsProPerDay: Number(env.HOLLOWS_PRO_PER_DAY || 50),
  /** Photo scan (photogrammetry, AliceVision): engine Python, script (a stub in local tests), Meshroom, uses per day. */
  scanPython: env.SCAN_PYTHON || env.IMAGE3D_PYTHON || 'E:\\PortraitChessCNC\\venv311\\Scripts\\python.exe',
  scanScript: resolve(env.SCAN_SCRIPT || 'gpu/scan.py'),
  scanMeshroomDir: env.SCAN_MESHROOM_DIR || 'E:\\SplitSTL\\meshroom\\Meshroom-2025.1.0',
  scansPerDay: Number(env.SCANS_PER_DAY || 5),
  scansPerDayBusiness: Number(env.SCANS_PER_DAY_BUSINESS || 20),
  scanMinFreeMb: Number(env.SCAN_MIN_FREE_MB || 4500),
  scanTimeoutMin: Number(env.SCAN_TIMEOUT_MIN || 40),
  /** Heavy CPU tools (CAD generators, hollowing). */
  cpuToolWorkers: Number(env.CPU_TOOL_WORKERS || 2),
  cpuMaxWaiting: Number(env.CPU_MAX_WAITING || 30),
  cpuPerUser: Number(env.CPU_PER_USER || 3),
  /** Optional plugins (server/plugins.ts): ESM bundles of other sites' APIs, absolute paths, comma-separated. */
  plugins: (env.PLUGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  /** SplitSTL's own e-mails (Resend, domain splitstl.com): owner alerts (server/alerts.ts). Never a plugin's RESEND_API_KEY. */
  splitstlResendKey: env.SPLITSTL_RESEND_API_KEY || '',
  splitstlMailFrom: env.SPLITSTL_MAIL_FROM || 'SplitSTL <hello@splitstl.com>',
  alertEmail: env.ALERT_EMAIL || (env.ADMIN_EMAILS || '').split(',')[0].trim(),
  /** Dead man's switch URL pinged every 5 min while the API runs (e.g. healthchecks.io); empty = off. */
  healthcheckPingUrl: env.HEALTHCHECK_PING_URL || '',
};
