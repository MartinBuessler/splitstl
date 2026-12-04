// Guides, printer pages and "About": language toggle, visit count, the printer parts calculator and the contact form.
import { api, initApi, track } from './api';
import { applyI18n, bindLangToggle, getLang } from './i18n';
import { autoGrid } from '../shared/plan';
import type { Vec3 } from '../shared/types';

applyI18n();
bindLangToggle();
initApi()
  .then(() => track('visit'))
  .catch(() => {});

// Printer page: how many parts for the visitor's own model size.
document.querySelectorAll<HTMLElement>('.printer-calc').forEach((box) => {
  const bed = box.dataset.bed!.split(',').map(Number);
  const margin = Number(box.dataset.margin || 5);
  const eff = bed.map((b) => b - margin) as Vec3;
  const inputs = [...box.querySelectorAll<HTMLInputElement>('input[data-dim]')];
  const out = box.querySelector<HTMLElement>('[data-result]')!;
  const update = () => {
    const size = inputs.map((i) => Math.max(1, Number(i.value) || 1)) as Vec3;
    const n = autoGrid(size, eff, true).reduce((a, b) => a * b, 1);
    out.textContent = n <= 1 ? box.dataset.one! : box.dataset.out!.replace('{n}', String(n));
  };
  inputs.forEach((i) => i.addEventListener('input', update));
  update();
});

// About page: contact form, stored for the owner's dashboard.
const form = document.getElementById('contact-form') as HTMLFormElement | null;
form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = document.getElementById('contact-status')!;
  const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
  const button = form.querySelector('button')!;
  button.disabled = true;
  const msg = {
    fr: ['Merci, votre message est bien arrivé. Nous vous répondons par e-mail.', 'Envoi impossible pour le moment. Écrivez-nous directement par e-mail.'],
    en: ['Thank you, your message has arrived. We will answer by email.', 'Could not send right now. Please write to us by email.'],
    de: ['Danke, Ihre Nachricht ist angekommen. Wir antworten per E-Mail.', 'Senden derzeit nicht möglich. Bitte schreiben Sie uns per E-Mail.'],
  }[getLang()];
  try {
    await api.contact({ email: data.email, topic: data.topic, message: data.message, website: data.website, lang: getLang(), page: location.pathname });
    status.className = 'notice ok';
    status.textContent = msg[0];
    form.reset();
  } catch {
    status.className = 'notice err';
    status.textContent = msg[1];
  } finally {
    status.hidden = false;
    button.disabled = false;
  }
});

