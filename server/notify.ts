// E-mails to customers about their GPU work: "your model is ready" when they left the page or the job had to wait for
// the service, and "it could not be made" with what happens to the payment. Only to the verified address of the
// account, through SplitSTL's own Resend key (privacy policy: Resend). The e-mail carries a link to the page, never the
// file, the picture or the description.
import { config } from './config';
import { sendMail } from './alerts';

export type Lang = 'fr' | 'en' | 'de';
export const pickLang = (v: unknown): Lang => (v === 'fr' || v === 'de' ? v : 'en');

type Log = (...a: unknown[]) => void;

/** What the customer ordered: the image → 3D modes and the server tools that send e-mails. */
export type Work = 'figure' | 'gift' | 'text' | 'scan';

const PAGE: Record<Work, string> = {
  figure: 'tools/image-to-3d.html',
  gift: 'tools/gift-figurine.html',
  text: 'tools/text-to-3d.html',
  scan: 'tools/photo-scan.html',
};

const WHAT: Record<Lang, Record<Work, string>> = {
  fr: { figure: 'votre modèle 3D', gift: 'votre figurine cadeau', text: 'votre modèle 3D (texte en 3D)', scan: 'votre scan 3D' },
  en: { figure: 'your 3D model', gift: 'your gift figurine', text: 'your 3D model (text to 3D)', scan: 'your 3D scan' },
  de: { figure: 'Ihr 3D-Modell', gift: 'Ihre Geschenkfigur', text: 'Ihr 3D-Modell (Text zu 3D)', scan: 'Ihr 3D-Scan' },
};

/** The public site, never the local dev address. */
export function siteUrl(): string {
  const u = config.publicSiteUrl.replace(/\/+$/, '');
  return /localhost|127\.0\.0\.1/.test(u) ? 'https://splitstl.com' : u;
}

/** Link to the page of the work; image → 3D pages open the job directly with ?job=. */
export function workUrl(work: Work, lang: Lang, jobId?: string): string {
  const prefix = lang === 'fr' ? '' : `${lang}/`;
  return `${siteUrl()}/${prefix}${PAGE[work]}${jobId && work !== 'scan' ? `?job=${encodeURIComponent(jobId)}` : ''}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function readyMail(work: Work, lang: Lang, jobId: string, keepDays: number) {
  const what = WHAT[lang][work];
  const url = workUrl(work, lang, jobId);
  const site = siteUrl();
  if (lang === 'fr')
    return {
      subject: `${cap(what)} est prêt${work === 'gift' ? 'e' : ''} · SplitSTL`,
      text:
        `Bonjour,\n\n${cap(what)} est prêt${work === 'gift' ? 'e' : ''}.\n\nPour l’ouvrir, connectez-vous avec ce compte :\n${url}\n\n` +
        `Le fichier reste téléchargeable pendant ${keepDays} jours.\n\nSplitSTL · ${site}\n` +
        `Vous recevez cet e-mail parce que vous avez lancé ce calcul. Nous n’envoyons ni publicité ni newsletter.`,
    };
  if (lang === 'de')
    return {
      subject: `${cap(what)} ist fertig · SplitSTL`,
      text:
        `Hallo,\n\n${what} ist fertig.\n\nZum Öffnen melden Sie sich mit diesem Konto an:\n${url}\n\n` +
        `Die Datei bleibt ${keepDays} Tage zum Download bereit.\n\nSplitSTL · ${site}\n` +
        `Sie erhalten diese E-Mail, weil Sie diese Berechnung gestartet haben. Wir verschicken weder Werbung noch Newsletter.`,
    };
  return {
    subject: `${cap(what)} is ready · SplitSTL`,
    text:
      `Hello,\n\n${cap(what)} is ready.\n\nOpen it here, signed in with this account:\n${url}\n\n` +
      `The file stays available for ${keepDays} days.\n\nSplitSTL · ${site}\n` +
      `You get this e-mail because you started this job. We send no advertising and no newsletter.`,
  };
}

/** `paid`: how the work was paid, to say what happens to the money. `waited`: the service stayed unavailable too long. */
export function failedMail(work: Work, lang: Lang, paid: 'credits' | 'card' | 'free', waited: boolean) {
  const what = WHAT[lang][work];
  const site = siteUrl();
  const contact = `${site}/${lang === 'fr' ? '' : lang + '/'}about.html`;
  if (lang === 'fr') {
    const why = waited ? ' : notre service est resté indisponible trop longtemps' : '';
    const money =
      paid === 'credits' ? 'Vos crédits vous ont été rendus automatiquement.' : paid === 'card' ? `Vous avez payé par carte : écrivez-nous (${contact}) et nous vous remboursons.` : '';
    return {
      subject: `${cap(what)} n’a pas pu être calculé${work === 'gift' ? 'e' : ''} · SplitSTL`,
      text: `Bonjour,\n\n${cap(what)} n’a pas pu être calculé${work === 'gift' ? 'e' : ''}${why}.\n\n${money ? money + '\n\n' : ''}Vous pouvez relancer le calcul ici :\n${workUrl(work, lang)}\n\nToutes nos excuses.\nSplitSTL · ${site}`,
    };
  }
  if (lang === 'de') {
    const why = waited ? ': Unser Dienst war zu lange nicht verfügbar' : '';
    const money =
      paid === 'credits' ? 'Ihre Credits wurden automatisch zurückgebucht.' : paid === 'card' ? `Sie haben per Karte bezahlt: Schreiben Sie uns (${contact}), wir erstatten den Betrag.` : '';
    return {
      subject: `${cap(what)} konnte nicht berechnet werden · SplitSTL`,
      text: `Hallo,\n\n${what} konnte nicht berechnet werden${why}.\n\n${money ? money + '\n\n' : ''}Sie können die Berechnung hier neu starten:\n${workUrl(work, lang)}\n\nBitte entschuldigen Sie.\nSplitSTL · ${site}`,
    };
  }
  const why = waited ? ': our service stayed unavailable for too long' : '';
  const money = paid === 'credits' ? 'Your credits were given back automatically.' : paid === 'card' ? `You paid by card: write to us (${contact}) and we will refund you.` : '';
  return {
    subject: `${cap(what)} could not be made · SplitSTL`,
    text: `Hello,\n\n${cap(what)} could not be made${why}.\n\n${money ? money + '\n\n' : ''}You can start it again here:\n${workUrl(work, lang)}\n\nOur apologies.\nSplitSTL · ${site}`,
  };
}

/** What a job needs for its end-of-job e-mail (image → 3D jobs and tool jobs both have it). */
export interface Notifiable {
  id: string;
  email?: string;
  emailOk?: boolean;
  lang?: Lang;
  held?: boolean;
  notified?: boolean;
  paidVia?: string;
  error?: string;
}

/** The page counts as closed when it has not asked about the job for this long. */
export const UNSEEN_MS = 90_000;

/**
 * The e-mail to send when a job ends, or null: only to a verified address, once per job, and only when the page is
 * closed or the job had to wait for the service. Marks the job as notified (the caller saves it).
 */
export function endMail(kind: 'ready' | 'failed', job: Notifiable, work: Work, unseenMs: number, keepDays: number) {
  if (!job.email || !job.emailOk || job.notified) return null;
  if (!job.held && unseenMs < UNSEEN_MS) return null;
  job.notified = true;
  const lang = job.lang ?? 'en';
  const paid = job.paidVia === 'credits' ? 'credits' : job.paidVia === 'stripe' ? 'card' : 'free';
  const m = kind === 'ready' ? readyMail(work, lang, job.id, keepDays) : failedMail(work, lang, paid, job.error === 'engine_offline');
  return { to: job.email, ...m };
}

export function mailCustomer(to: string, m: { subject: string; text: string }, log: Log) {
  return sendMail(to, m.subject, m.text, log, 'notify');
}
