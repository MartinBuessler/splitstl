import Stripe from 'stripe';
import { config } from './config';
import { parsePlan, type ProPlan } from '../src/shared/pricing';
import type { Job } from './jobs';

let client: Stripe | null = null;

export function stripe(): Stripe {
  if (!config.stripeSecretKey) throw new Error('stripe_not_configured');
  if (!client) {
    if (config.stripeApiBase) {
      const u = new URL(config.stripeApiBase);
      client = new Stripe(config.stripeSecretKey, { host: u.hostname, port: Number(u.port || 80), protocol: u.protocol.replace(':', '') as 'http' | 'https' });
    } else client = new Stripe(config.stripeSecretKey);
  }
  return client;
}

export async function createCheckout(
  job: Job, origin: string, locale: string, user?: { uid: string; email?: string },
): Promise<{ url: string; id: string }> {
  const parts = job.summary?.parts ?? 0;
  const fr = locale.startsWith('fr');
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: job.priceCents!,
          product_data: {
            name: fr ? `Export SplitSTL — ${parts} pièces` : `SplitSTL export — ${parts} parts`,
            description: fr
              ? `${job.name} : ${parts} pièces imprimables, connecteurs, STL + 3MF + guide d'assemblage`
              : `${job.name}: ${parts} printable parts, connectors, STL + 3MF + assembly guide`,
          },
        },
      },
    ],
    success_url: `${origin}/app.html?job=${job.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/app.html?job=${job.id}&canceled=1`,
    metadata: { jobId: job.id, ...(user ? { uid: user.uid } : {}) },
    payment_intent_data: {
      description: `SplitSTL export ${job.id} (${parts} parts) - immediate delivery requested, withdrawal right waived (§ 18 Abs. 1 Z 11 FAGG)`,
      metadata: { jobId: job.id, ...(user ? { uid: user.uid } : {}) },
    },
    ...(user ? { client_reference_id: user.uid } : {}),
    ...(user?.email ? { customer_email: user.email } : {}),
    allow_promotion_codes: true,
    locale: stripeLocale(locale),
    custom_text: {
      submit: {
        message: fr
          ? 'Vous avez demandé la fourniture immédiate de vos fichiers et reconnu perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG). Prix final, sans TVA (§ 6 Abs. 1 Z 27 UStG).'
          : 'You requested immediate delivery of your files and acknowledged that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG). Final price, no VAT (§ 6(1)(27) UStG).',
      },
    },
  });
  if (!session.url) throw new Error('no_checkout_url');
  return { url: session.url, id: session.id };
}

/** Checkout for a pass (30 days or one year, no automatic renewal). */
export async function createPassCheckout(
  user: { uid: string; email?: string }, kind: 'pass30' | 'year', cents: number, origin: string, locale: string, jobId?: string, returnPath = '/app.html',
): Promise<{ url: string; id: string }> {
  const fr = locale.startsWith('fr');
  const name = kind === 'pass30' ? (fr ? 'Pass SplitSTL 30 jours' : 'SplitSTL 30-day pass') : fr ? 'Pass Maker SplitSTL 1 an' : 'SplitSTL Maker pass, 1 year';
  const back = new URL(returnPath, origin);
  if (jobId) back.searchParams.set('job', jobId);
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: cents,
          product_data: {
            name,
            description: fr ? 'Exports illimités (usage raisonnable), sans renouvellement automatique.' : 'Unlimited exports (fair use), no automatic renewal.',
          },
        },
      },
    ],
    success_url: `${back.toString()}${jobId ? '&' : '?'}pass_session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back.toString()}${jobId ? '&' : '?'}canceled=1`,
    metadata: { kind, uid: user.uid, ...(jobId ? { jobId } : {}) },
    payment_intent_data: {
      description: `${name} - immediate start requested, withdrawal right waived (§ 18 Abs. 1 Z 11 FAGG)`,
      metadata: { kind, uid: user.uid },
    },
    client_reference_id: user.uid,
    ...(user.email ? { customer_email: user.email } : {}),
    locale: stripeLocale(locale),
    custom_text: {
      submit: {
        message: fr
          ? 'Vous avez demandé que le pass commence immédiatement et reconnu perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG). Prix final, sans TVA (§ 6 Abs. 1 Z 27 UStG). Pas de renouvellement automatique.'
          : 'You asked for the pass to start immediately and acknowledged that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG). Final price, no VAT. No automatic renewal.',
      },
    },
  });
  if (!session.url) throw new Error('no_checkout_url');
  return { url: session.url, id: session.id };
}

type CheckoutLocale = 'fr' | 'de' | 'auto';
/** Stripe Checkout in the visitor's language (French, German, otherwise the browser's). */
function stripeLocale(locale: string): CheckoutLocale {
  return locale.startsWith('fr') ? 'fr' : locale.startsWith('de') ? 'de' : 'auto';
}

/** Site path prefix for a language: French at the root, /en/ and /de/ for the others. */
const langPrefix = (locale: string) => (locale.startsWith('fr') ? '' : locale.startsWith('de') ? 'de/' : 'en/');

const IMAGE3D_PAGES = { figure: 'image-to-3d.html', gift: 'gift-figurine.html', text: 'text-to-3d.html' } as const;

/** Checkout for one image → 3D generation (figure, gift figurine or text → 3D, with or without AMS colours). */
export async function createImage3dCheckout(
  job: { id: string; name: string; priceCents: number; mode?: 'figure' | 'gift' | 'text'; colors?: number }, user: { uid: string; email?: string }, origin: string, locale: string,
): Promise<{ url: string; id: string }> {
  const fr = locale.startsWith('fr');
  const mode = job.mode ?? 'figure';
  const back = `${origin}/${langPrefix(locale)}tools/${IMAGE3D_PAGES[mode]}?job=${job.id}`;
  const colour = job.colors ? (fr ? ', couleurs AMS' : ', AMS colours') : '';
  const title = mode === 'gift' ? (fr ? 'Figurine cadeau SplitSTL' : 'SplitSTL gift figurine') : mode === 'text' ? (fr ? 'Modèle 3D SplitSTL à partir d’un texte' : 'SplitSTL text to 3D model') : fr ? 'Figurine 3D SplitSTL à partir d’une image' : 'SplitSTL image to 3D figure';
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: job.priceCents,
          product_data: {
            name: title + colour,
            description: fr ? `${job.name} : modèle 3D imprimable (STL étanche), généré sur GPU` : `${job.name}: printable 3D model (watertight STL), generated on GPU`,
          },
        },
      },
    ],
    success_url: `${back}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back}&canceled=1`,
    metadata: { kind: 'image3d', image3dJobId: job.id, uid: user.uid },
    payment_intent_data: {
      description: `SplitSTL image to 3D ${job.id} - immediate delivery requested, withdrawal right waived (§ 18 Abs. 1 Z 11 FAGG)`,
      metadata: { kind: 'image3d', image3dJobId: job.id, uid: user.uid },
    },
    client_reference_id: user.uid,
    ...(user.email ? { customer_email: user.email } : {}),
    allow_promotion_codes: true,
    locale: stripeLocale(locale),
    custom_text: {
      submit: {
        message: fr
          ? 'Vous avez demandé la fourniture immédiate du modèle 3D et reconnu perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG). Prix final, sans TVA (§ 6 Abs. 1 Z 27 UStG).'
          : 'You requested immediate delivery of the 3D model and acknowledged that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG). Final price, no VAT.',
      },
    },
  });
  if (!session.url) throw new Error('no_checkout_url');
  return { url: session.url, id: session.id };
}

/** Payment details when an image → 3D Checkout Session is paid for this job. */
export async function verifyImage3dSession(jobId: string, sessionId: string) {
  const s = await stripe().checkout.sessions.retrieve(sessionId);
  if (s.metadata?.image3dJobId !== jobId || s.payment_status !== 'paid') return null;
  return { sessionId: s.id, amount: s.amount_total ?? undefined, email: s.customer_details?.email ?? undefined };
}

/** Pass details when a pass Checkout Session is paid by this user. */
export async function verifyPassSession(sessionId: string, uid: string) {
  const s = await stripe().checkout.sessions.retrieve(sessionId);
  const kind = s.metadata?.kind;
  if (s.payment_status !== 'paid' || s.metadata?.uid !== uid || (kind !== 'pass30' && kind !== 'year')) return null;
  return { kind: kind as 'pass30' | 'year', cents: s.amount_total ?? 0, sessionId: s.id, jobId: s.metadata?.jobId };
}

/** Returns payment details when the Checkout Session is paid for this job. */
export async function verifySession(job: Job, sessionId: string) {
  const s = await stripe().checkout.sessions.retrieve(sessionId);
  if (s.metadata?.jobId !== job.id || s.payment_status !== 'paid') return null;
  return { sessionId: s.id, amount: s.amount_total ?? undefined, email: s.customer_details?.email ?? undefined };
}

export function parseWebhook(raw: Buffer, signature: string) {
  if (!config.stripeWebhookSecret) throw new Error('webhook_not_configured');
  return stripe().webhooks.constructEvent(raw, signature, config.stripeWebhookSecret);
}

// ---------- SplitSTL Pro subscription and credit packs ----------

const waiverText = (fr: boolean, what: 'sub' | 'credits') =>
  what === 'sub'
    ? fr
      ? 'Vous demandez que l’abonnement commence immédiatement et reconnaissez perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG). Renouvellement automatique, résiliable à tout moment en un clic depuis votre compte. Prix final, sans TVA (§ 6 Abs. 1 Z 27 UStG).'
      : 'You ask for the subscription to start immediately and acknowledge that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG). Renews automatically; cancel anytime in one click from your account. Final price, no VAT.'
    : fr
      ? 'Vous demandez la fourniture immédiate des crédits et reconnaissez perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG). Les crédits achetés n’expirent pas. Prix final, sans TVA (§ 6 Abs. 1 Z 27 UStG).'
      : 'You request immediate delivery of the credits and acknowledge that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG). Purchased credits never expire. Final price, no VAT.';

function backUrl(origin: string, returnPath: string, extra: Record<string, string>, param: string) {
  const u = new URL(returnPath, origin);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  const sep = u.search ? '&' : '?';
  return { ok: `${u.toString()}${sep}${param}={CHECKOUT_SESSION_ID}`, cancel: `${u.toString()}${sep}canceled=1` };
}

export async function createSubscriptionCheckout(
  user: { uid: string; email?: string }, plan: ProPlan, cents: number, origin: string, locale: string, returnPath: string,
  opts: { customerId?: string; jobId?: string } = {},
): Promise<{ url: string; id: string }> {
  const fr = locale.startsWith('fr');
  const p = config.pricing;
  const business = plan === 'business';
  const name = business ? 'SplitSTL Business' : plan === 'monthly' ? (fr ? 'SplitSTL Pro mensuel' : 'SplitSTL Pro monthly') : fr ? 'SplitSTL Pro annuel' : 'SplitSTL Pro yearly';
  const description = business
    ? fr
      ? `Tout SplitSTL Pro, ${p.businessCredits} crédits IA par mois, file GPU prioritaire, ${p.businessAiPerDay} générations IA et ${p.businessRepairsPerDay} réparations par jour, ${p.businessFairUse} exports par 30 jours. Sans engagement.`
      : `Everything in SplitSTL Pro, ${p.businessCredits} AI credits a month, priority GPU queue, ${p.businessAiPerDay} AI generations and ${p.businessRepairsPerDay} repairs a day, ${p.businessFairUse} exports per 30 days. No commitment.`
    : fr
      ? `Toutes les options Pro, exports illimités (usage raisonnable), ${p.proCredits} crédits IA par mois. Sans engagement.`
      : `Every Pro option, unlimited exports (fair use), ${p.proCredits} AI credits a month. No commitment.`;
  const back = backUrl(origin, returnPath, opts.jobId ? { job: opts.jobId } : {}, 'sub_session');
  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: cents,
          recurring: { interval: plan === 'yearly' ? 'year' : 'month' },
          product_data: { name, description },
        },
      },
    ],
    success_url: back.ok,
    cancel_url: back.cancel,
    metadata: { kind: 'sub', uid: user.uid, plan, ...(opts.jobId ? { jobId: opts.jobId } : {}) },
    subscription_data: { metadata: { kind: 'sub', uid: user.uid, plan }, description: `${name} (${user.uid})` },
    client_reference_id: user.uid,
    ...(opts.customerId ? { customer: opts.customerId } : user.email ? { customer_email: user.email } : {}),
    // Business invoices carry the company's name, address and VAT number.
    ...(business
      ? { tax_id_collection: { enabled: true }, billing_address_collection: 'required' as const, ...(opts.customerId ? { customer_update: { name: 'auto' as const, address: 'auto' as const } } : {}) }
      : {}),
    allow_promotion_codes: true,
    locale: stripeLocale(locale),
    custom_text: { submit: { message: waiverText(fr, 'sub') } },
  });
  if (!session.url) throw new Error('no_checkout_url');
  return { url: session.url, id: session.id };
}

/** Ends a subscription now after a plan switch; the unused time goes to the customer's balance (prorated). */
export async function cancelSubscription(id: string): Promise<void> {
  await stripe().subscriptions.cancel(id, { prorate: true, invoice_now: true });
}

export interface SubInfo {
  id: string;
  status: string;
  customerId: string;
  startedAt: number;
  periodEnd?: number;
  cancelAtPeriodEnd: boolean;
}

/** Subscription fields we keep (the period end moved to the subscription items in recent API versions). */
function subInfo(s: Stripe.Subscription): SubInfo {
  const anyS = s as unknown as { current_period_end?: number; items?: { data?: { current_period_end?: number }[] } };
  const end = anyS.current_period_end ?? anyS.items?.data?.[0]?.current_period_end;
  return {
    id: s.id,
    status: s.status,
    customerId: typeof s.customer === 'string' ? s.customer : s.customer.id,
    startedAt: (s.start_date || s.created) * 1000,
    periodEnd: end ? end * 1000 : undefined,
    cancelAtPeriodEnd: !!s.cancel_at_period_end,
  };
}

export async function retrieveSubscription(id: string): Promise<SubInfo> {
  return subInfo(await stripe().subscriptions.retrieve(id));
}

/** Subscription details when this Checkout Session was completed by this user. */
export async function verifySubscriptionSession(sessionId: string, uid: string) {
  const s = await stripe().checkout.sessions.retrieve(sessionId, { expand: ['subscription'] });
  if (s.mode !== 'subscription' || s.metadata?.uid !== uid || s.status !== 'complete' || !s.subscription) return null;
  const sub = typeof s.subscription === 'string' ? await retrieveSubscription(s.subscription) : subInfo(s.subscription);
  const plan: ProPlan = parsePlan(s.metadata?.plan) ?? 'monthly';
  return { sub, plan, cents: s.amount_total ?? 0, sessionId: s.id, jobId: s.metadata?.jobId, email: s.customer_details?.email ?? undefined };
}

export async function createCreditsCheckout(
  user: { uid: string; email?: string }, credits: number, cents: number, origin: string, locale: string, returnPath: string, customerId?: string,
): Promise<{ url: string; id: string }> {
  const fr = locale.startsWith('fr');
  const back = backUrl(origin, returnPath, {}, 'credits_session');
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: cents,
          product_data: {
            name: fr ? `${credits} crédits SplitSTL` : `${credits} SplitSTL credits`,
            description: fr ? 'Crédits pour les outils GPU (Image en 3D). Sans expiration.' : 'Credits for the GPU tools (Image to 3D). They never expire.',
          },
        },
      },
    ],
    success_url: back.ok,
    cancel_url: back.cancel,
    metadata: { kind: 'credits', uid: user.uid, credits: String(credits) },
    payment_intent_data: { description: `SplitSTL ${credits} credits (${user.uid})`, metadata: { kind: 'credits', uid: user.uid, credits: String(credits) } },
    client_reference_id: user.uid,
    ...(customerId ? { customer: customerId } : user.email ? { customer_email: user.email } : {}),
    allow_promotion_codes: true,
    locale: stripeLocale(locale),
    custom_text: { submit: { message: waiverText(fr, 'credits') } },
  });
  if (!session.url) throw new Error('no_checkout_url');
  return { url: session.url, id: session.id };
}

export async function verifyCreditsSession(sessionId: string, uid: string) {
  const s = await stripe().checkout.sessions.retrieve(sessionId);
  if (s.metadata?.kind !== 'credits' || s.metadata?.uid !== uid || s.payment_status !== 'paid') return null;
  const credits = Number(s.metadata?.credits) || 0;
  const customerId = typeof s.customer === 'string' ? s.customer : s.customer?.id;
  return { credits, cents: s.amount_total ?? 0, sessionId: s.id, customerId, email: s.customer_details?.email ?? undefined };
}

/** Our customer-portal settings: cancel at period end, invoices, card update. Created once, then reused. */
let portalConfig: string | null | undefined;
async function portalConfiguration(): Promise<string | undefined> {
  if (portalConfig !== undefined) return portalConfig ?? undefined;
  try {
    const list = await stripe().billingPortal.configurations.list({ limit: 20, active: true });
    const ours = list.data.find((c) => c.metadata?.app === 'splitstl');
    if (ours) return (portalConfig = ours.id);
    const site = config.publicSiteUrl.replace(/\/+$/, '');
    const created = await stripe().billingPortal.configurations.create({
      business_profile: { headline: 'SplitSTL Pro', privacy_policy_url: `${site}/legal.html#privacy`, terms_of_service_url: `${site}/legal.html#cgv` },
      features: {
        customer_update: { enabled: true, allowed_updates: ['email', 'name', 'address'] },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: 'at_period_end', cancellation_reason: { enabled: true, options: ['too_expensive', 'unused', 'missing_features', 'other'] } },
      },
      metadata: { app: 'splitstl' },
    });
    return (portalConfig = created.id);
  } catch (e) {
    // Without the permission to manage configurations, Stripe's default portal settings are used.
    console.warn('[stripe] portal configuration unavailable:', e instanceof Error ? e.message : e);
    portalConfig = null;
    return undefined;
  }
}

/** Stripe-hosted page where the subscriber cancels, changes card or downloads invoices. */
export async function createPortalSession(customerId: string, returnUrl: string, locale: string) {
  const configuration = await portalConfiguration();
  const s = await stripe().billingPortal.sessions.create({ customer: customerId, return_url: returnUrl, locale: stripeLocale(locale), ...(configuration ? { configuration } : {}) });
  return s.url;
}
