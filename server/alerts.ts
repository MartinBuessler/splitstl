// E-mails to the owner when something customers depend on breaks (a Stripe key that expired on 25 Nov 2026 went
// unnoticed for 8 days). Uses SplitSTL's own Resend key and domain (SPLITSTL_RESEND_API_KEY / SPLITSTL_MAIL_FROM),
// never a plugin's RESEND_API_KEY. At most one e-mail per topic every 6 hours; without a key the alert
// is only logged.
import { config } from './config';
import { stripe } from './payments';

type Log = (...a: unknown[]) => void;

const QUIET_MS = 6 * 3600_000;
const lastSent = new Map<string, number>();

/** Test hook: replaces the Resend call (scripts/test-hold.ts records the e-mails instead of sending them). */
export const mailHook: { send?: (to: string, subject: string, text: string) => Promise<boolean> } = {};

/** One plain-text e-mail through SplitSTL's own Resend key; false (and logged) without a key or on error. */
export async function sendMail(to: string, subject: string, text: string, log: Log, tag = 'mail'): Promise<boolean> {
  if (mailHook.send) return mailHook.send(to, subject, text);
  if (!config.splitstlResendKey || !to) {
    log(`[${tag}] (no SPLITSTL_RESEND_API_KEY) ${subject}`);
    return false;
  }
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.splitstlResendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.splitstlMailFrom, to: [to], subject, text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`resend ${r.status} ${(await r.text()).slice(0, 200)}`);
    log(`[${tag}] e-mail sent: ${subject}`);
    return true;
  } catch (e) {
    log(`[${tag}] e-mail error`, e instanceof Error ? e.message : e);
    return false;
  }
}

export async function alertOwner(topic: string, subject: string, text: string, log: Log): Promise<boolean> {
  const now = Date.now();
  if (now - (lastSent.get(topic) ?? 0) < QUIET_MS) return false;
  lastSent.set(topic, now);
  if (!config.alertEmail) {
    log(`[alert] (no ALERT_EMAIL) ${subject}`);
    return false;
  }
  return sendMail(config.alertEmail, `[SplitSTL] ${subject}`, text, log, 'alert');
}

/** A visitor could not open Stripe (checkout or customer portal): logged as before, and the owner is told. */
export function stripeFailed(what: string, e: unknown, log: Log) {
  const msg = e instanceof Error ? e.message : String(e);
  log(`[stripe] ${what} error`, msg);
  void alertOwner(
    'stripe-visitor',
    `Un visiteur n'a pas pu payer (${what})`,
    `Un visiteur a cliqué pour payer sur SplitSTL et Stripe a refusé : ${what}.\n\nErreur Stripe : ${msg}\n\n` +
      `Si l'erreur parle de clé expirée ou de permissions : crée une nouvelle clé restreinte dans Stripe, mets-la dans STRIPE_SECRET_KEY (.env), puis relance l'API.\n` +
      `Journal : data/logs/server.log. Prochaine alerte de ce type au plus tôt dans 6 h.`,
    log,
  );
}

/** Reads one Checkout Session and one subscription with the live key: fails as soon as the key expires or loses a permission. */
export async function checkStripeKey(log: Log) {
  if (config.paymentMode !== 'stripe') return;
  try {
    await stripe().checkout.sessions.list({ limit: 1 });
    await stripe().subscriptions.list({ limit: 1 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log('[stripe] key check failed', msg);
    void alertOwner(
      'stripe-key',
      'La clé Stripe ne fonctionne plus',
      `La vérification automatique de la clé Stripe de SplitSTL a échoué : personne ne peut payer tant que ce n'est pas réparé.\n\nErreur Stripe : ${msg}\n\n` +
        `À faire : Stripe → Développeurs → Clés API → créer une clé restreinte (Checkout Sessions, Subscriptions, Customer portal, Customers en écriture), ` +
        `la mettre dans STRIPE_SECRET_KEY (.env), puis relancer l'API.`,
      log,
    );
  }
}

/** Dead man's switch: pings HEALTHCHECK_PING_URL (for example a healthchecks.io check) every 5 minutes while the API runs,
 *  so the service that owns the URL e-mails the owner when the pings stop (PC off, API down, no network). */
export function startHeartbeat(log: Log) {
  if (!config.healthcheckPingUrl) return;
  const ping = () =>
    fetch(config.healthcheckPingUrl, { signal: AbortSignal.timeout(10_000) }).catch((e) => log('[heartbeat] ping failed', e instanceof Error ? e.message : e));
  void ping();
  setInterval(ping, 5 * 60_000).unref();
}
