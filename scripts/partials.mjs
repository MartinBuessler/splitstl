// HTML shared by the home page and the tool pages: account button/menu and the sign-in / exports dialogs.
import { footerTools, mobileMenu, toolsMenu } from './tool-catalog.mjs';
export const ACCOUNT = `<div class="account" id="account" hidden>
        <button type="button" class="btn btn-sm" id="account-btn" data-i18n="account.signin">Se connecter</button>
        <div class="account-menu" id="account-menu" hidden>
          <div class="account-email" id="account-email"></div>
          <div class="account-pass" id="account-pass" hidden></div>
          <button type="button" id="menu-pro" data-i18n="account.goPro" hidden>Passer Pro</button>
          <button type="button" id="menu-manage" data-i18n="account.manage" hidden>Gérer mon abonnement</button>
          <button type="button" id="menu-exports" data-i18n="account.exports">Mes exports</button>
          <a href="/tools/image-to-3d.html#history" data-i18n="account.figures">Mes figures 3D</a>
          <a href="/admin.html" id="menu-admin" data-i18n="account.admin" hidden>Tableau de bord admin</a>
          <button type="button" id="menu-signout" data-i18n="account.signout">Se déconnecter</button>
        </div>
      </div>`;

export const PRO_DIALOG = `<dialog id="pro-dialog" class="dialog">
      <form method="dialog" class="signin">
        <h3 data-i18n="pro.title">SplitSTL Pro</h3>
        <p class="hint" id="pro-reason"></p>
        <ul class="pro-list"><li data-i18n="pro.b1"></li><li data-i18n="pro.b2"></li><li data-i18n="pro.b3"></li><li data-i18n="pro.b4"></li></ul>
        <label class="check-line"><input type="checkbox" id="pro-waiver" /><span data-i18n="pro.waiver"></span></label>
        <div class="pro-plans">
          <button type="button" class="btn btn-primary btn-block pro-plan" id="pro-monthly"><span data-i18n="plan.monthly"></span><small id="pro-monthly-price"></small></button>
          <button type="button" class="btn btn-block pro-plan" id="pro-yearly"><span data-i18n="plan.yearlySave"></span><small id="pro-yearly-price"></small></button>
          <button type="button" class="btn btn-block btn-ghost pro-plan pro-business" id="pro-business"><span data-i18n="plan.business"></span><small id="pro-business-price"></small></button>
        </div>
        <p class="pro-biz-hint" data-i18n="pro.bizHint"></p>
        <p class="notice" id="pro-status" hidden></p>
        <p class="pro-promise" data-i18n="pro.promise"></p>
        <div class="row end"><button value="cancel" class="btn btn-ghost btn-sm" data-i18n="demo.cancel">Annuler</button></div>
      </form>
    </dialog>`;

export const DIALOGS = `<dialog id="signin-dialog" class="dialog">
      <form method="dialog" class="signin">
        <h3 data-i18n="signin.title">Connexion à SplitSTL</h3>
        <p class="hint" id="signin-reason"></p>
        <button type="button" class="btn btn-block btn-google" id="signin-google">
          <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
          <span data-i18n="signin.google">Continuer avec Google</span>
        </button>
        <div class="or"><span data-i18n="signin.or">ou</span></div>
        <label class="field"><span data-i18n="signin.email">Adresse e-mail</span><input id="signin-email" class="text-input" type="email" autocomplete="email" inputmode="email" /></label>
        <button type="button" class="btn btn-primary btn-block" id="signin-send" data-i18n="signin.sendLink">Recevoir un lien de connexion</button>
        <p class="notice ok" id="signin-status" hidden></p>
        <p class="hint center" data-i18n-html="signin.terms"></p>
        <div class="row end"><button value="cancel" class="btn btn-ghost btn-sm" data-i18n="demo.cancel">Annuler</button></div>
      </form>
    </dialog>
    <dialog id="exports-dialog" class="dialog dialog-wide">
      <form method="dialog">
        <div class="row between"><h3 data-i18n="account.exports">Mes exports</h3><button value="close" class="btn btn-ghost btn-sm" aria-label="Close">✕</button></div>
        <div class="exports-list" id="exports-list"></div>
      </form>
    </dialog>`;

/** Logo: a portico whose middle column is split in two, the lab's two trades (heritage and splitting). */
export const ICON =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="5" fill="var(--accent)" /><path d="M5.5 12.2 16 6l10.5 6.2z" fill="#fff" /><rect x="7.5" y="14" width="3.2" height="10" fill="#fff" /><rect x="14.4" y="14" width="3.2" height="4.4" fill="#fff" /><rect x="14.4" y="19.6" width="3.2" height="4.4" fill="#fff" /><rect x="21.3" y="14" width="3.2" height="10" fill="#fff" /><rect x="5.5" y="25.2" width="21" height="1.9" fill="#fff" /></svg>';
export const WORDMARK = '<span class="brand-word"><span>Split<b>STL</b></span><small data-i18n="brand.sub">Laboratoire 3D du patrimoine</small></span>';

/** Public source of SplitSTL (AGPL-3.0-or-later). */
export const SOURCE_URL = 'https://github.com/MartinBuessler/splitstl';

/** Header link to the source (icon only under 860 px; the label stays for screen readers). */
export const GH_LINK = `<a class="gh-link" href="${SOURCE_URL}" rel="noopener"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg><span data-i18n="nav.code">Code source</span></a>`;

export const LANG_TOGGLE =
  '<div class="lang-toggle" role="group" aria-label="Language"><button type="button" data-lang="fr">FR</button><button type="button" data-lang="en">EN</button><button type="button" data-lang="de">DE</button></div>';

/** Links of the phone menu (the top links are hidden under 860 px). */
export const MOBILE_LINKS = [
  ['/app.html', 'nav.splitter'],
  ['/tools/photo-scan.html', 'nav.scan'],
  ['/research.html', 'nav.research'],
  ['/tools/', 'footer.tools'],
  ['/printers/', 'nav.printers'],
  ['/guides/', 'nav.guides'],
  ['/#pricing', 'nav.pricing'],
];

/** Header of the generated pages (tools, guides, printers, about). `account` adds the sign-in button and menu. */
export const header = ({ account = true } = {}) => `<header class="topbar">
      <a class="brand" href="/" aria-label="SplitSTL">${ICON}${WORDMARK}</a>
      <nav class="topnav">
        <a href="/app.html" data-i18n="nav.splitter">Découper</a>
        <a href="/tools/photo-scan.html" data-i18n="nav.scan">Scanner</a>
        ${toolsMenu()}
        <a href="/research.html" data-i18n="nav.research">Méthodes</a>
        <a href="/guides/" data-i18n="nav.guides">Guides</a>
        <a href="/#pricing" data-i18n="nav.pricing">Tarifs</a>
      </nav>
      <div class="spacer"></div>
      ${GH_LINK}
      ${LANG_TOGGLE}
      ${account ? ACCOUNT : ''}
      <a class="btn btn-primary btn-sm hide-sm" href="/app.html" data-i18n="nav.open">Ouvrir l'éditeur</a>
      ${mobileMenu(MOBILE_LINKS)}
    </header>`;

export const FOOTER = `<footer class="footer footer-big">
      <div class="footer-brand"><a class="brand" href="/">${ICON}${WORDMARK}</a><p data-i18n="footer.tagline"></p><p class="copy">© 2026 SplitSTL</p></div>
      <div class="footer-cols">${footerTools()}<div class="footer-col"><span class="footer-h" data-i18n="footer.site">SplitSTL</span>
        <a href="/research.html" data-i18n="footer.research">Méthodes et références</a>
        <a href="/tools/" data-i18n="footer.tools">Tous les outils</a>
        <a href="/guides/" data-i18n="footer.guides">Guides</a>
        <a href="/printers/" data-i18n="footer.printers">Par imprimante</a>
        <a href="/about.html" data-i18n="footer.about">À propos</a>
        <a href="/about.html#contact" data-i18n="footer.contact">Contact</a>
        <a href="/legal.html#mentions" data-i18n="footer.legal">Mentions légales</a>
        <a href="/legal.html#cgv" data-i18n="footer.terms">CGV</a>
        <a href="/legal.html#privacy" data-i18n="footer.privacy">Confidentialité</a>
        <a href="${SOURCE_URL}" rel="noopener" data-i18n="footer.source">Code source (AGPL)</a></div>
      </div>
    </footer>`;

/** Fonts and styles shared by the generated pages. */
export const HEAD_COMMON = `<meta name="theme-color" content="#ffffff" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="preload" href="/fonts/source-serif-4-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/src/client/styles.css" />
    <link rel="stylesheet" href="/src/client/landing.css" />
    <link rel="stylesheet" href="/src/client/account.css" />
    <link rel="stylesheet" href="/src/client/tools.css" />
    <link rel="stylesheet" href="/src/client/museum.css" />`;
