// Admin monitoring dashboard: users, activity, exports and payments. Access is checked by the API
// (verified admin email); this page only signs in and renders.
import { api, ApiError, initApi, setTokenProvider } from './api';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const eur = (cents: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100);
const date = (t?: number) => (t ? new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '–');
function ago(t?: number) {
  if (!t) return '–';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}

type Fb = typeof import('./firebase');
let fb: Fb;
let data: any = null;

async function main() {
  await initApi();
  fb = await import('./firebase');
  setTokenProvider(() => fb.idToken());
  if (fb.isEmailLink(location.href)) {
    const email = fb.storedEmail() || window.prompt('Confirmez votre e-mail') || '';
    try {
      await fb.finishEmailLink(email, location.href);
    } catch (e) {
      status('Lien invalide ou expiré : ' + ((e as { code?: string }).code ?? ''));
    }
    history.replaceState(null, '', '/admin.html');
  }
  fb.watchUser((u) => {
    if (u) load();
    else showSignIn();
  });
  $('send-link').onclick = async () => {
    const email = ($('email') as HTMLInputElement).value.trim();
    if (!email) return;
    try {
      await fb.sendEmailLink(email, '/admin.html');
      status(`Lien envoyé à ${email}. Ouvrez-le dans ce navigateur.`);
    } catch (e) {
      status('Erreur : ' + ((e as { code?: string }).code ?? 'envoi'));
    }
  };
  $('google').onclick = () => fb.signInGoogle().catch((e) => status('Erreur : ' + (e.code ?? 'google')));
  $('logout').onclick = () => fb.logout();
  $('refresh').onclick = () => load();
  $('users-q').oninput = () => renderUsers();
  $('jobs-q').oninput = () => renderJobs();
  setInterval(() => !document.hidden && fb.auth.currentUser && load(), 60_000);
}

function status(msg: string) {
  $('signin-status').textContent = msg;
}

function showSignIn(msg?: string) {
  $('dash').hidden = true;
  $('signin').hidden = false;
  if (msg) $('signin-msg').textContent = msg;
}

async function load() {
  try {
    data = await api.adminOverview();
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network';
    if (code === 'forbidden') showSignIn(`${fb.auth.currentUser?.email ?? 'Ce compte'} n’est pas administrateur. Déconnectez-vous et utilisez le compte admin.`);
    else if (code === 'login_required') showSignIn('Session expirée : reconnectez-vous. (Les comptes doivent être activés sur le serveur : AUTH_ENABLED=true.)');
    else showSignIn('Serveur injoignable (' + code + ').');
    $('signin').querySelector('#logout-inline')?.remove();
    if (fb.auth.currentUser) {
      const b = document.createElement('button');
      b.className = 'btn btn-block';
      b.id = 'logout-inline';
      b.textContent = 'Déconnexion';
      b.onclick = () => fb.logout();
      $('signin').appendChild(b);
    }
    return;
  }
  $('signin').hidden = true;
  $('dash').hidden = false;
  $('updated').textContent = 'mis à jour ' + new Date(data.now).toLocaleTimeString('fr-FR');
  renderKpis();
  renderCharts();
  renderServer();
  renderTools();
  renderBreakdowns();
  renderUsers();
  renderPayments();
  renderJobs();
  renderMessages();
}

function renderKpis() {
  const c = data.counts, t = data.totals;
  const today = data.series[data.series.length - 1];
  const conv = t.previews ? ((t.exports / t.previews) * 100).toFixed(1) + ' %' : '–';
  const cards: [string, string, string][] = [
    ['Utilisateurs', String(c.users), `+${c.new7d} en 7 j`],
    ['Actifs 24 h', String(c.active24h), `${c.active7d} sur 7 j`],
    ['Visites', String(t.visits), `${today.visits} aujourd’hui · ${t.bots ?? 0} robots écartés`],
    ['Aperçus', String(t.previews), `${today.previews} aujourd’hui`],
    ['Exports', String(t.exports), `${today.exports} aujourd’hui · ${conv} des aperçus`],
    ['Ventes', String(t.paidExports + t.passes), `${t.paidExports} exports · ${t.passes} pass`],
    ['Revenus 30 j', eur(c.revenue30dCents), `total ${eur(t.revenueCents)}`],
    ['Pass actifs', String(c.activePasses), `${data.server.launchRemaining} prix de lancement restants`],
  ];
  $('kpis').innerHTML = cards
    .map(([l, v, s]) => `<div class="card kpi"><div class="l">${esc(l)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`)
    .join('');
}

function bars(series: any[], keys: { key: string; color: string; label: string; fmt?: (v: number) => string }[]) {
  const W = 600, H = 170, pad = 22, n = series.length;
  const max = Math.max(1, ...series.flatMap((d) => keys.map((k) => d[k.key])));
  const bw = (W - pad) / n;
  const each = (bw - 2) / keys.length;
  let svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img">`;
  svg += `<text x="0" y="10" font-size="10" fill="currentColor" opacity=".55">${esc(keys[0].fmt ? keys[0].fmt(max) : max)}</text>`;
  series.forEach((d, i) => {
    keys.forEach((k, j) => {
      const h = ((H - pad) * d[k.key]) / max;
      const x = pad + i * bw + j * each;
      svg += `<rect x="${x.toFixed(1)}" y="${(H - pad - h).toFixed(1)}" width="${Math.max(1, each - 1).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${k.color}"><title>${d.day} · ${esc(k.label)} : ${esc(k.fmt ? k.fmt(d[k.key]) : d[k.key])}</title></rect>`;
    });
    if (i % 5 === 0 || i === n - 1) svg += `<text x="${(pad + i * bw).toFixed(1)}" y="${H - 6}" font-size="10" fill="currentColor" opacity=".55">${d.day.slice(5)}</text>`;
  });
  svg += '</svg>';
  const legend = `<div class="legend">${keys.map((k) => `<span><i style="background:${k.color}"></i>${esc(k.label)}</span>`).join('')}</div>`;
  return svg + legend;
}

function renderCharts() {
  $('chart-activity').innerHTML = bars(data.series, [
    { key: 'visits', color: '#c9c3b8', label: 'Visites' },
    { key: 'previews', color: '#f2a07b', label: 'Aperçus' },
    { key: 'exports', color: '#f25a1d', label: 'Exports' },
  ]);
  $('chart-revenue').innerHTML =
    bars(data.series, [{ key: 'revenueCents', color: '#1f9d55', label: 'Revenus', fmt: eur }]) +
    bars(data.series, [{ key: 'signups', color: '#3b82f6', label: 'Nouveaux comptes' }]);
}

interface QueueSnap {
  running: { kind: string; uid?: string; startedAt?: number; priority: boolean; state?: string }[];
  waiting: { kind: string; uid?: string; enqueuedAt: number; priority: boolean }[];
}

/** One line per shared queue: what runs now and what waits (Business jobs marked ★). */
function queueLine(name: string, q: QueueSnap | undefined): string {
  if (!q) return `${name} : –`;
  const run = q.running.map((t) => `<b>${esc(t.kind)}</b>${t.priority ? ' ★' : ''}${t.state === 'waiting_vram' ? ' (attend la VRAM)' : ''} depuis ${ago(t.startedAt ?? Date.now())}`).join(', ');
  const wait = q.waiting.map((t) => `${esc(t.kind)}${t.priority ? ' ★' : ''}`).join(', ');
  return `${name} : ${run || 'libre'}${q.waiting.length ? ` · en attente (${q.waiting.length}) : ${wait}` : ''}`;
}

function renderServer() {
  const s = data.server;
  const pay = s.paymentMode === 'stripe' ? (s.stripeLive ? 'Stripe LIVE' : 'Stripe TEST') : s.paymentMode === 'free' ? 'Bêta gratuite' : s.paymentMode;
  $('server').innerHTML = [
    `Paiements : <b>${esc(pay)}</b>${s.paymentMode === 'stripe' ? ` · webhook ${s.webhook ? 'configuré' : 'non configuré'}` : ''}`,
    `Comptes : <b>${s.authEnabled ? 'activés' : 'désactivés'}</b>${s.requireLogin ? ' (connexion requise pour exporter)' : ''}`,
    `GPU : <b>${esc(s.gpu ?? 'indisponible')}</b>`,
    `Découpes en attente : ${s.queue} · ${s.workers} workers`,
    queueLine('File GPU', (data as unknown as { queues?: Record<string, QueueSnap> }).queues?.gpu),
    queueLine('File CPU (outils)', (data as unknown as { queues?: Record<string, QueueSnap> }).queues?.cpu),
    `Démarré ${ago(s.startedAt)} · v${esc(s.version)} · ${s.jobsStored} exports stockés`,
  ].join('<br>');
}

const TOOL_NAMES: Record<string, string> = {
  viewer: 'Visionneuse STL', converter: 'Convertisseur', lithophane: 'Lithophanie', text: 'Texte 3D', tolerance: 'Test de tolérance', calculators: 'Calculateurs',
  'relief-download': 'Relief · téléchargement', 'relief-offer': 'Relief · offre HD affichée', 'relief-hd-click': 'Relief · clic HD', 'relief-fig-click': 'Relief · clic figurine',
};
function renderTools() {
  const list = data.tools ?? [];
  $('tools').innerHTML =
    '<tr><th>Outil</th><th class="num">30 jours</th><th class="num">Aujourd’hui</th></tr>' +
    (list.length
      ? list.map((x: any) => `<tr><td>${esc(TOOL_NAMES[x.tool] ?? x.tool)}</td><td class="num">${x.uses}</td><td class="num">${x.today}</td></tr>`).join('')
      : '<tr><td colspan="3" class="muted">Pas encore d’utilisation.</td></tr>');
}

const PAGE_NAMES: Record<string, string> = { '/': 'Accueil', '/en/': 'Accueil (EN)', '/app.html': 'Éditeur', '/tools/': 'Outils', '/legal.html': 'Mentions légales' };
function renderBreakdowns() {
  const table = (id: string, rows: { key: string; count: number }[], label: (k: string) => string) => {
    $(id).innerHTML = rows.length
      ? rows.map((r) => `<tr><td>${esc(label(r.key))}</td><td class="num">${r.count}</td></tr>`).join('')
      : '<tr><td class="muted">Pas encore de données.</td></tr>';
  };
  table('pages', data.pages ?? [], (k) => PAGE_NAMES[k] ?? k.replace(/^\/(en\/)?tools\//, (_m: string, en: string) => (en ? 'EN · ' : '')).replace('.html', ''));
  table('refs', data.refs ?? [], (k) => (k === '(direct)' ? 'Direct / inconnu' : k));
  const region = new Intl.DisplayNames(['fr'], { type: 'region' });
  table('countries', data.countries ?? [], (k) => {
    try {
      return `${region.of(k)} (${k})`;
    } catch {
      return k;
    }
  });
}

function renderUsers() {
  const q = ($('users-q') as HTMLInputElement).value.trim().toLowerCase();
  const list = data.users.filter((u: any) => !q || (u.email ?? '').toLowerCase().includes(q) || (u.name ?? '').toLowerCase().includes(q));
  $('users-count').textContent = `${list.length}`;
  $('users').innerHTML =
    '<tr><th>E-mail</th><th>Nom</th><th>Inscrit</th><th>Dernière activité</th><th class="num">Exports</th><th class="num">Achats</th><th class="num">Dépensé</th><th>1er export offert</th><th>Pass</th></tr>' +
    list
      .map(
        (u: any) =>
          `<tr><td>${esc(u.email ?? u.uid)}</td><td>${esc(u.name ?? '')}</td><td>${date(u.createdAt)}</td><td>${ago(u.lastSeenAt)}</td>` +
          `<td class="num">${u.jobs}</td><td class="num">${u.purchases}</td><td class="num">${eur(u.spentCents)}</td>` +
          `<td>${u.freeExportUsed ? '<span class="pill">utilisé</span>' : '<span class="pill ok">disponible</span>'}</td>` +
          `<td>${u.pass ? `<span class="pill ok">${u.pass.kind === 'year' ? '1 an' : '30 j'} → ${new Date(u.pass.end).toLocaleDateString('fr-FR')}</span>` : '–'}</td></tr>`,
      )
      .join('');
}

function renderPayments() {
  $('pay-count').textContent = `${data.payments.length}`;
  const KINDS: Record<string, string> = {
    export: 'Export', image3d: 'Figure IA', pro_monthly: 'Pro mensuel', pro_yearly: 'Pro annuel', business_monthly: 'Business', credits: 'Crédits', pass30: 'Pass 30 j', year: 'Pass 1 an',
  };
  const kind = (k: string) => KINDS[k] ?? k;
  $('payments').innerHTML =
    '<tr><th>Date</th><th>Type</th><th class="num">Montant</th><th>Client</th><th>Référence</th></tr>' +
    (data.payments.length
      ? data.payments
          .map((p: any) => `<tr><td>${date(p.at)}</td><td>${kind(p.kind)}</td><td class="num">${eur(p.cents)}</td><td>${esc(p.email ?? p.uid ?? '–')}</td><td class="muted">${esc(p.ref)}</td></tr>`)
          .join('')
      : '<tr><td colspan="5" class="muted">Aucun paiement pour l’instant.</td></tr>');
}

/** Contact form messages, newest first, with a reply link. */
function renderMessages() {
  const list = data.messages ?? [];
  $('msg-count').textContent = `${list.length}`;
  const topic: Record<string, string> = { question: 'Question', bug: 'Fichier', billing: 'Paiement', idea: 'Idée', press: 'Presse' };
  $('messages').innerHTML =
    '<tr><th>Date</th><th>De</th><th>Sujet</th><th>Message</th><th>Page</th></tr>' +
    (list.length
      ? list
          .map(
            (m: any) =>
              `<tr><td>${date(m.at)}</td><td><a href="mailto:${esc(m.email)}?subject=SplitSTL">${esc(m.email)}</a></td><td>${esc(topic[m.topic] ?? m.topic)} · ${esc(m.lang)}</td>` +
              `<td style="white-space:pre-wrap;max-width:520px">${esc(m.message)}</td><td class="muted">${esc(m.page)} ${esc(m.country ?? '')}</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="5" class="muted">Aucun message.</td></tr>');
}

function renderJobs() {
  const q = ($('jobs-q') as HTMLInputElement).value.trim().toLowerCase();
  const list = data.jobs.filter((j: any) => !q || `${j.name} ${j.email ?? ''} ${j.status} ${j.via ?? ''}`.toLowerCase().includes(q));
  $('jobs-count').textContent = `${list.length}`;
  const st = (j: any) =>
    j.status === 'error'
      ? `<span class="pill err" title="${esc(j.error)}">erreur</span>`
      : j.status !== 'done'
        ? `<span class="pill warn">${esc(j.status)}</span>`
        : j.paid
          ? `<span class="pill ok">${esc(j.via ?? 'payé')}</span>`
          : '<span class="pill">non payé</span>';
  $('jobs').innerHTML =
    '<tr><th>Date</th><th>Modèle</th><th>Client</th><th class="num">Pièces</th><th class="num">Prix</th><th>État</th><th class="num">ZIP</th></tr>' +
    list
      .map(
        (j: any) =>
          `<tr><td>${date(j.createdAt)}</td><td>${esc(j.name)}</td><td>${esc(j.email ?? 'anonyme')}</td><td class="num">${j.parts ?? '–'}</td>` +
          `<td class="num">${j.priceCents ? eur(j.priceCents) : '–'}</td><td>${st(j)}</td><td class="num">${j.mb != null ? j.mb + ' Mo' : '–'}</td></tr>`,
      )
      .join('');
}

main().catch((e) => {
  $('error').hidden = false;
  $('error').textContent = 'Erreur : ' + e;
});
