import type { SplitParams, Vec3, Warning } from '../shared/types';
import type { PassKind, Pricing } from '../shared/pricing';

export interface Health {
  ok: boolean;
  version: string;
  paymentMode: 'stripe' | 'free' | 'demo';
  authEnabled?: boolean;
  requireLogin?: boolean;
  currency: string;
  pricing: Pricing;
  gpuRepair: boolean;
  gpu: string | null;
  queue: number;
  maxUploadMB: number;
  /** state: up · paused (ComfyUI down: jobs are taken and wait for it) · off (image → 3D can't run). */
  image3d?: { available: boolean; state?: 'up' | 'paused' | 'off'; queue: number; held?: number };
  /** Photo scan (photogrammetry engine present). */
  scan?: { available: boolean };
  /** HD depth of the photo relief (Depth Anything 3 on the GPU, server/depth.ts). */
  reliefHd?: { available: boolean };
  /** AI tracing of the logo → 3D page (Unlimited SVG on the GPU, server/svgtrace.ts). */
  svgTrace?: { available: boolean };
  /** STEP conversions of the STL converter (OpenCascade on our PC): triangle limits without / with Pro. */
  step?: { available: boolean; freeTriangles: number; proTriangles: number; maxStepMB: number };
  maxTriangles: number;
}

export interface JobView {
  id: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  stage: string;
  fraction: number;
  name: string;
  createdAt: number;
  expiresAt: number;
  summary?: {
    parts: number;
    connectors: number;
    pins: { diameter: number; length: number; count: number }[];
    warnings: Warning[];
    modelSize: Vec3;
    zipBytes: number;
    threeMFBytes: number;
    partsTooBig: number;
  };
  error?: string;
  priceCents?: number;
  currency: string;
  paid: boolean;
  paidVia?: string;
  paymentMode: string;
  queuePosition?: number;
}

export interface Me {
  email?: string;
  /** Pro access (subscription or an older pass), used by the editor. */
  pass: { kind: PassKind | 'pro'; end: number } | null;
  pro: { source: 'sub' | 'pass'; plan: string; status: string; periodEnd?: number; cancelAtPeriodEnd: boolean } | null;
  credits: { included: number; purchased: number; total: number };
  /** A plan switch left the previous subscription running (cancel it in the portal). */
  switchPending?: boolean;
  canManage: boolean;
  /** This account may open /admin.html. */
  admin?: boolean;
  passExports30: number;
  freeExportAvailable: boolean;
  /** The account's free first photo scan is still available. */
  freeScanAvailable?: boolean;
  /** The account's free first HD depth (photo relief) is still available. */
  freeHdAvailable?: boolean;
  /** The account's free first AI tracing (logo → 3D) is still available. */
  freeSvgAvailable?: boolean;
}

/** A server-side tool job (upscale, stylize, scan, rig, CAD, hollowing), run through the shared GPU/CPU queue. */
export interface ToolJobView {
  id: string;
  tool: string;
  status: 'queued' | 'running' | 'done' | 'error';
  stage: string;
  fraction: number;
  createdAt: number;
  /** 0 = running, n = jobs before it, -1 = finished. */
  position: number;
  etaSec: number;
  files: string[];
  result?: Record<string, unknown>;
  error?: string;
  paidVia?: string;
  expiresAt: number;
}

export interface Image3dJob {
  id: string;
  createdAt: number;
  name: string;
  status: 'awaiting_payment' | 'queued' | 'running' | 'done' | 'error';
  stage: string;
  fraction: number;
  sizeMm: number;
  quality: string;
  mode: 'figure' | 'gift' | 'text';
  colors: number;
  prompt?: string;
  paid: boolean;
  paidVia?: string;
  priceCents: number;
  result?: { sizeMm: number[]; faces: number; volumeCm3: number | null; watertight: boolean; seconds: number; palette?: string[] };
  error?: string;
  position: number;
  etaSec?: number;
  /** The service is paused: the job waits for it in the queue. */
  waitingEngine?: boolean;
  /** The account's address is verified: an e-mail goes out at the end if the page is closed. */
  emailNotify?: boolean;
  expiresAt: number;
}

export class ApiError extends Error {
  constructor(public code: string, public status = 0) {
    super(code);
  }
}

let base = '';
const HEADERS = { 'ngrok-skip-browser-warning': '1' };
let tokenProvider: (() => Promise<string | null>) | null = null;

/** Called by the account module: every API call then carries the user's Firebase ID token. */
export function setTokenProvider(f: () => Promise<string | null>) {
  tokenProvider = f;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = tokenProvider ? await tokenProvider().catch(() => null) : null;
  return token ? { ...HEADERS, Authorization: `Bearer ${token}` } : { ...HEADERS };
}

/** Where the API lives ('' = same origin), once initApi() has run. */
export const apiBase = () => base;

let ready: Promise<void> | null = null;
/** The API may live on another host (the PC running the backend); config.json tells where. Runs once per page. */
export function initApi(): Promise<void> {
  return (ready ??= loadConfig());
}
async function loadConfig() {
  const envBase = import.meta.env.VITE_API_BASE as string | undefined;
  if (envBase) base = envBase;
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) {
      const c = await r.json();
      if (typeof c.apiBase === 'string' && c.apiBase) base = c.apiBase;
    }
  } catch {
    /* same-origin API */
  }
  base = base.replace(/\/+$/, '');
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(base + path, { ...init, headers: { ...(await authHeaders()), ...(init.headers || {}) } });
  } catch {
    throw new ApiError('network');
  }
  let body: any = null;
  try {
    body = await r.json();
  } catch {
    /* non-JSON */
  }
  if (!r.ok) throw new ApiError(body?.error || `http_${r.status}`, r.status);
  return body as T;
}

const json = (data: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

/** The site a visitor came from (host only), empty when direct or internal. */
function referrerHost(): string {
  try {
    const h = document.referrer ? new URL(document.referrer).host : '';
    return h && h !== location.host ? h : '';
  } catch {
    return '';
  }
}

/** Anonymous usage counter (visit once per browser session, preview); never blocks the page. */
export function track(type: 'visit' | 'preview' | 'tool', name?: string) {
  try {
    if (type === 'visit') {
      if (sessionStorage.getItem('splitstl.visit')) return;
      sessionStorage.setItem('splitstl.visit', '1');
    }
  } catch {
    /* storage blocked: count anyway */
  }
  fetch(base + '/api/events', { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ type, name, path: location.pathname, ref: referrerHost() }), keepalive: true }).catch(() => {});
}

export const api = {
  /** Message from the contact form ("About" page); `website` is a honeypot left empty by people. */
  contact: (body: { email: string; topic: string; message: string; website?: string; lang: string; page: string }) =>
    request<{ ok: boolean }>('/api/contact', json(body)),
  // ---------- server-side tool jobs (shared GPU / CPU queue) ----------
  toolJobCreate: async (tool: string, body: Blob | null, params: Record<string, unknown>, name = '') => {
    let r: Response;
    try {
      r = await fetch(`${base}/api/tools/${tool}/jobs`, {
        method: 'POST',
        headers: { ...(await authHeaders()), 'Content-Type': 'application/octet-stream', 'X-Params': b64url(JSON.stringify(params)), 'X-File-Name': encodeURIComponent(name) },
        body: body ?? new Blob([]),
      });
    } catch {
      throw new ApiError('network');
    }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(j?.error || `http_${r.status}`, r.status);
    return j as ToolJobView;
  },
  /** Same as toolJobCreate, with XHR so large uploads (photo scan) report their progress. */
  toolJobUpload: async (tool: string, body: Blob, params: Record<string, unknown>, onProgress: (f: number) => void): Promise<ToolJobView> => {
    const headers = await authHeaders();
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${base}/api/tools/${tool}/jobs`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Params', b64url(JSON.stringify(params)));
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        let data: any = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* ignore */
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new ApiError(data?.error || (xhr.status === 413 ? 'file_too_large' : `http_${xhr.status}`), xhr.status));
      };
      xhr.onerror = () => reject(new ApiError('network'));
      xhr.send(body);
    });
  },
  toolJob: (id: string) => request<ToolJobView>(`/api/tools/jobs/${id}`, { cache: 'no-store' }),
  toolJobCancel: (id: string) => request<{ ok: boolean }>(`/api/tools/jobs/${id}`, { method: 'DELETE' }),
  myToolJobs: (tool?: string) => request<{ jobs: ToolJobView[] }>(`/api/me/tools${tool ? `?tool=${encodeURIComponent(tool)}` : ''}`, { cache: 'no-store' }),
  gpuQueue: () => request<{ running: string[]; waiting: number; etaSec: number }>('/api/gpu/queue', { cache: 'no-store' }),
  toolJobFile: async (id: string, name: string): Promise<ArrayBuffer> => {
    let r: Response;
    try {
      r = await fetch(`${base}/api/tools/jobs/${id}/files/${encodeURIComponent(name)}`, { headers: await authHeaders() });
    } catch {
      throw new ApiError('network');
    }
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      throw new ApiError(j?.error || `http_${r.status}`, r.status);
    }
    return r.arrayBuffer();
  },
  // ---------- image → 3D ----------
  /** `image` is null in text mode (the description goes in params.prompt). */
  image3dCreate: async (image: Blob | null, params: { size: number; quality: string; mode?: string; colors?: number; prompt?: string; lang?: string }, name: string) => {
    let r: Response;
    try {
      r = await fetch(base + '/api/image3d/jobs', {
        method: 'POST',
        headers: { ...(await authHeaders()), 'Content-Type': 'application/octet-stream', 'X-Params': b64url(JSON.stringify(params)), 'X-File-Name': encodeURIComponent(name) },
        body: image ?? new Blob([]),
      });
    } catch {
      throw new ApiError('network');
    }
    const b = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(b?.error || `http_${r.status}`, r.status);
    return b as Image3dJob;
  },
  image3dStart: (id: string, body: { origin: string; locale: string; acceptWaiver: boolean; useCredits?: boolean }) =>
    request<{ paid?: boolean; via?: string; url?: string; job?: Image3dJob }>(`/api/image3d/jobs/${id}/start`, json(body)),
  image3dConfirm: (id: string, sessionId: string) => request<Image3dJob>(`/api/image3d/jobs/${id}/confirm`, json({ sessionId })),
  image3dJob: (id: string) => request<Image3dJob>(`/api/image3d/jobs/${id}`, { cache: 'no-store' }),
  myImage3d: () => request<{ jobs: Image3dJob[] }>('/api/me/image3d', { cache: 'no-store' }),
  image3dFile: async (id: string, kind: 'stl' | 'preview' | '3mf' | 'image'): Promise<ArrayBuffer> => {
    let r: Response;
    try {
      r = await fetch(`${base}/api/image3d/jobs/${id}/file/${kind}`, { headers: await authHeaders() });
    } catch {
      throw new ApiError('network');
    }
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      throw new ApiError(b?.error || `http_${r.status}`, r.status);
    }
    return r.arrayBuffer();
  },

  adminOverview: () => request<any>('/api/admin/overview', { cache: 'no-store' }),

  health: () => request<Health>('/api/health', { signal: AbortSignal.timeout(8000), cache: 'no-store' }),

  job: (id: string) => request<JobView>(`/api/jobs/${id}`, { cache: 'no-store' }),

  myJobs: () => request<{ jobs: JobView[] }>('/api/me/jobs', { cache: 'no-store' }),

  /** Uploads with XHR to report progress. */
  async createJob(body: Blob, params: SplitParams, name: string, onProgress: (f: number) => void, preview?: Blob | null): Promise<JobView> {
    const headers = await authHeaders();
    // The exploded preview (PNG) travels in front of the gzipped model; its size is in X-Preview-Length.
    if (preview && preview.size < 4_000_000) {
      headers['X-Preview-Length'] = String(preview.size);
      body = new Blob([preview, body]);
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', base + '/api/jobs');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Params', b64url(JSON.stringify(params)));
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(name));
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        let data: any = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* ignore */
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new ApiError(data?.error || (xhr.status === 413 ? 'file_too_large' : `http_${xhr.status}`), xhr.status));
      };
      xhr.onerror = () => reject(new ApiError('network'));
      xhr.send(body);
    });
  },

  checkout: (id: string, data: { origin: string; locale: string; acceptWaiver: boolean }) =>
    request<{ url?: string; demo?: boolean; paid?: boolean; via?: string }>(`/api/jobs/${id}/checkout`, json(data)),

  me: () => request<Me>('/api/me', { cache: 'no-store' }),

  buyPass: (data: { kind: PassKind; origin: string; locale: string; acceptWaiver: boolean; jobId?: string; returnPath?: string }) =>
    request<{ url: string }>('/api/passes/checkout', json(data)),

  proCheckout: (data: { plan: 'monthly' | 'yearly' | 'business'; origin: string; locale: string; acceptWaiver: boolean; returnPath: string; jobId?: string }) =>
    request<{ url: string }>('/api/pro/checkout', json(data)),
  proConfirm: (sessionId: string, jobId?: string) => request<{ ok: boolean; job: JobView | null }>('/api/pro/confirm', json({ sessionId, jobId })),
  proPortal: (data: { origin: string; locale: string; returnPath: string }) => request<{ url: string }>('/api/pro/portal', json(data)),
  creditsCheckout: (data: { credits: number; origin: string; locale: string; acceptWaiver: boolean; returnPath: string }) =>
    request<{ url: string }>('/api/credits/checkout', json(data)),
  creditsConfirm: (sessionId: string) => request<{ ok: boolean; credits: Me['credits'] }>('/api/credits/confirm', json({ sessionId })),
  confirmPass: (sessionId: string, jobId?: string) => request<{ ok: boolean; job: JobView | null }>('/api/passes/confirm', json({ sessionId, jobId })),

  confirm: (id: string, sessionId: string) => request<JobView>(`/api/jobs/${id}/confirm`, json({ sessionId })),

  demoPay: (id: string) => request<JobView>(`/api/jobs/${id}/demo-pay`, { method: 'POST' }),

  async download(id: string, kind: 'zip' | '3mf', fallbackName: string) {
    let r: Response;
    try {
      r = await fetch(`${base}/api/jobs/${id}/download/${kind}`, { headers: await authHeaders() });
    } catch {
      throw new ApiError('network');
    }
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      throw new ApiError(b?.error || `http_${r.status}`, r.status);
    }
    const blob = await r.blob();
    const cd = r.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    saveBlob(blob, m ? decodeURIComponent(m[1]) : fallbackName);
  },

  async repair(body: Blob, resolution: number): Promise<{ data: ArrayBuffer; stats: Record<string, unknown> }> {
    let r: Response;
    try {
      r = await fetch(base + '/api/repair', {
        method: 'POST',
        headers: { ...(await authHeaders()), 'Content-Type': 'application/octet-stream', 'X-Resolution': String(resolution) },
        body,
      });
    } catch {
      throw new ApiError('network');
    }
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      throw new ApiError(b?.error || `http_${r.status}`, r.status);
    }
    let stats = {};
    try {
      stats = JSON.parse(r.headers.get('X-Repair-Stats') || '{}');
    } catch {
      /* optional */
    }
    return { data: await r.arrayBuffer(), stats };
  },
};

function b64url(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
