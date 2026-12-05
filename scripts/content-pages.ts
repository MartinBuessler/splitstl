// Generates the content pages in French, English and German: guides, printer pages, their two hubs and "About".
// Data: scripts/content/*.mjs (guides-*.mjs, printers.mjs, about.mjs). Output: guides/, printers/, about.html and
// the same under en/ and de/, plus content-pages.json (read by vite.config.ts for the build and the sitemap).
// usage: npm run content:pages   (the site build runs it too)
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { autoGrid } from '../src/shared/plan';
import type { Vec3 } from '../src/shared/types';
import { ABOUT } from './content/about.mjs';
import { EXAMPLES, PRINTER_PAGES } from './content/printers.mjs';
import { FOOTER, HEAD_COMMON, header, SOURCE_URL } from './partials.mjs';

const BIBTEX = `@software{splitstl,
  author  = {Buessler, Martin},
  title   = {SplitSTL},
  year    = {2026},
  url     = {${SOURCE_URL}},
  license = {AGPL-3.0-or-later}
}`;
import { REFS, RESEARCH, SEC_IDS, SOFTWARE } from './content/research.mjs';

type Lang = 'fr' | 'en' | 'de';
const LANGS: Lang[] = ['fr', 'en', 'de'];
const pre = (l: Lang) => (l === 'fr' ? '' : l + '/');
const TODAY = new Date().toISOString().slice(0, 10);
const MARGIN = 5; // the editor's default safety margin, mm

interface Section { id: string; h2: string; html: string }
interface Faq { q: string; a: string }
interface GuideText { title: string; desc: string; h1: string; lead: string; sections: Section[]; faq: Faq[] }
interface Guide { slug: string; updated: string; cta: 'split' | 'repair' | 'image3d' | 'tools'; related?: string[]; printers?: string[]; fr: GuideText; en: GuideText; de: GuideText }
interface Hub { title: string; desc: string; h1: string; lead: string }

// ---------------------------------------------------------------- data
const GUIDES: Guide[] = [];
let GUIDES_HUB: Record<Lang, Hub> | null = null;
let PRINTERS_HUB: Record<Lang, Hub> | null = null;
for (const f of readdirSync('scripts/content').filter((n) => /^guides-.*\.mjs$/.test(n)).sort()) {
  const m = await import(pathToFileURL(resolve('scripts/content', f)).href);
  GUIDES.push(...(m.GUIDES ?? []));
  GUIDES_HUB ??= m.GUIDES_HUB ?? null;
  PRINTERS_HUB ??= m.PRINTERS_HUB ?? null;
}

const T: Record<Lang, Record<string, string>> = {
  fr: {
    home: 'Accueil', guides: 'Guides', printers: 'Imprimantes', updated: 'Mis à jour le', faq: 'Questions fréquentes', related: 'À lire aussi',
    printersFor: 'Pages imprimantes utiles', contents: 'Sommaire',
    'cta.split.h': 'Découpez votre modèle en ligne', 'cta.split.p': 'Choisissez votre imprimante, SplitSTL calcule les coupes, perce les chevilles ou les aimants, grave les numéros et prépare les plateaux 3MF. Aperçu gratuit, 1er export offert.', 'cta.split.b': 'Ouvrir l’éditeur',
    'cta.repair.h': 'Réparer un fichier cassé', 'cta.repair.p': 'Importez le fichier dans l’éditeur : s’il n’est pas étanche, SplitSTL propose de le reconstruire sur notre GPU (compte gratuit).', 'cta.repair.b': 'Ouvrir l’éditeur',
    'cta.image3d.h': 'Une photo, une figurine', 'cta.image3d.p': 'Transformez une image en modèle 3D imprimable, puis découpez-le si besoin.', 'cta.image3d.b': 'Essayer Image en 3D',
    'cta.tools.h': 'Outils gratuits pour l’impression 3D', 'cta.tools.p': 'Visionneuse STL, convertisseur, lithophanie, texte 3D, test de tolérance et calculateurs, dans votre navigateur.', 'cta.tools.b': 'Voir les outils',
    'p.title': 'Découper un STL pour {name} ({x} × {y} × {z} mm) · SplitSTL',
    'p.desc': 'Modèle trop grand pour votre {name} ? Volume {x} × {y} × {z} mm : SplitSTL le découpe en pièces qui tiennent, avec chevilles ou aimants et plateaux 3MF.',
    'p.h1': 'Découper un modèle trop grand pour la {name}',
    'p.lead': 'La {name} imprime jusqu’à {x} × {y} × {z} mm. SplitSTL découpe votre modèle en pièces qui y tiennent, avec chevilles ou aimants, numéros gravés et plateaux 3MF prêts à trancher.',
    'p.cta': 'Découper pour la {short}', 'p.check': 'Vérifier si mon fichier tient',
    'p.volume.h': 'Volume d’impression de la {name}',
    'p.volume.p': 'Plateau de {x} × {y} mm, hauteur {z} mm. En gardant {m} mm de marge, chaque pièce doit tenir dans {ex} × {ey} × {ez} mm. Les pièces pouvant être tournées sur le plateau, SplitSTL choisit aussi l’orientation : un objet long et plat peut aller jusqu’à environ {diag} mm en diagonale.',
    'p.examples.h': 'Combien de pièces pour vos projets ?', 'p.examples.p': 'Nombre de pièces minimal avec une découpe en grille, pièces orientées au mieux sur le plateau ({m} mm de marge).',
    'p.col.object': 'Objet', 'p.col.size': 'Dimensions', 'p.col.parts': 'Pièces',
    'ex.helmet': 'Casque de cosplay', 'ex.vase': 'Vase de 50 cm', 'ex.bust': 'Buste grandeur nature', 'ex.statue': 'Statue de 1 m', 'ex.sword': 'Épée de 1 m', 'ex.sign': 'Enseigne murale 80 cm',
    'p.calc.h': 'Votre modèle', 'p.calc.p': 'Entrez les dimensions de votre modèle pour estimer le nombre de pièces.', 'p.calc.w': 'Largeur', 'p.calc.d': 'Profondeur', 'p.calc.hh': 'Hauteur', 'p.calc.out': 'Environ {n} pièces sur la {short}.', 'p.calc.one': 'Votre modèle tient en une seule pièce sur la {short}.',
    'p.tips.h': 'Conseils pour la {short}',
    'p.tips.fdm': '<ul><li>Gardez 5 mm de marge : la jupe, la bordure et le nettoyage de buse prennent de la place.</li><li>Pour les pièces qui se démontent, préférez des aimants (6 × 3 mm est un bon standard) ; pour un assemblage définitif, des chevilles de 5 mm et de la colle.</li><li>Imprimez d’abord l’éprouvette de jeu fournie dans l’export pour régler le serrage des chevilles.</li><li>Posez chaque pièce sur sa face de coupe : c’est la plus grande surface plane, l’adhérence est meilleure et il faut moins de supports.</li></ul>',
    'p.tips.resin': '<ul><li>Sur une imprimante résine, évidez les grosses pièces et ajoutez des trous d’évacuation : moins de résine, moins de ventouse.</li><li>Les pièces restent petites : comptez plus de pièces qu’en FDM et collez-les à la cyanoacrylate.</li><li>Les chevilles fines (3 à 4 mm) suffisent ; vérifiez le jeu avec l’éprouvette fournie, la résine pardonne moins qu’un filament.</li><li>Inclinez les pièces dans votre slicer résine après l’export : la face de coupe reste la meilleure référence d’orientation.</li></ul>',
    'p.compare.h': 'Le même casque sur d’autres imprimantes',
    'p.q1': 'Quelle est la taille d’impression maximale de la {name} ?', 'p.a1': 'Le volume d’impression de la {name} est de {x} × {y} × {z} mm. Au-delà, il faut réduire l’échelle ou découper le modèle en plusieurs pièces.',
    'p.q2': 'En combien de pièces imprimer un casque de cosplay sur la {short} ?', 'p.a2': 'Un casque d’environ 24 × 28 × 30 cm demande au minimum {helmetParts} sur la {short} avec une découpe en grille. La découpe aux articulations de SplitSTL Pro peut placer les coupes le long des lignes du casque.',
    'p.q3': 'Comment assembler les pièces imprimées ?', 'p.a3': 'SplitSTL perce des trous de chevilles alignés (chevilles imprimées fournies), ou des logements d’aimants, et grave le numéro de chaque pièce sur sa face de coupe. Un guide d’assemblage illustré est inclus dans l’export.',
    'ph.col.printer': 'Imprimante', 'ph.col.volume': 'Volume (mm)', 'ph.type.resin': 'résine',
    'about.form.h': 'Écrire un message', 'about.form.email': 'Votre e-mail', 'about.form.topic': 'Sujet', 'about.form.msg': 'Message', 'about.form.send': 'Envoyer',
    'about.topic.question': 'Question', 'about.topic.bug': 'Problème avec un fichier', 'about.topic.billing': 'Paiement ou abonnement', 'about.topic.idea': 'Idée d’outil', 'about.topic.press': 'Presse ou partenariat',
  },
  en: {
    home: 'Home', guides: 'Guides', printers: 'Printers', updated: 'Updated', faq: 'Frequently asked questions', related: 'Read next',
    printersFor: 'Useful printer pages', contents: 'Contents',
    'cta.split.h': 'Split your model online', 'cta.split.p': 'Pick your printer: SplitSTL computes the cuts, adds pin or magnet holes, engraves part numbers and lays out 3MF plates. Free preview, first export free.', 'cta.split.b': 'Open the editor',
    'cta.repair.h': 'Repair a broken file', 'cta.repair.p': 'Import the file in the editor: if it is not watertight, SplitSTL offers to rebuild it on our GPU (free account).', 'cta.repair.b': 'Open the editor',
    'cta.image3d.h': 'From a photo to a figure', 'cta.image3d.p': 'Turn an image into a printable 3D model, then split it if needed.', 'cta.image3d.b': 'Try Image to 3D',
    'cta.tools.h': 'Free 3D printing tools', 'cta.tools.p': 'STL viewer, converter, lithophane maker, 3D text, tolerance test and calculators, in your browser.', 'cta.tools.b': 'See the tools',
    'p.title': 'Split STL for the {name} ({x} × {y} × {z} mm) · SplitSTL',
    'p.desc': 'Model too big for your {name}? Build volume {x} × {y} × {z} mm: SplitSTL splits it into parts that fit, with pins or magnets and 3MF plates.',
    'p.h1': 'Split a model that is too big for the {name}',
    'p.lead': 'The {name} prints up to {x} × {y} × {z} mm. SplitSTL splits your model into parts that fit, with pins or magnets, engraved part numbers and 3MF plates ready to slice.',
    'p.cta': 'Split for the {short}', 'p.check': 'Check if my file fits',
    'p.volume.h': 'Build volume of the {name}',
    'p.volume.p': 'Build plate {x} × {y} mm, height {z} mm. Keeping a {m} mm margin, each part must fit in {ex} × {ey} × {ez} mm. Parts can be turned on the plate, so SplitSTL also picks the orientation: a long, flat object can reach about {diag} mm along the diagonal.',
    'p.examples.h': 'How many parts for your projects?', 'p.examples.p': 'Minimum number of parts with a grid split, each part oriented to fit the plate ({m} mm margin).',
    'p.col.object': 'Object', 'p.col.size': 'Size', 'p.col.parts': 'Parts',
    'ex.helmet': 'Cosplay helmet', 'ex.vase': '50 cm vase', 'ex.bust': 'Life-size bust', 'ex.statue': '1 m statue', 'ex.sword': '1 m sword', 'ex.sign': '80 cm wall sign',
    'p.calc.h': 'Your model', 'p.calc.p': 'Enter your model’s size to estimate the number of parts.', 'p.calc.w': 'Width', 'p.calc.d': 'Depth', 'p.calc.hh': 'Height', 'p.calc.out': 'About {n} parts on the {short}.', 'p.calc.one': 'Your model fits in one piece on the {short}.',
    'p.tips.h': 'Tips for the {short}',
    'p.tips.fdm': '<ul><li>Keep a 5 mm margin: the skirt, brim and nozzle wipe need room.</li><li>For parts you want to take apart, use magnets (6 × 3 mm is a good standard); for a permanent build, 5 mm pins and glue.</li><li>Print the fit-test coupon included in the export first to tune how tight the pins are.</li><li>Lay each part on its cut face: it is the largest flat surface, so adhesion is better and fewer supports are needed.</li></ul>',
    'p.tips.resin': '<ul><li>On a resin printer, hollow large parts and add drain holes: less resin and less suction.</li><li>Parts stay small: expect more parts than on an FDM printer and glue them with cyanoacrylate.</li><li>Thin pins (3 to 4 mm) are enough; check the fit with the coupon, resin is less forgiving than filament.</li><li>Tilt the parts in your resin slicer after export: the cut face is still the best orientation reference.</li></ul>',
    'p.compare.h': 'The same helmet on other printers',
    'p.q1': 'What is the maximum print size of the {name}?', 'p.a1': 'The build volume of the {name} is {x} × {y} × {z} mm. Anything bigger has to be scaled down or split into several parts.',
    'p.q2': 'How many parts for a cosplay helmet on the {short}?', 'p.a2': 'A helmet of about 24 × 28 × 30 cm needs at least {helmetParts} on the {short} with a grid split. The natural-joint split of SplitSTL Pro can follow the helmet’s design lines instead.',
    'p.q3': 'How do I join the printed parts?', 'p.a3': 'SplitSTL drills aligned pin holes (printable pins included) or magnet pockets, and engraves each part’s number on its cut face. An illustrated assembly guide comes with the export.',
    'ph.col.printer': 'Printer', 'ph.col.volume': 'Build volume (mm)', 'ph.type.resin': 'resin',
    'about.form.h': 'Send a message', 'about.form.email': 'Your email', 'about.form.topic': 'Topic', 'about.form.msg': 'Message', 'about.form.send': 'Send',
    'about.topic.question': 'Question', 'about.topic.bug': 'Problem with a file', 'about.topic.billing': 'Payment or subscription', 'about.topic.idea': 'Tool idea', 'about.topic.press': 'Press or partnership',
  },
  de: {
    home: 'Startseite', guides: 'Anleitungen', printers: 'Drucker', updated: 'Aktualisiert am', faq: 'Häufige Fragen', related: 'Weiterlesen',
    printersFor: 'Passende Druckerseiten', contents: 'Inhalt',
    'cta.split.h': 'Modell online teilen', 'cta.split.p': 'Wählen Sie Ihren Drucker: SplitSTL berechnet die Schnitte, setzt Passstift- oder Magnetlöcher, graviert Teilenummern und erstellt 3MF-Druckplatten. Vorschau kostenlos, erster Export gratis.', 'cta.split.b': 'Editor öffnen',
    'cta.repair.h': 'Defekte Datei reparieren', 'cta.repair.p': 'Importieren Sie die Datei im Editor: Ist sie nicht wasserdicht, bietet SplitSTL an, sie auf unserer GPU neu aufzubauen (kostenloses Konto).', 'cta.repair.b': 'Editor öffnen',
    'cta.image3d.h': 'Vom Foto zur Figur', 'cta.image3d.p': 'Verwandeln Sie ein Bild in ein druckbares 3D-Modell und teilen Sie es bei Bedarf.', 'cta.image3d.b': 'Bild zu 3D testen',
    'cta.tools.h': 'Kostenlose 3D-Druck-Tools', 'cta.tools.p': 'STL-Viewer, Konverter, Lithophanie, 3D-Text, Toleranztest und Rechner, direkt im Browser.', 'cta.tools.b': 'Tools ansehen',
    'p.title': 'STL teilen für {name} ({x} × {y} × {z} mm) · SplitSTL',
    'p.desc': 'Modell zu groß für Ihren {name}? Bauraum {x} × {y} × {z} mm: SplitSTL teilt es in passende Teile, mit Passstiften oder Magneten und 3MF-Platten.',
    'p.h1': 'Ein zu großes Modell für den {name} teilen',
    'p.lead': 'Der {name} druckt bis {x} × {y} × {z} mm. SplitSTL teilt Ihr Modell in Teile, die hineinpassen, mit Passstiften oder Magneten, gravierten Teilenummern und druckfertigen 3MF-Platten.',
    'p.cta': 'Für den {short} teilen', 'p.check': 'Prüfen, ob meine Datei passt',
    'p.volume.h': 'Bauraum des {name}',
    'p.volume.p': 'Druckbett {x} × {y} mm, Höhe {z} mm. Mit {m} mm Rand muss jedes Teil in {ex} × {ey} × {ez} mm passen. Teile dürfen auf dem Bett gedreht werden, daher wählt SplitSTL auch die Ausrichtung: Ein langes, flaches Objekt kann diagonal etwa {diag} mm erreichen.',
    'p.examples.h': 'Wie viele Teile für Ihre Projekte?', 'p.examples.p': 'Mindestanzahl der Teile bei einer Rasteraufteilung, jedes Teil optimal auf dem Bett ausgerichtet ({m} mm Rand).',
    'p.col.object': 'Objekt', 'p.col.size': 'Maße', 'p.col.parts': 'Teile',
    'ex.helmet': 'Cosplay-Helm', 'ex.vase': 'Vase, 50 cm', 'ex.bust': 'Lebensgroße Büste', 'ex.statue': 'Statue, 1 m', 'ex.sword': 'Schwert, 1 m', 'ex.sign': 'Wandschild, 80 cm',
    'p.calc.h': 'Ihr Modell', 'p.calc.p': 'Geben Sie die Maße Ihres Modells ein, um die Anzahl der Teile zu schätzen.', 'p.calc.w': 'Breite', 'p.calc.d': 'Tiefe', 'p.calc.hh': 'Höhe', 'p.calc.out': 'Etwa {n} Teile auf dem {short}.', 'p.calc.one': 'Ihr Modell passt in einem Stück auf den {short}.',
    'p.tips.h': 'Tipps für den {short}',
    'p.tips.fdm': '<ul><li>Lassen Sie 5 mm Rand: Skirt, Brim und Düsenreinigung brauchen Platz.</li><li>Für zerlegbare Teile eignen sich Magnete (6 × 3 mm ist ein guter Standard); für eine feste Verbindung 5-mm-Passstifte und Kleber.</li><li>Drucken Sie zuerst das mitgelieferte Passungs-Prüfstück, um den Sitz der Stifte einzustellen.</li><li>Legen Sie jedes Teil auf seine Schnittfläche: Sie ist die größte ebene Fläche, haftet besser und braucht weniger Stützen.</li></ul>',
    'p.tips.resin': '<ul><li>Auf einem Resin-Drucker große Teile aushöhlen und Ablauflöcher setzen: weniger Harz, weniger Saugnapf-Effekt.</li><li>Die Teile bleiben klein: Rechnen Sie mit mehr Teilen als beim FDM-Druck und kleben Sie sie mit Sekundenkleber.</li><li>Dünne Stifte (3 bis 4 mm) reichen; prüfen Sie die Passung mit dem Prüfstück, Harz verzeiht weniger als Filament.</li><li>Neigen Sie die Teile nach dem Export im Resin-Slicer: Die Schnittfläche bleibt die beste Bezugsfläche.</li></ul>',
    'p.compare.h': 'Derselbe Helm auf anderen Druckern',
    'p.q1': 'Wie groß kann der {name} maximal drucken?', 'p.a1': 'Der Bauraum des {name} beträgt {x} × {y} × {z} mm. Größere Objekte müssen verkleinert oder in mehrere Teile geteilt werden.',
    'p.q2': 'In wie vielen Teilen druckt man einen Cosplay-Helm auf dem {short}?', 'p.a2': 'Ein Helm von etwa 24 × 28 × 30 cm braucht auf dem {short} mit Rasteraufteilung mindestens {helmetParts}. Die Teilung an natürlichen Gelenken von SplitSTL Pro kann stattdessen den Linien des Helms folgen.',
    'p.q3': 'Wie verbinde ich die gedruckten Teile?', 'p.a3': 'SplitSTL bohrt ausgerichtete Löcher für Passstifte (druckbare Stifte inklusive) oder Magnettaschen und graviert die Nummer jedes Teils auf die Schnittfläche. Eine bebilderte Montageanleitung liegt dem Export bei.',
    'ph.col.printer': 'Drucker', 'ph.col.volume': 'Bauraum (mm)', 'ph.type.resin': 'Resin',
    'about.form.h': 'Nachricht senden', 'about.form.email': 'Ihre E-Mail', 'about.form.topic': 'Thema', 'about.form.msg': 'Nachricht', 'about.form.send': 'Senden',
    'about.topic.question': 'Frage', 'about.topic.bug': 'Problem mit einer Datei', 'about.topic.billing': 'Zahlung oder Abo', 'about.topic.idea': 'Idee für ein Tool', 'about.topic.press': 'Presse oder Partnerschaft',
  },
};

// ---------------------------------------------------------------- helpers
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (s: string, v: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
const fmt = (l: Lang, n: number) => n.toLocaleString(l === 'fr' ? 'fr-FR' : l === 'de' ? 'de-DE' : 'en-US');

/** Links in data and partials are written for the French site; English and German pages get /en/… and /de/…. */
function localize(html: string, l: Lang): string {
  if (l === 'fr') return html;
  return html
    .replace(/href="\/"/g, `href="/${l}/"`)
    .replace(/href="\/#/g, `href="/${l}/#`)
    .replace(/href="\/(tools|guides|printers)\//g, `href="/${l}/$1/`)
    .replace(/href="\/about\.html/g, `href="/${l}/about.html`)
    .replace(/href="\/research\.html/g, `href="/${l}/research.html`)
    .replace(/href="\/legal\.html#mentions"/g, `href="/legal.html#${l === 'de' ? 'impressum-de' : 'imprint-en'}"`)
    .replace(/href="\/legal\.html#cgv"/g, `href="/legal.html#${l === 'de' ? 'agb-de' : 'terms-en'}"`)
    .replace(/href="\/legal\.html#privacy"/g, `href="/legal.html#${l === 'de' ? 'datenschutz-de' : 'privacy-en'}"`);
}

const ld = (graph: unknown[]) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;
const faqLd = (faq: Faq[]) => ({ '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a.replace(/<[^>]+>/g, '') } })) });
const crumbsLd = (items: [string, string][]) => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: '__SITE_URL__/' + url })),
});

interface PageSpec { path: string; lang: Lang; title: string; desc: string; body: string; ld: string; priority: string; og?: string }
const pages: { file: string; url: string; lang: Lang; priority: string }[] = [];

/** One page in one language; `path` is the language-neutral path (e.g. guides/x.html). */
function writePage(p: PageSpec) {
  const url = pre(p.lang) + p.path;
  const alt = (l: Lang) => `__SITE_URL__/${pre(l)}${p.path}`;
  const html = `<!doctype html>
<html lang="${p.lang}" data-page-lang="${p.lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.desc)}" />
    <link rel="alternate" hreflang="fr" href="${alt('fr')}" />
    <link rel="alternate" hreflang="en" href="${alt('en')}" />
    <link rel="alternate" hreflang="de" href="${alt('de')}" />
    <link rel="alternate" hreflang="x-default" href="${alt('en')}" />
    <link rel="canonical" href="${alt(p.lang)}" />
    <meta property="og:url" content="${alt(p.lang)}" />
    <meta property="og:type" content="article" />
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.desc)}" />
    <meta property="og:image" content="__SITE_URL__/og/${p.og ?? 'splitter'}.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
    ${HEAD_COMMON}
    <link rel="stylesheet" href="/src/client/content.css" />
    ${p.ld}
  </head>
  <body>
    ${header({ account: false })}
    <main class="content-page">
${p.body}
    </main>
    ${FOOTER}
    <script type="module" src="/src/client/content.ts"></script>
  </body>
</html>
`;
  const file = url.endsWith('/') ? url + 'index.html' : url;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, localize(html, p.lang));
  pages.push({ file, url, lang: p.lang, priority: p.priority });
}

const crumbs = (l: Lang, items: [string, string | null][]) =>
  `      <div class="crumbs">${items.map(([name, href]) => (href === null ? `<span>${esc(name)}</span>` : `<a href="/${href}">${esc(name)}</a>`)).join(' › ')}</div>`;

function ctaBox(l: Lang, kind: Guide['cta'], href?: string): string {
  const t = T[l];
  const target = href ?? (kind === 'image3d' ? '/tools/image-to-3d.html' : kind === 'tools' ? '/tools/' : '/app.html');
  return `      <aside class="cta-box"><div><h2>${esc(t[`cta.${kind}.h`])}</h2><p>${esc(t[`cta.${kind}.p`])}</p></div><a class="btn btn-primary" href="${target}">${esc(t[`cta.${kind}.b`])}</a></aside>`;
}

const faqHtml = (l: Lang, faq: Faq[]) =>
  faq.length ? `      <section class="content-faq"><h2>${esc(T[l].faq)}</h2>\n${faq.map((f) => `        <details><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`).join('\n')}\n      </section>` : '';

// ---------------------------------------------------------------- printers
const printerVars = (pr: (typeof PRINTER_PAGES)[number]) => {
  const [x, y, z] = pr.bed;
  const eff = pr.bed.map((b) => b - MARGIN) as Vec3;
  return { name: pr.name, short: pr.short, x, y, z, m: MARGIN, ex: eff[0], ey: eff[1], ez: eff[2], diag: Math.floor(Math.hypot(eff[0], eff[1]) - 10), eff };
};
const partsFor = (size: number[], eff: Vec3) => autoGrid(size as Vec3, eff, true).reduce((a, b) => a * b, 1);

for (const l of LANGS) {
  const t = T[l];
  for (const pr of PRINTER_PAGES) {
    const v = printerVars(pr);
    const helmet = partsFor(EXAMPLES[0].size, v.eff);
    const PARTS = { fr: ['pièce', 'pièces'], en: ['part', 'parts'], de: ['Teil', 'Teile'] }[l];
    const vars = { ...v, helmet, helmetParts: `${helmet} ${PARTS[helmet > 1 ? 1 : 0]}` };
    const rows = EXAMPLES.map((e) => `<tr><td>${esc(t['ex.' + e.key])}</td><td>${e.size.map((n) => fmt(l, n)).join(' × ')} mm</td><td><strong>${partsFor(e.size, v.eff)}</strong></td></tr>`).join('');
    const others = PRINTER_PAGES.filter((o) => o.slug !== pr.slug && o.type === pr.type)
      .map((o) => ({ o, n: partsFor(EXAMPLES[0].size, printerVars(o).eff) }))
      .sort((a, b) => a.o.bed[0] * a.o.bed[1] * a.o.bed[2] - b.o.bed[0] * b.o.bed[1] * b.o.bed[2])
      .filter((_, i, arr) => arr.length <= 6 || i % Math.ceil(arr.length / 6) === 0)
      .slice(0, 6);
    const faq: Faq[] = [1, 2, 3].map((i) => ({ q: fill(t[`p.q${i}`], vars), a: fill(t[`p.a${i}`], vars) }));
    const guides = GUIDES.filter((g) => g.printers?.includes(pr.slug));
    const body = [
      crumbs(l, [[t.home, pre(l)], [t.printers, pre(l) + 'printers/'], [pr.name, null]]),
      `      <h1>${esc(fill(t['p.h1'], vars))}</h1>`,
      `      <p class="lead">${esc(fill(t['p.lead'], vars))}</p>`,
      `      <div class="row"><a class="btn btn-primary" href="/app.html?printer=${pr.preset}">${esc(fill(t['p.cta'], vars))}</a><a class="btn" href="/tools/stl-viewer.html">${esc(t['p.check'])}</a></div>`,
      `      <section><h2>${esc(fill(t['p.volume.h'], vars))}</h2><p>${esc(fill(t['p.volume.p'], vars))}</p></section>`,
      `      <section class="printer-calc" data-bed="${pr.bed.join(',')}" data-margin="${MARGIN}" data-out="${esc(fill(t['p.calc.out'], vars))}" data-one="${esc(fill(t['p.calc.one'], vars))}"><h2>${esc(t['p.calc.h'])}</h2><p>${esc(t['p.calc.p'])}</p>
        <div class="grid3"><label class="field"><span>${esc(t['p.calc.w'])}</span><div class="input-unit"><input type="number" min="1" value="400" data-dim="0" /><em>mm</em></div></label><label class="field"><span>${esc(t['p.calc.d'])}</span><div class="input-unit"><input type="number" min="1" value="300" data-dim="1" /><em>mm</em></div></label><label class="field"><span>${esc(t['p.calc.hh'])}</span><div class="input-unit"><input type="number" min="1" value="600" data-dim="2" /><em>mm</em></div></label></div>
        <p class="calc-out" data-result></p></section>`,
      `      <section><h2>${esc(t['p.examples.h'])}</h2><p>${esc(fill(t['p.examples.p'], vars))}</p><div class="scroll"><table><thead><tr><th>${esc(t['p.col.object'])}</th><th>${esc(t['p.col.size'])}</th><th>${esc(t['p.col.parts'])}</th></tr></thead><tbody>${rows}</tbody></table></div></section>`,
      `      <section><h2>${esc(fill(t['p.tips.h'], vars))}</h2>${pr.type === 'resin' ? t['p.tips.resin'] : t['p.tips.fdm']}</section>`,
      others.length
        ? `      <section><h2>${esc(t['p.compare.h'])}</h2><ul class="link-list">${others.map(({ o, n }) => `<li><a href="/printers/${o.slug}.html">${esc(o.name)}</a> · ${o.bed.join(' × ')} mm · <strong>${n}</strong></li>`).join('')}</ul></section>`
        : '',
      guides.length ? `      <section><h2>${esc(t.related)}</h2><ul class="link-list">${guides.map((g) => `<li><a href="/guides/${g.slug}.html">${esc(g[l].h1)}</a></li>`).join('')}</ul></section>` : '',
      faqHtml(l, faq),
      ctaBox(l, 'split', `/app.html?printer=${pr.preset}`),
    ].filter(Boolean).join('\n');
    writePage({
      path: `printers/${pr.slug}.html`, lang: l, title: fill(t['p.title'], vars), desc: fill(t['p.desc'], vars), body, priority: '0.6', og: `printer-${pr.slug}`,
      ld: ld([
        crumbsLd([[t.home, pre(l)], [t.printers, pre(l) + 'printers/'], [pr.name, `${pre(l)}printers/${pr.slug}.html`]]),
        { '@type': 'WebPage', name: fill(t['p.h1'], vars), description: fill(t['p.desc'], vars), inLanguage: l, dateModified: TODAY, about: { '@type': 'Product', name: pr.name, brand: { '@type': 'Brand', name: pr.brand } } },
        faqLd(faq),
      ]),
    });
  }

  // Printers hub, grouped by brand.
  const hub = PRINTERS_HUB?.[l] ?? { title: t.printers + ' · SplitSTL', desc: t['cta.split.p'], h1: t.printers, lead: t['cta.split.p'] };
  const brands = [...new Set(PRINTER_PAGES.map((p) => p.brand))];
  writePage({
    path: 'printers/', lang: l, title: hub.title, desc: hub.desc, priority: '0.7', og: `printers-${l}`,
    body: [
      crumbs(l, [[t.home, pre(l)], [t.printers, null]]),
      `      <h1>${esc(hub.h1)}</h1>`,
      `      <p class="lead">${esc(hub.lead)}</p>`,
      ...brands.map(
        (b) =>
          `      <section><h2>${esc(b)}</h2><div class="scroll"><table><thead><tr><th>${esc(t['ph.col.printer'])}</th><th>${esc(t['ph.col.volume'])}</th><th>${esc(t['p.col.parts'])} · ${esc(t['ex.helmet'])}</th></tr></thead><tbody>${PRINTER_PAGES.filter((p) => p.brand === b)
            .map((p) => `<tr><td><a href="/printers/${p.slug}.html">${esc(p.name)}</a>${p.type === 'resin' ? ` <small>(${esc(t['ph.type.resin'])})</small>` : ''}</td><td>${p.bed.join(' × ')}</td><td>${partsFor(EXAMPLES[0].size, printerVars(p).eff)}</td></tr>`)
            .join('')}</tbody></table></div></section>`,
      ),
      ctaBox(l, 'split'),
    ].join('\n'),
    ld: ld([crumbsLd([[t.home, pre(l)], [t.printers, pre(l) + 'printers/']]), { '@type': 'CollectionPage', name: hub.h1, description: hub.desc, inLanguage: l }]),
  });
}

// ---------------------------------------------------------------- guides
for (const l of LANGS) {
  const t = T[l];
  for (const g of GUIDES) {
    const c = g[l];
    const related = (g.related ?? []).map((s) => GUIDES.find((x) => x.slug === s)).filter((x): x is Guide => !!x);
    const printers = (g.printers ?? []).map((s) => PRINTER_PAGES.find((p) => p.slug === s)).filter((x) => !!x);
    const body = [
      crumbs(l, [[t.home, pre(l)], [t.guides, pre(l) + 'guides/'], [c.h1, null]]),
      `      <article>`,
      `      <h1>${esc(c.h1)}</h1>`,
      `      <p class="lead">${esc(c.lead)}</p>`,
      `      <p class="meta">${esc(t.updated)} <time datetime="${g.updated}">${new Date(g.updated + 'T12:00:00Z').toLocaleDateString(l === 'fr' ? 'fr-FR' : l === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</time> · SplitSTL</p>`,
      c.sections.length > 3 ? `      <nav class="toc"><strong>${esc(t.contents)}</strong><ol>${c.sections.map((s) => `<li><a href="#${s.id}">${esc(s.h2)}</a></li>`).join('')}</ol></nav>` : '',
      ...c.sections.map((s, i) => `      <section id="${s.id}"><h2>${esc(s.h2)}</h2>\n${s.html}\n      </section>${i === 1 ? '\n' + ctaBox(l, g.cta) : ''}`),
      faqHtml(l, c.faq),
      `      </article>`,
      related.length ? `      <section><h2>${esc(t.related)}</h2><ul class="link-list">${related.map((r) => `<li><a href="/guides/${r.slug}.html">${esc(r[l].h1)}</a></li>`).join('')}</ul></section>` : '',
      printers.length ? `      <section><h2>${esc(t.printersFor)}</h2><ul class="link-list">${printers.map((p) => `<li><a href="/printers/${p!.slug}.html">${esc(p!.name)}</a> · ${p!.bed.join(' × ')} mm</li>`).join('')}</ul></section>` : '',
      ctaBox(l, g.cta),
    ].filter(Boolean).join('\n');
    writePage({
      path: `guides/${g.slug}.html`, lang: l, title: c.title, desc: c.desc, body, priority: '0.7', og: g.cta === 'image3d' ? 'image-to-3d' : 'splitter',
      ld: ld([
        crumbsLd([[t.home, pre(l)], [t.guides, pre(l) + 'guides/'], [c.h1, `${pre(l)}guides/${g.slug}.html`]]),
        { '@type': 'TechArticle', headline: c.h1, description: c.desc, inLanguage: l, dateModified: g.updated, datePublished: g.updated, author: { '@type': 'Organization', name: 'SplitSTL' }, publisher: { '@type': 'Organization', name: 'SplitSTL', logo: { '@type': 'ImageObject', url: '__SITE_URL__/favicon.svg' } }, mainEntityOfPage: `__SITE_URL__/${pre(l)}guides/${g.slug}.html` },
        ...(c.faq.length ? [faqLd(c.faq)] : []),
      ]),
    });
  }
  if (GUIDES.length) {
    const hub = GUIDES_HUB?.[l] ?? { title: t.guides + ' · SplitSTL', desc: t['cta.tools.p'], h1: t.guides, lead: t['cta.tools.p'] };
    writePage({
      path: 'guides/', lang: l, title: hub.title, desc: hub.desc, priority: '0.8', og: `guides-${l}`,
      body: [
        crumbs(l, [[t.home, pre(l)], [t.guides, null]]),
        `      <h1>${esc(hub.h1)}</h1>`,
        `      <p class="lead">${esc(hub.lead)}</p>`,
        `      <section class="guide-cards">${GUIDES.map((g) => `<a class="tool-card" href="/guides/${g.slug}.html"><h3>${esc(g[l].h1)}</h3><p>${esc(g[l].desc)}</p></a>`).join('')}</section>`,
        `      <section><h2>${esc(t.printers)}</h2><ul class="link-list cols">${PRINTER_PAGES.map((p) => `<li><a href="/printers/${p.slug}.html">${esc(p.name)}</a></li>`).join('')}</ul></section>`,
        ctaBox(l, 'tools'),
      ].join('\n'),
      ld: ld([crumbsLd([[t.home, pre(l)], [t.guides, pre(l) + 'guides/']]), { '@type': 'CollectionPage', name: hub.h1, description: hub.desc, inLanguage: l }]),
    });
  }
}

// ---------------------------------------------------------------- about
for (const l of LANGS) {
  const t = T[l], a = ABOUT[l];
  const topics = ['question', 'bug', 'billing', 'idea', 'press'];
  writePage({
    path: 'about.html', lang: l, title: a.title, desc: a.desc, priority: '0.4',
    body: [
      crumbs(l, [[t.home, pre(l)], [a.h1, null]]),
      `      <h1>${esc(a.h1)}</h1>`,
      `      <p class="lead">${esc(a.lead)}</p>`,
      ...a.sections.map((s: Section) => `      <section id="${s.id}"><h2>${esc(s.h2)}</h2>\n${s.html}\n      </section>`),
      `      <form class="contact-form" id="contact-form">
        <h2>${esc(t['about.form.h'])}</h2>
        <div class="grid2"><label class="field"><span>${esc(t['about.form.email'])}</span><input class="text-input" type="email" name="email" autocomplete="email" required maxlength="200" /></label>
        <label class="field"><span>${esc(t['about.form.topic'])}</span><select name="topic">${topics.map((k) => `<option value="${k}">${esc(t['about.topic.' + k])}</option>`).join('')}</select></label></div>
        <label class="field"><span>${esc(t['about.form.msg'])}</span><textarea class="text-input" name="message" rows="6" required minlength="10" maxlength="4000"></textarea></label>
        <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <button class="btn btn-primary" type="submit">${esc(t['about.form.send'])}</button>
        <p class="notice" id="contact-status" hidden></p>
      </form>`,
    ].join('\n'),
    ld: ld([
      crumbsLd([[t.home, pre(l)], [a.h1, `${pre(l)}about.html`]]),
      { '@type': 'AboutPage', name: a.h1, description: a.desc, inLanguage: l },
      { '@type': 'Organization', name: 'SplitSTL', url: '__SITE_URL__/', email: 'buessler.martin@protonmail.com', founder: { '@type': 'Person', name: 'Martin Buessler' }, address: { '@type': 'PostalAddress', streetAddress: 'Geblergasse 63/9', postalCode: '1170', addressLocality: 'Wien', addressCountry: 'AT' } },
    ]),
  });
}

// ---------------------------------------------------------------- methods and references
const TOOL_NAME: Record<string, Record<Lang, string>> = {
  image3d: { fr: 'Image en 3D', en: 'Image to 3D', de: 'Bild zu 3D' },
  text3d: { fr: 'Texte en 3D', en: 'Text to 3D', de: 'Text zu 3D' },
  relief: { fr: 'Relief photo', en: 'Photo relief', de: 'Fotorelief' },
  lithophane: { fr: 'Lithophanie', en: 'Lithophane', de: 'Lithophanie' },
  repair: { fr: 'Réparation GPU', en: 'GPU repair', de: 'GPU-Reparatur' },
  split: { fr: 'Découpeur', en: 'Splitter', de: 'Zerleger' },
  texture: { fr: 'Texture de surface', en: 'Surface texture', de: 'Oberflächentextur' },
  gridfinity: { fr: 'Gridfinity', en: 'Gridfinity', de: 'Gridfinity' },
  scan: { fr: 'Scan par photos', en: 'Photo scan', de: 'Foto-Scan' },
};
const TOOL_HREF: Record<string, string> = { image3d: '/tools/image-to-3d.html', text3d: '/tools/text-to-3d.html', relief: '/tools/photo-relief.html', lithophane: '/tools/lithophane-maker.html', repair: '/app.html', split: '/app.html', texture: '/tools/stl-surface-texture.html', gridfinity: '/tools/gridfinity-generator.html', scan: '/tools/photo-scan.html' };
for (const l of LANGS) {
  const t = T[l], r = RESEARCH[l];
  let n = 0;
  const num = new Map(REFS.map((x) => [x.id, ++n]));
  const refRow = (x: (typeof REFS)[number]) =>
    `          <li id="ref-${x.id}" value="${num.get(x.id)}"><span class="ref-text">${esc(x.authors.replace(/\.$/, ''))}. <a href="${esc(x.url)}" rel="noopener"><cite>${esc(x.title)}</cite></a>. <em>${esc(x.venue)}</em>, ${x.year}.${x.peer ? '' : ` <span class="ref-pre">${esc(r.preprint)}</span>`}</span>` +
    `<span class="ref-code">${x.code ? `<a href="${esc(x.code)}" rel="noopener">${esc(x.code.replace('https://github.com/', ''))}</a>` : ''}${x.licence ? ` · ${esc(x.licence)}` : ''}${x.tool ? ` · <a href="${TOOL_HREF[x.tool]}">${esc(TOOL_NAME[x.tool][l])}</a>` : ''}</span></li>`;
  writePage({
    path: 'research.html', lang: l, title: r.title, desc: r.desc, priority: '0.6', og: 'research',
    body: [
      crumbs(l, [[t.home, pre(l)], [r.h1, null]]),
      `      <header class="paper-head"><h1>${esc(r.h1)}</h1><p class="lead">${esc(r.lead)}</p><p class="paper-avail" id="code"><strong>${esc(r.availH)}.</strong> ${r.avail}</p></header>`,
      ...SEC_IDS.map((s: string, i: number) => {
        const sec = r.secs[s];
        return `      <section class="paper-sec" id="${s}"><h2><span class="sec-n">${i + 1}</span>${esc(sec.h)}</h2><p>${esc(sec.p)}</p>\n        <ol class="refs">\n${REFS.filter((x) => x.sec === s).map(refRow).join('\n')}\n        </ol>\n      </section>`;
      }),
      `      <section class="paper-sec" id="software"><h2><span class="sec-n">${SEC_IDS.length + 1}</span>${esc(r.swH)}</h2><p>${esc(r.swP)}</p>
        <div class="m-table-wrap"><table class="m-table"><tbody>${SOFTWARE.map((x) => `<tr><td><a href="${esc(x.url)}" rel="noopener">${esc(x.name)}</a></td><td>${esc(x.what)}</td><td>${esc(x.licence)}</td></tr>`).join('')}</tbody></table></div></section>`,
      `      <section class="paper-sec" id="data"><h2><span class="sec-n">${SEC_IDS.length + 2}</span>${esc(r.dataH)}</h2><p>${r.dataP}</p></section>`,
      `      <section class="paper-sec" id="licences"><h2><span class="sec-n">${SEC_IDS.length + 3}</span>${esc(r.licH)}</h2><p>${r.licP}</p></section>`,
      `      <section class="paper-sec" id="cite"><h2>${esc(r.citeH)}</h2><pre class="cite-box">${esc(r.cite)}\n\n${esc(BIBTEX)}</pre></section>`,
      ctaBox(l, 'tools'),
    ].join('\n'),
    ld: ld([
      crumbsLd([[t.home, pre(l)], [r.h1, `${pre(l)}research.html`]]),
      { '@type': 'SoftwareSourceCode', name: 'SplitSTL', codeRepository: SOURCE_URL, license: 'https://www.gnu.org/licenses/agpl-3.0.html', programmingLanguage: ['TypeScript', 'Python'], author: { '@type': 'Person', name: 'Martin Buessler' } },
      { '@type': 'WebPage', name: r.h1, description: r.desc, inLanguage: l, citation: REFS.map((x) => ({ '@type': 'ScholarlyArticle', name: x.title, author: x.authors, datePublished: String(x.year), url: x.url })) },
    ]),
  });
}

writeFileSync('content-pages.json', JSON.stringify(pages, null, 1) + '\n');
console.log(`content pages: ${pages.length} (${GUIDES.length} guides, ${PRINTER_PAGES.length} printers, about, research) in ${LANGS.join('/')}`);
if (!existsSync('src/client/content.ts')) console.log('warning: src/client/content.ts missing');
