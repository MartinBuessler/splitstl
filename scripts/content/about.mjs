// "About" page: who runs SplitSTL, how files are handled, how it makes money, which software and models it uses.
export const ABOUT = {
  fr: {
    title: 'À propos de SplitSTL · qui sommes-nous, contact',
    desc: 'SplitSTL est un service de découpe et d’outils d’impression 3D édité à Vienne (Autriche). Qui le fait, comment vos fichiers sont traités, comment nous contacter.',
    h1: 'À propos de SplitSTL',
    lead: 'Un outil pour imprimer en grand avec une petite imprimante, et une boîte à outils pour les makers. Édité à Vienne, en Autriche.',
    sections: [
      {
        id: 'qui',
        h2: 'Qui édite SplitSTL',
        html: `<p>SplitSTL est développé et exploité par <strong>Martin Buessler</strong>, entreprise individuelle établie à Vienne (Autriche). Les informations légales complètes figurent dans les <a href="/legal.html#mentions">mentions légales</a>.</p>
<p>Le service est né d’un constat simple : la plupart des imprimantes 3D vendues aujourd’hui ont un plateau de 18 à 26 cm, alors que les projets qui font envie (casques, statues, décors, maquettes) sont bien plus grands. Découper un modèle à la main dans un slicer prend du temps et donne rarement des pièces faciles à assembler.</p>`,
      },
      {
        id: 'fichiers',
        h2: 'Ce que deviennent vos fichiers',
        html: `<ul>
<li><strong>Aperçu dans votre navigateur :</strong> la découpe se calcule sur votre ordinateur. Votre modèle n’est envoyé qu’au moment de l’export.</li>
<li><strong>Outils du navigateur :</strong> visionneuse, convertisseur, lithophanie, texte 3D, logo en 3D, Gridfinity, relief photo, coût d’impression et calculateurs fonctionnent entièrement dans le navigateur, sans envoi de fichier. Ils sont gratuits.</li>
<li><strong>Exports et outils serveur :</strong> les fichiers sont traités sur notre propre ordinateur à Vienne (carte graphique NVIDIA), jamais par un service d’IA tiers, puis supprimés automatiquement : les photos d’un scan dès la fin du calcul, un modèle réparé dès la fin de la réparation, les exports et les figures 3D 48 h sans paiement ou 14 jours après paiement, les résultats des autres outils après 7 jours.</li>
<li>Vos fichiers ne servent jamais à entraîner un modèle d’IA et ne sont jamais revendus.</li>
<li><strong>Aucun traceur :</strong> ni publicité, ni outil d’analyse tiers, ni police chargée chez Google. Les visites sont comptées anonymement sur notre propre serveur, sans cookie. Tout est détaillé dans la <a href="/legal.html#privacy">politique de confidentialité</a>.</li>
</ul>`,
      },
      {
        id: 'modele',
        h2: 'Comment SplitSTL gagne sa vie',
        html: `<p><strong>Ni publicité, ni traceurs, ni revente de vos données : SplitSTL vit de ses abonnés.</strong> Ce qui tourne dans votre navigateur est gratuit. Ce qui tourne sur notre machine à Vienne (exports, réparation GPU, scan et outils d’IA) se paie à l’unité, en crédits ou avec l’abonnement SplitSTL Pro, sans engagement ; votre premier export est offert. Les paiements passent par Stripe ; nous ne voyons jamais votre numéro de carte. Voir les <a href="/#pricing">tarifs</a>.</p>
<p><strong>Code ouvert.</strong> Le code de SplitSTL est publié sous licence AGPL-3.0 sur <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">GitHub</a>. Vous pouvez y vérifier comment vos fichiers sont traités, proposer une amélioration ou faire tourner SplitSTL sur votre propre ordinateur, gratuitement. Ici, vous payez notre machine (le calcul, la carte graphique, l’hébergement), pas le logiciel.</p>`,
      },
      {
        id: 'technologies',
        h2: 'Logiciels et modèles utilisés',
        html: `<p>SplitSTL s’appuie sur des logiciels et modèles dont la licence permet un usage commercial. Sous licence libre :</p>
<ul>
<li>Découpe et booléens : <strong>manifold-3d</strong> (Apache 2.0) ; affichage 3D : <strong>three.js</strong> (MIT).</li>
<li>Image en 3D et figurines : <strong>TRELLIS.2</strong> de Microsoft (MIT), détourage <strong>U²-Net</strong> via rembg (Apache 2.0 / MIT). Seule la géométrie est générée sur notre serveur ; les couleurs AMS sont lues directement dans le volume généré.</li>
<li>Relief photo : <strong>Depth Anything V2 Small</strong> (Apache 2.0), exécuté dans votre navigateur et servi par notre propre site ; profondeur HD en option : <strong>Depth Anything 3 Mono Large</strong> (Apache 2.0) sur notre GPU.</li>
<li>Logo en 3D : vectorisation <strong>VTracer</strong> (MIT ou Apache 2.0) dans votre navigateur ; tracé par IA en option : <strong>Unlimited SVG</strong> de Baidu (MIT) sur notre GPU.</li>
<li>Polices des outils texte : Archivo Black, Bebas Neue, Black Ops One, Pacifico, Lobster (SIL Open Font License).</li>
<li>Polices du site : Inter, Source Serif 4 et IBM Plex Mono (SIL Open Font License), servies depuis notre propre site.</li>
</ul>
<p>Sous licence d’usage avec conditions :</p>
<ul>
<li>Encodeur d’image de TRELLIS.2 : <strong>DINOv3</strong> de Meta, licence propriétaire de Meta. L’usage commercial est accordé, avec des conditions : indemnisation de Meta, respect des contrôles à l’export, aucun usage militaire.</li>
<li>Texte en 3D : <strong>Z-Image-Turbo</strong> (Tongyi-MAI, licence Apache 2.0) pour l’image de départ, et <strong>Stable Diffusion XL</strong> (Stability AI, licence CreativeML OpenRAIL++-M) en secours. Les restrictions d’usage de SDXL sont reprises dans nos <a href="/legal.html">conditions de vente</a>.</li>
</ul>`,
      },
      {
        id: 'contact',
        h2: 'Contact',
        html: `<p>Une question, un fichier qui ne passe pas, une idée d’outil ? Écrivez-nous avec le formulaire ci-dessous ou par e-mail à <a href="mailto:buessler.martin@protonmail.com">buessler.martin@protonmail.com</a>. Nous lisons chaque message.</p>`,
      },
    ],
  },
  en: {
    title: 'About SplitSTL · who we are, contact',
    desc: 'SplitSTL is a 3D model splitting service and 3D printing toolbox run from Vienna, Austria. Who makes it, how your files are handled and how to reach us.',
    h1: 'About SplitSTL',
    lead: 'A tool to print big with a small printer, and a toolbox for makers. Made in Vienna, Austria.',
    sections: [
      {
        id: 'who',
        h2: 'Who runs SplitSTL',
        html: `<p>SplitSTL is built and run by <strong>Martin Buessler</strong>, a sole proprietorship based in Vienna, Austria. Full company details are in the <a href="/legal.html#imprint-en">legal notice</a>.</p>
<p>It started from a simple observation: most 3D printers sold today have a 180 to 260 mm build plate, while the projects people want to make (helmets, statues, props, scenery) are much bigger. Cutting a model by hand in a slicer takes time and rarely gives parts that are easy to assemble.</p>`,
      },
      {
        id: 'files',
        h2: 'What happens to your files',
        html: `<ul>
<li><strong>Preview in your browser:</strong> the split is computed on your computer. Your model is only uploaded when you export.</li>
<li><strong>Browser tools:</strong> the viewer, converter, lithophane maker, 3D text, logo to 3D, Gridfinity, photo relief, print cost and calculators run entirely in your browser, with no upload. They are free.</li>
<li><strong>Exports and server tools:</strong> files are processed on our own computer in Vienna (NVIDIA graphics card), never by a third-party AI service, then deleted automatically: scan photos as soon as the computation ends, a repaired model as soon as the repair ends, exports and 3D figures after 48 hours without payment or 14 days after payment, the results of the other tools after 7 days.</li>
<li>Your files are never used to train an AI model and never sold.</li>
<li><strong>No trackers:</strong> no ads, no third-party analytics, no fonts loaded from Google. Visits are counted anonymously on our own server, without cookies. The details are in the <a href="/legal.html#privacy-en">privacy policy</a>.</li>
</ul>`,
      },
      {
        id: 'model',
        h2: 'How SplitSTL makes a living',
        html: `<p><strong>No ads, no trackers, no selling your data: SplitSTL lives on its subscribers.</strong> What runs in your browser is free. What runs on our machine in Vienna (exports, GPU repair, scans and AI tools) is paid per use, with credits or with the SplitSTL Pro subscription, no commitment; your first export is on us. Payments go through Stripe; we never see your card number. See <a href="/#pricing">pricing</a>.</p>
<p><strong>Open code.</strong> SplitSTL’s code is published under the AGPL-3.0 licence on <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">GitHub</a>. You can check there how your files are handled, suggest an improvement or run SplitSTL on your own computer for free. Here you pay for our machine (computing, the graphics card, hosting), not for the software.</p>`,
      },
      {
        id: 'technology',
        h2: 'Software and models we use',
        html: `<p>SplitSTL is built on software and models whose licences allow commercial use. Under open licences:</p>
<ul>
<li>Splitting and booleans: <strong>manifold-3d</strong> (Apache 2.0); 3D display: <strong>three.js</strong> (MIT).</li>
<li>Image to 3D and figurines: Microsoft <strong>TRELLIS.2</strong> (MIT), <strong>U²-Net</strong> background removal through rembg (Apache 2.0 / MIT). Our server only generates geometry; AMS colours are read straight from the generated volume.</li>
<li>Photo relief: <strong>Depth Anything V2 Small</strong> (Apache 2.0), run in your browser and served by our own website; optional HD depth: <strong>Depth Anything 3 Mono Large</strong> (Apache 2.0) on our GPU.</li>
<li>Logo to 3D: <strong>VTracer</strong> tracing (MIT or Apache 2.0) in your browser; optional AI tracing: Baidu’s <strong>Unlimited SVG</strong> (MIT) on our GPU.</li>
<li>Fonts of the text tools: Archivo Black, Bebas Neue, Black Ops One, Pacifico, Lobster (SIL Open Font License).</li>
<li>Fonts of the site: Inter, Source Serif 4 and IBM Plex Mono (SIL Open Font License), served from our own site.</li>
</ul>
<p>Under use licences with conditions:</p>
<ul>
<li>TRELLIS.2 image encoder: Meta’s <strong>DINOv3</strong>, under Meta’s own licence. Commercial use is granted, with conditions: indemnifying Meta, complying with export controls, no military use.</li>
<li>Text to 3D: <strong>Z-Image-Turbo</strong> (Tongyi-MAI, Apache 2.0 licence) for the starting image, with <strong>Stable Diffusion XL</strong> (Stability AI, CreativeML OpenRAIL++-M licence) as a fallback. The use restrictions of SDXL are part of our <a href="/legal.html">terms of sale</a>.</li>
</ul>`,
      },
      {
        id: 'contact',
        h2: 'Contact',
        html: `<p>A question, a file that won’t split, an idea for a tool? Write to us with the form below or by email at <a href="mailto:buessler.martin@protonmail.com">buessler.martin@protonmail.com</a>. We read every message.</p>`,
      },
    ],
  },
  de: {
    title: 'Über SplitSTL · wer wir sind, Kontakt',
    desc: 'SplitSTL ist ein Dienst zum Teilen von 3D-Modellen und eine Toolbox für den 3D-Druck aus Wien. Wer dahintersteht, wie Ihre Dateien behandelt werden, Kontakt.',
    h1: 'Über SplitSTL',
    lead: 'Ein Werkzeug, um mit einem kleinen Drucker groß zu drucken, und eine Toolbox für Maker. Aus Wien, Österreich.',
    sections: [
      {
        id: 'wer',
        h2: 'Wer SplitSTL betreibt',
        html: `<p>SplitSTL wird von <strong>Martin Buessler</strong> entwickelt und betrieben, einem Einzelunternehmen mit Sitz in Wien (Österreich). Alle Unternehmensangaben finden Sie im <a href="/legal.html#impressum-de">Impressum</a>.</p>
<p>Die Idee entstand aus einer einfachen Beobachtung: Die meisten heute verkauften 3D-Drucker haben ein Druckbett von 180 bis 260 mm, die spannenden Projekte (Helme, Statuen, Requisiten, Dioramen) sind aber viel größer. Ein Modell im Slicer von Hand zu zerschneiden kostet Zeit und ergibt selten Teile, die sich leicht zusammenbauen lassen.</p>`,
      },
      {
        id: 'dateien',
        h2: 'Was mit Ihren Dateien passiert',
        html: `<ul>
<li><strong>Vorschau im Browser:</strong> Die Aufteilung wird auf Ihrem Computer berechnet. Ihr Modell wird erst beim Export hochgeladen.</li>
<li><strong>Browser-Tools:</strong> Viewer, Konverter, Lithophanie, 3D-Text, Logo zu 3D, Gridfinity, Foto-Relief, Druckkosten und Rechner laufen vollständig im Browser, ohne Upload. Sie sind kostenlos.</li>
<li><strong>Exporte und Server-Tools:</strong> Die Dateien werden auf unserem eigenen Rechner in Wien (NVIDIA-Grafikkarte) verarbeitet, nie bei einem fremden KI-Dienst, und danach automatisch gelöscht: die Fotos eines Scans sofort nach der Berechnung, ein repariertes Modell sofort nach der Reparatur, Exporte und 3D-Figuren nach 48 Stunden ohne Zahlung oder 14 Tage nach der Zahlung, die Ergebnisse der anderen Tools nach 7 Tagen.</li>
<li>Ihre Dateien werden nie zum Training einer KI verwendet und nie verkauft.</li>
<li><strong>Keine Tracker:</strong> keine Werbung, keine Analyse-Tools von Dritten, keine Schriften von Google-Servern. Besuche werden anonym auf unserem eigenen Server gezählt, ohne Cookies. Alle Einzelheiten stehen in der <a href="/legal.html#datenschutz-de">Datenschutzerklärung</a>.</li>
</ul>`,
      },
      {
        id: 'geschaeftsmodell',
        h2: 'Wovon SplitSTL lebt',
        html: `<p><strong>Keine Werbung, keine Tracker, kein Verkauf Ihrer Daten: SplitSTL lebt von seinen Abonnenten.</strong> Was in Ihrem Browser läuft, ist kostenlos. Was auf unserem Rechner in Wien läuft (Exporte, GPU-Reparatur, Scans und KI-Tools), wird pro Nutzung, mit Credits oder mit dem Abo SplitSTL Pro bezahlt, ohne Vertragsbindung; Ihr erster Export ist gratis. Zahlungen laufen über Stripe; wir sehen Ihre Kartennummer nie. Siehe <a href="/#pricing">Preise</a>.</p>
<p><strong>Offener Code.</strong> Der Code von SplitSTL ist unter der Lizenz AGPL-3.0 auf <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">GitHub</a> veröffentlicht. Dort können Sie prüfen, wie Ihre Dateien verarbeitet werden, Verbesserungen vorschlagen oder SplitSTL kostenlos auf Ihrem eigenen Computer betreiben. Hier bezahlen Sie unseren Rechner (Rechenzeit, Grafikkarte, Hosting), nicht die Software.</p>`,
      },
      {
        id: 'technik',
        h2: 'Verwendete Software und Modelle',
        html: `<p>SplitSTL nutzt Software und Modelle, deren Lizenzen eine kommerzielle Nutzung erlauben. Unter freien Lizenzen:</p>
<ul>
<li>Schneiden und Boolesche Operationen: <strong>manifold-3d</strong> (Apache 2.0); 3D-Anzeige: <strong>three.js</strong> (MIT).</li>
<li>Bild zu 3D und Figuren: <strong>TRELLIS.2</strong> von Microsoft (MIT), Freistellen mit <strong>U²-Net</strong> über rembg (Apache 2.0 / MIT). Unser Server erzeugt nur Geometrie; AMS-Farben werden direkt aus dem erzeugten Volumen gelesen.</li>
<li>Foto-Relief: <strong>Depth Anything V2 Small</strong> (Apache 2.0), läuft in Ihrem Browser und wird von unserer eigenen Website geladen; optionale HD-Tiefe: <strong>Depth Anything 3 Mono Large</strong> (Apache 2.0) auf unserer GPU.</li>
<li>Logo zu 3D: Vektorisierung mit <strong>VTracer</strong> (MIT oder Apache 2.0) in Ihrem Browser; optionale KI-Vektorisierung: <strong>Unlimited SVG</strong> von Baidu (MIT) auf unserer GPU.</li>
<li>Schriften der Text-Tools: Archivo Black, Bebas Neue, Black Ops One, Pacifico, Lobster (SIL Open Font License).</li>
<li>Schriften der Website: Inter, Source Serif 4 und IBM Plex Mono (SIL Open Font License), von unserer eigenen Website ausgeliefert.</li>
</ul>
<p>Unter Nutzungslizenzen mit Bedingungen:</p>
<ul>
<li>Bild-Encoder von TRELLIS.2: <strong>DINOv3</strong> von Meta, unter Metas eigener Lizenz. Die kommerzielle Nutzung ist erlaubt, mit Bedingungen: Freistellung von Meta, Einhaltung der Exportkontrollen, keine militärische Nutzung.</li>
<li>Text zu 3D: <strong>Z-Image-Turbo</strong> (Tongyi-MAI, Lizenz Apache 2.0) für das Ausgangsbild, ersatzweise <strong>Stable Diffusion XL</strong> (Stability AI, Lizenz CreativeML OpenRAIL++-M). Die Nutzungsbeschränkungen von SDXL sind Teil unserer <a href="/legal.html">Verkaufsbedingungen</a>.</li>
</ul>`,
      },
      {
        id: 'contact',
        h2: 'Kontakt',
        html: `<p>Eine Frage, eine Datei, die nicht funktioniert, eine Idee für ein Tool? Schreiben Sie uns über das Formular unten oder per E-Mail an <a href="mailto:buessler.martin@protonmail.com">buessler.martin@protonmail.com</a>. Wir lesen jede Nachricht.</p>`,
      },
    ],
  },
};
