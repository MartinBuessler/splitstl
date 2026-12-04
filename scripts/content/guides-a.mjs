// Guides, batch A: splitting in the slicers (Bambu Studio, PrusaSlicer, OrcaSlicer, Cura)
// and printing objects larger than the build plate. Format: see README.md in this folder.

export const GUIDES = [
  // ---------------------------------------------------------------------------
  {
    slug: 'split-stl-bambu-studio',
    updated: '2026-10-08',
    cta: 'split',
    related: ['split-stl-orcaslicer', 'split-stl-prusaslicer', 'print-bigger-than-build-plate', 'dowels-vs-magnets', 'split-stl-tools-compared'],
    printers: ['bambu-lab-a1-mini', 'bambu-lab-a1', 'bambu-lab-p1s', 'bambu-lab-h2d'],
    en: {
      title: `How to Split an STL in Bambu Studio (Cut Tool) · SplitSTL`,
      desc: `Cut a model in Bambu Studio step by step: the cut plane, plugs and dowels, laying parts flat, and when a dedicated splitter is faster for big prints.`,
      h1: `Split an STL in Bambu Studio with the Cut tool`,
      lead: `Bambu Studio has a capable cut tool built in. Here is how to use it for clean cuts with connectors, and where a dedicated splitter starts to save you time.`,
      sections: [
        {
          id: 'when-to-cut-in-the-slicer',
          h2: `When cutting in the slicer makes sense`,
          html: `<p>If a model is slightly too tall or too wide for your printer (an <a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> gives you a 180 mm cube, an <a href="/printers/bambu-lab-a1.html">A1</a> or <a href="/printers/bambu-lab-p1s.html">P1S</a> 256 mm), one or two cuts are often enough. Bambu Studio does that without leaving the slicer: the cut is instant, both halves stay in the project and the cut faces can go straight onto the plate.</p>
<p>It cuts one object along one plane at a time: ideal for a vase or a statue on its base, tedious for a grid of cuts in several directions.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Cutting a model step by step`,
          html: `<ol>
<li>Select the model. It may be flagged as outside the build volume; you can still cut it.</li>
<li>Press <kbd>C</kbd>, or click the cut icon in the toolbar above the 3D view. A cut plane appears through the model, with a settings panel.</li>
<li>Drag the arrow to move the plane, or type a height for a precise position. The rotation handles tilt the plane, but level cuts are easier to print and to line up.</li>
<li>Decide what happens to each half: keep it as it is, or have it placed on its cut face or flipped. A cut face on the plate gives a flat, support-free bottom.</li>
<li>Add connectors if you want them (next section), then perform the cut. The halves become separate objects in the object list.</li>
<li>Press <kbd>A</kbd> to arrange the plate, or move one half to a new plate.</li>
</ol>
<p>If a half is still too big, select it and cut again. The lay-on-face tool (<kbd>F</kbd>) puts any flat face you click onto the plate.</p>`,
        },
        {
          id: 'plugs-and-dowels',
          h2: `Adding plugs and dowels`,
          html: `<p>Connectors keep the halves aligned while the glue sets. In the cut panel, switch to connector editing, click on the cut face to place each one, confirm, then cut. Two types matter:</p>
<ul>
<li><strong>Plug</strong>: a peg on one half and a hole in the other. Nothing extra to print, but the peg sticks out of the cut face, so that half must print cut face up or with support under the peg.</li>
<li><strong>Dowel</strong>: holes in both halves and a separate pin printed on its own. Both halves keep a flat face to print on, which usually makes dowels the better choice.</li>
</ul>
<p>Keep connectors in solid material, away from thin walls. A pin printed at the exact size of its hole rarely slides in, so use the tolerance setting if your version has one, and measure your printer’s real clearance once with our free <a href="/tools/tolerance-test.html">tolerance test</a>. Recent versions also offer a dovetail mode, an interlocking groove that needs a well-calibrated printer. For assemblies you want to take apart, see <a href="/guides/dowels-vs-magnets.html">dowels vs magnets</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Printing and assembling the parts`,
          html: `<ul>
<li>Print every part with the same filament, layer height and wall count, or the texture changes across the seam.</li>
<li>With more than two parts, mark each one as it comes off the plate.</li>
<li>Dry-fit before gluing. Sand high spots, then glue PLA with cyanoacrylate, or large parts with epoxy. See our guide to <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a>.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `When a dedicated splitter is faster`,
          html: `<p>The cut tool slows you down when:</p>
<ul>
<li>the model needs three or more cuts, or cuts in several directions: every resulting piece must be selected and cut again, with positions typed by hand;</li>
<li>you want connectors on every cut face, placed one by one;</li>
<li>you end up with a dozen parts and need to know which one goes where.</li>
</ul>
<p>That is the job <a href="/app.html">SplitSTL</a> was built for. Pick your Bambu Lab printer and it computes a grid of cuts so every part fits the build volume, can move cuts toward thinner sections (smart cuts), adds pins, pegs or magnet pockets on every face, engraves a part number on each cut face and lays each part flat on its largest cut face. The export holds one STL per part, 3MF plates ready to slice in Bambu Studio, an illustrated assembly guide and a filament estimate. The preview runs in your browser and the first export is free.</p>
<p>Using another slicer? See the guides for <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a> and <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a>, or the <a href="/guides/split-stl-tools-compared.html">comparison of splitting tools</a>.</p>`,
        },
      ],
      faq: [
        { q: `What is the keyboard shortcut for the cut tool in Bambu Studio?`, a: `Select an object and press C. The cut icon in the toolbar above the 3D view opens the same tool.` },
        { q: `What is the difference between Cut and Split to objects?`, a: `Cut slices a model along a plane you choose. Split to objects only separates shells that are already disconnected in the file; it never cuts through solid material.` },
        { q: `Should I use plugs or dowels?`, a: `Usually dowels: both halves keep a flat face to print on, and a broken pin is easy to reprint. Plugs save a separate print, but one half has to print peg up or with support.` },
        { q: `Can Bambu Studio cut a model into many parts at once?`, a: `No. Each cut applies one plane to the selected object. For a grid of many parts, a splitter that plans all the cuts together is faster.` },
      ],
    },
    fr: {
      title: `Découper un STL dans Bambu Studio, pas à pas · SplitSTL`,
      desc: `Découper un modèle dans Bambu Studio : plan de coupe, tenons et chevilles, pièces posées à plat, et quand un découpeur dédié va plus vite sur les gros projets.`,
      h1: `Découper un STL dans Bambu Studio avec l’outil de coupe`,
      lead: `Bambu Studio intègre un bon outil de coupe. Voici comment s’en servir pour des coupes propres avec connecteurs, et quand un découpeur dédié devient plus rapide.`,
      sections: [
        {
          id: 'when-to-cut-in-the-slicer',
          h2: `Quand couper directement dans le slicer`,
          html: `<p>Si un modèle dépasse un peu en hauteur ou en largeur (une <a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> offre un cube de 180 mm, une <a href="/printers/bambu-lab-a1.html">A1</a> ou une <a href="/printers/bambu-lab-p1s.html">P1S</a> 256 mm), une ou deux coupes suffisent souvent. Bambu Studio le fait sans quitter le slicer : la coupe est instantanée et les faces de coupe peuvent aller directement sur le plateau.</p>
<p>Il coupe un objet selon un plan à la fois : idéal pour un vase ou une statue sur son socle, fastidieux pour une grille de coupes dans plusieurs directions.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Couper un modèle, étape par étape`,
          html: `<ol>
<li>Sélectionnez le modèle. Il peut être signalé hors du volume d’impression ; vous pouvez quand même le couper.</li>
<li>Appuyez sur <kbd>C</kbd>, ou cliquez sur l’icône de coupe dans la barre d’outils au-dessus de la vue 3D. Un plan de coupe traverse le modèle, avec un panneau de réglages.</li>
<li>Déplacez le plan avec la flèche, ou saisissez une hauteur précise. Les poignées de rotation l’inclinent, mais une coupe horizontale s’imprime et s’aligne plus facilement.</li>
<li>Choisissez le sort de chaque moitié : la garder telle quelle, la poser sur sa face de coupe ou la retourner. Une face de coupe sur le plateau donne un dessous plat, sans supports.</li>
<li>Ajoutez des connecteurs si besoin (section suivante), puis lancez la coupe. Les moitiés deviennent des objets séparés dans la liste des objets.</li>
<li>Appuyez sur <kbd>A</kbd> pour organiser le plateau, ou déplacez une moitié sur un nouveau plateau.</li>
</ol>
<p>Si une moitié est encore trop grande, sélectionnez-la et coupez à nouveau. L’outil de mise à plat (<kbd>F</kbd>) pose sur le plateau la face plane sur laquelle vous cliquez.</p>`,
        },
        {
          id: 'plugs-and-dowels',
          h2: `Ajouter tenons et chevilles`,
          html: `<p>Les connecteurs gardent les moitiés alignées pendant le collage. Dans le panneau de coupe, passez en édition des connecteurs, cliquez sur la face de coupe pour les placer, validez, puis coupez :</p>
<ul>
<li><strong>Tenon</strong> (« Plug » dans l’interface anglaise) : un picot sur une moitié, un trou dans l’autre. Rien de plus à imprimer, mais le picot dépasse de la face de coupe : cette moitié s’imprime face de coupe en haut, ou avec un support sous le picot.</li>
<li><strong>Cheville</strong> (« Dowel ») : des trous dans les deux moitiés et une goupille imprimée à part. Les deux moitiés gardent une face plane pour l’impression, d’où le choix habituel des chevilles.</li>
</ul>
<p>Gardez les connecteurs dans la matière pleine, loin des parois fines. Une goupille imprimée à la cote exacte de son trou entre rarement : utilisez le réglage de tolérance si votre version en a un, et mesurez une fois le jeu réel de votre imprimante avec notre <a href="/tools/tolerance-test.html">test de tolérance</a> gratuit. Les versions récentes proposent aussi un mode queue d’aronde, une rainure emboîtable qui demande une imprimante bien calibrée. Pour un assemblage démontable, voyez <a href="/guides/dowels-vs-magnets.html">chevilles ou aimants</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Imprimer et assembler les pièces`,
          html: `<ul>
<li>Imprimez toutes les pièces avec le même filament, la même hauteur de couche et le même nombre de parois, sinon la texture change au niveau du joint.</li>
<li>Au-delà de deux pièces, marquez chacune en la retirant du plateau.</li>
<li>Assemblez à blanc avant de coller. Poncez les points hauts, puis collez le PLA à la cyanoacrylate, ou les grandes pièces à l’époxy. Voir notre guide pour <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a>.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Quand un découpeur dédié va plus vite`,
          html: `<p>L’outil de coupe vous ralentit quand :</p>
<ul>
<li>le modèle demande trois coupes ou plus, dans plusieurs directions : chaque morceau doit être resélectionné et recoupé à la main ;</li>
<li>vous voulez des connecteurs sur chaque face de coupe, placés un par un ;</li>
<li>vous finissez avec une douzaine de pièces et devez savoir laquelle va où.</li>
</ul>
<p><a href="/app.html">SplitSTL</a> est conçu pour ça. Choisissez votre imprimante Bambu Lab : il calcule une grille de coupes pour que chaque pièce tienne dans le volume d’impression, peut rapprocher les coupes des sections fines (coupes intelligentes), ajoute chevilles, tenons ou logements d’aimants sur chaque face, grave un numéro sur chaque face de coupe et pose chaque pièce à plat sur sa plus grande face de coupe. L’export contient un STL par pièce, des plateaux 3MF prêts à trancher dans Bambu Studio, un guide d’assemblage illustré et une estimation du filament. L’aperçu est calculé dans votre navigateur et le premier export est offert.</p>
<p>Autre slicer ? Consultez les guides <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a> et <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a>, ou le <a href="/guides/split-stl-tools-compared.html">comparatif des outils de découpe</a>.</p>`,
        },
      ],
      faq: [
        { q: `Quel est le raccourci de l’outil de coupe dans Bambu Studio ?`, a: `Sélectionnez un objet et appuyez sur C. L’icône de coupe de la barre d’outils, au-dessus de la vue 3D, ouvre le même outil.` },
        { q: `Quelle différence entre couper et séparer en objets ?`, a: `La coupe tranche le modèle selon un plan que vous choisissez. La séparation en objets dissocie seulement des coques déjà disjointes dans le fichier ; elle ne coupe jamais dans la matière.` },
        { q: `Tenons ou chevilles : que choisir ?`, a: `Le plus souvent des chevilles : les deux moitiés gardent une face plane à poser sur le plateau. Les tenons évitent une impression séparée, mais une moitié s’imprime alors picot en haut ou avec support.` },
        { q: `Bambu Studio peut-il couper un modèle en de nombreuses pièces d’un coup ?`, a: `Non. Chaque coupe applique un plan à l’objet sélectionné. Pour une grille de nombreuses pièces, un découpeur qui planifie toutes les coupes ensemble va plus vite.` },
      ],
    },
    de: {
      title: `STL teilen in Bambu Studio: Modell zerschneiden · SplitSTL`,
      desc: `Modell in Bambu Studio zerschneiden, Schritt für Schritt: Schnittebene, Zapfen und Dübel, Teile flach legen und wann ein eigener Splitter schneller ist.`,
      h1: `STL in Bambu Studio teilen: das Schneidewerkzeug`,
      lead: `Bambu Studio bringt ein gutes Schneidewerkzeug mit. Diese Anleitung zeigt, wie Sie damit saubere Schnitte mit Verbindern setzen und ab wann ein spezialisierter Splitter Zeit spart.`,
      sections: [
        {
          id: 'when-to-cut-in-the-slicer',
          h2: `Wann sich der Schnitt im Slicer lohnt`,
          html: `<p>Ist ein Modell nur etwas zu hoch oder zu breit für Ihren Drucker (ein <a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> bietet einen Würfel von 180 mm, ein <a href="/printers/bambu-lab-a1.html">A1</a> oder <a href="/printers/bambu-lab-p1s.html">P1S</a> 256 mm), reichen oft ein oder zwei Schnitte. Bambu Studio erledigt das direkt im Slicer: Der Schnitt ist sofort fertig, beide Hälften bleiben im Projekt, und die Schnittflächen können direkt auf die Druckplatte.</p>
<p>Es schneidet immer ein Objekt entlang einer Ebene: ideal für eine Vase oder eine Figur auf ihrem Sockel, mühsam bei einem Raster aus Schnitten in mehreren Richtungen.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Ein Modell Schritt für Schritt zerschneiden`,
          html: `<ol>
<li>Wählen Sie das Modell aus. Es wird eventuell als außerhalb des Bauraums markiert; schneiden können Sie es trotzdem.</li>
<li>Drücken Sie <kbd>C</kbd> oder klicken Sie auf das Schneide-Symbol in der Werkzeugleiste über der 3D-Ansicht. Eine Schnittebene erscheint, daneben ein Einstellungsfeld.</li>
<li>Ziehen Sie am Pfeil, um die Ebene zu verschieben, oder geben Sie eine Höhe für eine exakte Position ein. Mit den Drehgriffen lässt sich die Ebene neigen, waagerechte Schnitte sind aber leichter zu drucken und auszurichten.</li>
<li>Legen Sie fest, was mit jeder Hälfte passiert: so lassen, auf die Schnittfläche legen oder umdrehen. Liegt die Schnittfläche auf der Platte, ist die Unterseite flach und braucht keine Stützen.</li>
<li>Fügen Sie bei Bedarf Verbinder hinzu (nächster Abschnitt) und führen Sie den Schnitt aus. Die Hälften erscheinen als getrennte Objekte in der Objektliste.</li>
<li>Drücken Sie <kbd>A</kbd>, um die Platte anzuordnen, oder verschieben Sie eine Hälfte auf eine neue Platte.</li>
</ol>
<p>Ist eine Hälfte noch zu groß, wählen Sie sie aus und schneiden erneut. Mit dem Werkzeug zum Flachlegen (<kbd>F</kbd>) kommt jede angeklickte ebene Fläche auf die Platte.</p>`,
        },
        {
          id: 'plugs-and-dowels',
          h2: `Zapfen und Dübel hinzufügen`,
          html: `<p>Verbinder halten die Hälften beim Kleben in Position. Wechseln Sie im Schneide-Panel in die Verbinder-Bearbeitung, klicken Sie auf die Schnittfläche, um jeden Verbinder zu setzen, bestätigen Sie und schneiden Sie dann. Zwei Typen sind wichtig:</p>
<ul>
<li><strong>Zapfen</strong> („Plug“ in der englischen Oberfläche): ein Stift an der einen Hälfte, das Loch in der anderen. Nichts extra zu drucken, aber der Stift steht aus der Schnittfläche heraus: Diese Hälfte wird mit der Schnittfläche nach oben gedruckt oder braucht eine Stütze unter dem Stift.</li>
<li><strong>Dübel</strong> („Dowel“): Löcher in beiden Hälften und ein separat gedruckter Stift. Beide Hälften behalten eine ebene Druckfläche, deshalb sind Dübel meist die bessere Wahl.</li>
</ul>
<p>Setzen Sie Verbinder in volles Material, weit weg von dünnen Wänden. Ein Stift, der exakt so groß gedruckt wird wie sein Loch, geht selten hinein: Nutzen Sie die Toleranz-Einstellung, falls Ihre Version eine hat, und ermitteln Sie das tatsächliche Spiel Ihres Druckers einmal mit unserem kostenlosen <a href="/tools/tolerance-test.html">Toleranztest</a>. Neuere Versionen bieten zudem einen Schwalbenschwanz-Modus, eine ineinandergreifende Nut, die einen gut kalibrierten Drucker verlangt. Für zerlegbare Modelle lesen Sie <a href="/guides/dowels-vs-magnets.html">Dübel oder Magnete</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Teile drucken und zusammenbauen`,
          html: `<ul>
<li>Drucken Sie alle Teile mit demselben Filament, derselben Schichthöhe und derselben Wandanzahl, sonst ändert sich die Oberfläche an der Naht.</li>
<li>Ab drei Teilen markieren Sie jedes Teil beim Abnehmen von der Platte.</li>
<li>Erst trocken zusammenstecken, dann kleben. Schleifen Sie erhabene Stellen ab, kleben Sie PLA mit Sekundenkleber und große Teile mit Epoxidharz. Mehr dazu in unserer Anleitung zum <a href="/guides/glue-and-finish-seams.html">Kleben und Verspachteln von Nähten</a>.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Wann ein spezialisierter Splitter schneller ist`,
          html: `<p>Das Schneidewerkzeug bremst Sie aus, wenn:</p>
<ul>
<li>das Modell drei oder mehr Schnitte braucht oder Schnitte in mehreren Richtungen: Jedes Stück muss erneut ausgewählt und geschnitten werden, die Positionen tippen Sie von Hand ein;</li>
<li>Sie auf jeder Schnittfläche Verbinder möchten, einzeln gesetzt;</li>
<li>am Ende ein Dutzend Teile herauskommt und Sie wissen müssen, welches wohin gehört.</li>
</ul>
<p>Genau dafür ist <a href="/app.html">SplitSTL</a> gebaut. Sie wählen Ihren Bambu-Lab-Drucker, und SplitSTL berechnet ein Schnittraster, bei dem jedes Teil in den Bauraum passt, kann Schnitte zu dünneren Querschnitten verschieben (intelligente Schnitte), setzt Stifte, Zapfen oder Magnettaschen auf jede Fläche, graviert eine Teilenummer in jede Schnittfläche und legt jedes Teil flach auf seine größte Schnittfläche. Der Export enthält ein STL pro Teil, druckfertige 3MF-Platten für Bambu Studio, eine bebilderte Montageanleitung und eine Filamentschätzung. Die Vorschau wird in Ihrem Browser berechnet, der erste Export ist kostenlos.</p>
<p>Anderer Slicer? Lesen Sie die Anleitungen für <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a> und <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> oder den <a href="/guides/split-stl-tools-compared.html">Vergleich der Werkzeuge zum Teilen</a>.</p>`,
        },
      ],
      faq: [
        { q: `Welches Tastenkürzel hat das Schneidewerkzeug in Bambu Studio?`, a: `Objekt auswählen und C drücken. Das Schneide-Symbol in der Werkzeugleiste über der 3D-Ansicht öffnet dasselbe Werkzeug.` },
        { q: `Was ist der Unterschied zwischen Schneiden und dem Teilen in Objekte?`, a: `Schneiden trennt ein Modell entlang einer Ebene, die Sie festlegen. Das Teilen in Objekte trennt nur Körper, die in der Datei bereits getrennt sind; durch volles Material schneidet es nie.` },
        { q: `Zapfen oder Dübel: Was ist besser?`, a: `Meist Dübel: Beide Hälften behalten eine ebene Druckfläche, und ein abgebrochener Stift ist schnell nachgedruckt. Zapfen sparen einen separaten Druck, aber eine Hälfte muss mit dem Stift nach oben oder mit Stütze gedruckt werden.` },
        { q: `Kann Bambu Studio ein Modell in einem Schritt in viele Teile zerlegen?`, a: `Nein. Jeder Schnitt wendet eine Ebene auf das ausgewählte Objekt an. Für ein Raster aus vielen Teilen ist ein Splitter, der alle Schnitte gemeinsam plant, schneller.` },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    slug: 'split-stl-prusaslicer',
    updated: '2026-10-08',
    cta: 'split',
    related: ['split-stl-bambu-studio', 'split-stl-orcaslicer', 'print-bigger-than-build-plate', 'dowels-vs-magnets', 'glue-and-finish-seams'],
    printers: ['prusa-mk4s', 'prusa-mini', 'prusa-core-one', 'prusa-xl'],
    en: {
      title: `How to Split an STL in PrusaSlicer (Cut Tool) · SplitSTL`,
      desc: `Split a model in PrusaSlicer: the cut tool, plug, dowel and snap connectors, Cut to parts and Place on cut, and when a dedicated splitter is faster.`,
      h1: `Split an STL in PrusaSlicer with the Cut tool`,
      lead: `PrusaSlicer’s cut tool makes a clean cut with connectors without leaving the slicer. Here is the workflow, the options worth knowing and the point where a splitter saves time.`,
      sections: [
        {
          id: 'before-you-cut',
          h2: `Before you cut`,
          html: `<p>Check how far over the limit the model really is. A <a href="/printers/prusa-mk4s.html">MK4S</a> prints 250 × 210 × 220 mm, a <a href="/printers/prusa-mini.html">MINI+</a> 180 mm in every direction, a <a href="/printers/prusa-core-one.html">CORE One</a> 250 × 220 × 270 mm and an <a href="/printers/prusa-xl.html">XL</a> 360 mm. Sometimes a rotation is enough: try the model diagonally or on another face first. Our free <a href="/tools/stl-viewer.html">STL viewer</a> shows the dimensions and which printers a file fits on.</p>
<p>Then decide where the seam should go: a flat area, an edge, or a natural break such as the joint between a figure and its base. A cut through a face or fine detail is hard to hide later.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Cutting step by step`,
          html: `<ol>
<li>Select the object and press <kbd>C</kbd>, or click the cut icon in the toolbar on the left of the 3D view. A cut plane and the cut panel appear.</li>
<li>Drag the plane’s arrow or type the cut height. Tilt the plane with the rotation handles only if an angled cut really helps.</li>
<li>For each half, choose what happens after the cut. <strong>Place on cut</strong> lays that half on its new flat face, which is usually what you want for printing; you can also keep it as it is or flip it.</li>
<li>Leave <strong>Cut to parts</strong> unchecked to get separate objects you can print one by one (see the FAQ below).</li>
<li>Add connectors if needed (next section), then perform the cut.</li>
<li>Press <kbd>A</kbd> to arrange the bed. If the halves don’t fit together, print them one after the other.</li>
</ol>
<p>A half that is still too large can be selected and cut again. The place-on-face tool (<kbd>F</kbd>) lets you print a part on any other flat face.</p>`,
        },
        {
          id: 'plug-dowel-snap',
          h2: `Plug, dowel or snap connectors`,
          html: `<p>In the cut panel, add connectors, click on the cut face to place each one, adjust, then confirm. PrusaSlicer offers plugs and dowels, and recent versions add snap connectors:</p>
<ul>
<li><strong>Plug</strong>: a peg on one half, a hole in the other. No extra parts, but the peg stands proud of the cut face, so that half cannot sit on it without support.</li>
<li><strong>Dowel</strong>: holes in both halves and a separate pin added as its own object. Both halves keep a flat face to print on.</li>
<li><strong>Snap</strong>: a plug shaped to click into its hole, for assemblies you want to take apart, as long as the material is not too brittle.</li>
</ul>
<p>Set the shape, size and depth so each connector sits in solid material, away from thin walls and edges. Printed pins rarely fit holes of the same nominal size: use the tolerance settings if your version has them or scale the dowel down slightly, and measure your printer’s clearance once with the free <a href="/tools/tolerance-test.html">tolerance test</a>. For removable builds, see also <a href="/guides/dowels-vs-magnets.html">dowels vs magnets</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Printing and assembling`,
          html: `<ul>
<li>Use the same print profile, filament and layer height for every part so the surfaces match across the seam.</li>
<li>Print pins lying down when you can: an upright pin tends to snap along its layer lines.</li>
<li>Dry-fit, sand any high spots, then glue. CA glue is quick on PLA; epoxy fills small gaps and suits large parts.</li>
<li>Fill what remains of the seam line and sand it; our guide to <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a> goes through it.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `When a dedicated splitter is faster`,
          html: `<p>PrusaSlicer cuts one object along one plane per operation. A model that needs a grid of cuts means cutting, re-selecting and re-cutting every piece, placing connectors face by face and keeping track of a dozen look-alike parts.</p>
<p><a href="/app.html">SplitSTL</a> does that as one job. It takes STL, OBJ, 3MF or GLB, computes the cuts from your Prusa printer’s build volume and lets you move any plane. Smart cuts shift planes toward thinner cross-sections, and a Pro mode cuts at natural joints such as a neck or a base instead of a straight grid. Every cut gets pins, pegs or magnet pockets and an engraved part number, and each part lies flat on its largest cut face. You download one STL per part, 3MF plates to open in PrusaSlicer, an illustrated assembly guide and a filament estimate. The first export is free.</p>
<p>See also the guides for <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a> and <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>, and <a href="/guides/print-bigger-than-build-plate.html">how to print an object bigger than your printer</a>.</p>`,
        },
      ],
      faq: [
        { q: `Where is the cut tool in PrusaSlicer?`, a: `Select an object and press C, or click the cut icon in the toolbar on the left of the 3D view.` },
        { q: `What does Cut to parts do?`, a: `It keeps the cut pieces as parts of one object instead of separate objects. That is useful for giving regions different settings or filaments. To print the pieces separately, leave it off.` },
        { q: `Which connector should I choose?`, a: `Dowels for glued assemblies, because both halves print flat on their cut faces. Snap connectors for something you want to take apart. Plugs if you would rather not print separate pins and can print one half cut face up.` },
        { q: `Can PrusaSlicer split a model into a grid automatically?`, a: `No. Each cut is one plane on one object, repeated for every piece. For many parts, a splitter that plans the whole grid at once is faster.` },
      ],
    },
    fr: {
      title: `Découper un STL dans PrusaSlicer (outil Couper) · SplitSTL`,
      desc: `Découper un modèle dans PrusaSlicer : outil de coupe, connecteurs tenon, cheville et clip, options de placement, et quand un découpeur dédié va plus vite.`,
      h1: `Découper un STL dans PrusaSlicer avec l’outil de coupe`,
      lead: `L’outil de coupe de PrusaSlicer fait une coupe propre avec connecteurs, sans quitter le slicer. Voici la méthode, les options utiles et quand un découpeur dédié devient plus rapide.`,
      sections: [
        {
          id: 'before-you-cut',
          h2: `Avant de couper`,
          html: `<p>Vérifiez de combien le modèle dépasse vraiment. Une <a href="/printers/prusa-mk4s.html">MK4S</a> imprime 250 × 210 × 220 mm, une <a href="/printers/prusa-mini.html">MINI+</a> 180 mm dans chaque direction, une <a href="/printers/prusa-core-one.html">CORE One</a> 250 × 220 × 270 mm et une <a href="/printers/prusa-xl.html">XL</a> 360 mm. Parfois une rotation suffit : essayez le modèle en diagonale ou sur une autre face. Notre <a href="/tools/stl-viewer.html">visionneuse STL</a> gratuite affiche les dimensions et les imprimantes sur lesquelles le fichier tient.</p>
<p>Décidez ensuite où placer le joint : une zone plane, une arête, ou une séparation naturelle comme la jonction entre une figurine et son socle. Une coupe à travers un visage ou un détail fin se cache mal.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Couper étape par étape`,
          html: `<ol>
<li>Sélectionnez l’objet et appuyez sur <kbd>C</kbd>, ou cliquez sur l’icône de coupe dans la barre d’outils à gauche de la vue 3D. Le plan de coupe et son panneau apparaissent.</li>
<li>Faites glisser la flèche du plan ou saisissez la hauteur de coupe. N’inclinez le plan que si une coupe en biais aide vraiment.</li>
<li>Pour chaque moitié, l’option qui la pose sur sa face de coupe (« Place on cut » en anglais) est en général la bonne pour imprimer ; vous pouvez aussi la garder telle quelle ou la retourner.</li>
<li>Laissez « Cut to parts » décoché pour obtenir des objets séparés, imprimables un par un (voir la FAQ plus bas).</li>
<li>Ajoutez des connecteurs si besoin (section suivante), puis lancez la coupe.</li>
<li>Appuyez sur <kbd>A</kbd> pour organiser le plateau. Si les moitiés ne tiennent pas ensemble, imprimez-les l’une après l’autre.</li>
</ol>
<p>Une moitié encore trop grande se sélectionne et se recoupe. L’outil de mise à plat (<kbd>F</kbd>) permet d’imprimer une pièce sur une autre face plane.</p>`,
        },
        {
          id: 'plug-dowel-snap',
          h2: `Connecteurs tenon, cheville ou clip`,
          html: `<p>Dans le panneau de coupe, ajoutez des connecteurs, cliquez sur la face de coupe pour placer chacun, ajustez, puis validez. PrusaSlicer propose tenons et chevilles, et les versions récentes ajoutent des connecteurs à clipser :</p>
<ul>
<li><strong>Tenon</strong> (« Plug ») : un picot sur une moitié, un trou dans l’autre. Pas de pièce en plus, mais le picot dépasse de la face de coupe : cette moitié ne peut pas reposer dessus sans support.</li>
<li><strong>Cheville</strong> (« Dowel ») : des trous dans les deux moitiés et une goupille ajoutée comme objet séparé. Les deux moitiés gardent une face plane pour l’impression.</li>
<li><strong>Clip</strong> (« Snap ») : un tenon conçu pour s’enclencher dans son trou, pour un assemblage démontable, si le matériau n’est pas trop cassant.</li>
</ul>
<p>Réglez forme, taille et profondeur pour que chaque connecteur reste dans la matière pleine, loin des parois fines et des bords. Une goupille imprimée entre rarement dans un trou de même cote : utilisez les réglages de tolérance si votre version en a, ou réduisez un peu la goupille, et mesurez une fois le jeu de votre imprimante avec le <a href="/tools/tolerance-test.html">test de tolérance</a> gratuit. Pour un assemblage démontable, voyez aussi <a href="/guides/dowels-vs-magnets.html">chevilles ou aimants</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Imprimer et assembler`,
          html: `<ul>
<li>Gardez le même profil, le même filament et la même hauteur de couche pour toutes les pièces, sinon les surfaces diffèrent au joint.</li>
<li>Imprimez les goupilles couchées si possible : debout, elles cassent facilement le long des couches.</li>
<li>Assemblez à blanc, poncez les points hauts, puis collez. La cyanoacrylate est rapide sur le PLA ; l’époxy comble les petits jeux et convient aux grandes pièces.</li>
<li>Comblez le reste du joint et poncez : voir notre guide pour <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a>.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Quand un découpeur dédié va plus vite`,
          html: `<p>PrusaSlicer coupe un objet selon un plan à chaque opération. Pour une grille de coupes, il faut couper et recouper chaque morceau, placer les connecteurs face par face et s’y retrouver parmi une douzaine de pièces semblables.</p>
<p><a href="/app.html">SplitSTL</a> fait tout cela en une fois. Il calcule les coupes d’après le volume de votre imprimante Prusa et vous laisse déplacer chaque plan. Les coupes intelligentes rapprochent les plans des sections fines, et un mode Pro coupe aux articulations naturelles, comme le cou ou le socle, au lieu d’une grille droite. Chaque coupe reçoit chevilles, tenons ou logements d’aimants et un numéro gravé, et chaque pièce est posée à plat sur sa plus grande face de coupe. Vous téléchargez un STL par pièce, des plateaux 3MF à ouvrir dans PrusaSlicer, un guide d’assemblage illustré et une estimation du filament. Le premier export est offert.</p>
<p>Voir aussi les guides <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a> et <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>, et <a href="/guides/print-bigger-than-build-plate.html">imprimer un objet plus grand que son imprimante</a>.</p>`,
        },
      ],
      faq: [
        { q: `Où se trouve l’outil de coupe dans PrusaSlicer ?`, a: `Sélectionnez un objet et appuyez sur C, ou cliquez sur l’icône de coupe dans la barre d’outils à gauche de la vue 3D.` },
        { q: `À quoi sert l’option Cut to parts ?`, a: `Elle garde les morceaux coupés comme pièces d’un même objet au lieu d’objets séparés. C’est utile pour donner des réglages ou des filaments différents à certaines zones. Pour imprimer les morceaux séparément, laissez-la décochée.` },
        { q: `Quel connecteur choisir ?`, a: `Des chevilles pour un assemblage collé : les deux moitiés s’impriment à plat. Des clips pour un objet à démonter. Des tenons pour éviter d’imprimer des goupilles, si une moitié peut s’imprimer face de coupe en haut.` },
        { q: `PrusaSlicer peut-il découper un modèle en grille automatiquement ?`, a: `Non. Chaque coupe est un plan sur un objet, à répéter pour chaque morceau. Pour de nombreuses pièces, un découpeur qui planifie toute la grille d’un coup va plus vite.` },
      ],
    },
    de: {
      title: `STL teilen in PrusaSlicer: Modell zerschneiden · SplitSTL`,
      desc: `Modell in PrusaSlicer zerschneiden: Schneidewerkzeug, Zapfen, Dübel und Schnapper, Ablage auf der Schnittfläche und wann ein Splitter schneller ist.`,
      h1: `STL in PrusaSlicer teilen: das Schneidewerkzeug`,
      lead: `Mit dem Schneidewerkzeug von PrusaSlicer gelingt ein sauberer Schnitt mit Verbindern direkt im Slicer. Hier der Ablauf, die wichtigen Optionen und der Punkt, ab dem ein Splitter Zeit spart.`,
      sections: [
        {
          id: 'before-you-cut',
          h2: `Vor dem Schneiden`,
          html: `<p>Prüfen Sie, wie weit das Modell wirklich über das Limit hinausgeht. Ein <a href="/printers/prusa-mk4s.html">MK4S</a> druckt 250 × 210 × 220 mm, ein <a href="/printers/prusa-mini.html">MINI+</a> 180 mm in jeder Richtung, ein <a href="/printers/prusa-core-one.html">CORE One</a> 250 × 220 × 270 mm und ein <a href="/printers/prusa-xl.html">XL</a> 360 mm. Manchmal genügt eine Drehung: Probieren Sie das Modell diagonal oder auf einer anderen Seite. Unser kostenloser <a href="/tools/stl-viewer.html">STL-Viewer</a> zeigt die Maße und auf welche Drucker eine Datei passt.</p>
<p>Legen Sie dann fest, wo die Naht hin soll: auf eine ebene Fläche, an eine Kante oder an eine natürliche Trennstelle wie den Übergang von Figur zu Sockel. Ein Schnitt durch ein Gesicht oder feine Details lässt sich später schlecht verstecken.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Schritt für Schritt schneiden`,
          html: `<ol>
<li>Wählen Sie das Objekt aus und drücken Sie <kbd>C</kbd> oder klicken Sie auf das Schneide-Symbol in der Werkzeugleiste links neben der 3D-Ansicht. Schnittebene und Schneide-Panel erscheinen.</li>
<li>Ziehen Sie am Pfeil der Ebene oder geben Sie die Schnitthöhe ein. Neigen Sie die Ebene nur, wenn ein schräger Schnitt wirklich hilft.</li>
<li>Legen Sie für jede Hälfte fest, was nach dem Schnitt passiert. Die Option, die eine Hälfte auf ihre Schnittfläche legt („Place on cut“ in der englischen Oberfläche), ist zum Drucken meist richtig; Sie können sie auch so lassen oder umdrehen.</li>
<li>Lassen Sie „Cut to parts“ deaktiviert, um getrennte Objekte zu erhalten, die Sie einzeln drucken können (siehe FAQ unten).</li>
<li>Fügen Sie bei Bedarf Verbinder hinzu (nächster Abschnitt) und führen Sie den Schnitt aus.</li>
<li>Drücken Sie <kbd>A</kbd>, um das Druckbett anzuordnen. Passen die Hälften nicht gemeinsam darauf, drucken Sie sie nacheinander.</li>
</ol>
<p>Eine Hälfte, die noch zu groß ist, wählen Sie aus und schneiden erneut. Mit dem Werkzeug zum Flachlegen (<kbd>F</kbd>) drucken Sie ein Teil auf einer beliebigen anderen ebenen Fläche.</p>`,
        },
        {
          id: 'plug-dowel-snap',
          h2: `Verbinder: Zapfen, Dübel oder Schnapper`,
          html: `<p>Fügen Sie im Schneide-Panel Verbinder hinzu, klicken Sie auf die Schnittfläche, um jeden zu platzieren, passen Sie sie an und bestätigen Sie. PrusaSlicer bietet Zapfen und Dübel, neuere Versionen zusätzlich Schnappverbinder:</p>
<ul>
<li><strong>Zapfen</strong> („Plug“): ein Stift an der einen Hälfte, ein Loch in der anderen. Keine Extrateile, aber der Stift steht aus der Schnittfläche heraus, die Hälfte kann ohne Stütze nicht darauf liegen.</li>
<li><strong>Dübel</strong> („Dowel“): Löcher in beiden Hälften und ein separater Stift als eigenes Objekt. Beide Hälften behalten eine ebene Druckfläche.</li>
<li><strong>Schnapper</strong> („Snap“): ein Zapfen, der in sein Loch einrastet, für zerlegbare Modelle, solange das Material nicht zu spröde ist.</li>
</ul>
<p>Wählen Sie Form, Größe und Tiefe so, dass jeder Verbinder in vollem Material sitzt, fern von dünnen Wänden und Kanten. Gedruckte Stifte passen selten in Löcher mit demselben Nennmaß: Nutzen Sie die Toleranz-Einstellungen, falls Ihre Version sie hat, oder skalieren Sie den Dübel leicht herunter, und messen Sie das Spiel Ihres Druckers einmal mit dem kostenlosen <a href="/tools/tolerance-test.html">Toleranztest</a>. Magnete sind eine weitere Möglichkeit für zerlegbare Modelle; siehe <a href="/guides/dowels-vs-magnets.html">Dübel oder Magnete</a>.</p>`,
        },
        {
          id: 'print-and-assemble',
          h2: `Drucken und zusammenbauen`,
          html: `<ul>
<li>Verwenden Sie für alle Teile dasselbe Druckprofil, dasselbe Filament und dieselbe Schichthöhe, damit die Oberflächen an der Naht zusammenpassen.</li>
<li>Drucken Sie Stifte möglichst liegend: Stehend brechen sie leicht entlang der Schichtlinien.</li>
<li>Trocken zusammenstecken, erhabene Stellen abschleifen, dann kleben. Sekundenkleber ist bei PLA schnell; Epoxidharz füllt kleine Spalten und eignet sich für große Teile.</li>
<li>Spachteln Sie den Rest der Nahtlinie und schleifen Sie nach; unsere Anleitung zum <a href="/guides/glue-and-finish-seams.html">Kleben und Verspachteln von Nähten</a> zeigt, wie.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Wann ein spezialisierter Splitter schneller ist`,
          html: `<p>PrusaSlicer schneidet pro Vorgang ein Objekt entlang einer Ebene. Braucht ein Modell ein Schnittraster, heißt das: jedes Stück schneiden, neu auswählen und wieder schneiden, Verbinder Fläche für Fläche setzen und bei einem Dutzend ähnlicher Teile den Überblick behalten.</p>
<p><a href="/app.html">SplitSTL</a> erledigt das in einem Durchgang. Es nimmt STL, OBJ, 3MF oder GLB, berechnet die Schnitte aus dem Bauraum Ihres Prusa-Druckers und lässt Sie jede Ebene verschieben. Intelligente Schnitte rücken die Ebenen zu dünneren Querschnitten, und ein Pro-Modus schneidet an natürlichen Gelenken wie Hals oder Sockel statt in einem geraden Raster. Jeder Schnitt bekommt Stifte, Zapfen oder Magnettaschen und eine gravierte Teilenummer, und jedes Teil liegt flach auf seiner größten Schnittfläche. Sie laden ein STL pro Teil, 3MF-Platten für PrusaSlicer, eine bebilderte Montageanleitung und eine Filamentschätzung herunter. Der erste Export ist kostenlos.</p>
<p>Siehe auch die Anleitungen für <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a> und <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a> sowie <a href="/guides/print-bigger-than-build-plate.html">größer drucken als das Druckbett</a>.</p>`,
        },
      ],
      faq: [
        { q: `Wo finde ich das Schneidewerkzeug in PrusaSlicer?`, a: `Objekt auswählen und C drücken oder auf das Schneide-Symbol in der Werkzeugleiste links neben der 3D-Ansicht klicken.` },
        { q: `Was bewirkt die Option Cut to parts?`, a: `Sie behält die geschnittenen Stücke als Teile eines Objekts statt als getrennte Objekte. Das ist nützlich, um Bereichen andere Einstellungen oder Filamente zu geben. Um die Stücke einzeln zu drucken, lassen Sie sie deaktiviert.` },
        { q: `Welchen Verbinder soll ich wählen?`, a: `Dübel für geklebte Modelle, weil beide Hälften flach auf ihrer Schnittfläche gedruckt werden. Schnapper für etwas, das zerlegbar bleiben soll. Zapfen, wenn Sie keine separaten Stifte drucken möchten und eine Hälfte mit der Schnittfläche nach oben drucken können.` },
        { q: `Kann PrusaSlicer ein Modell automatisch in ein Raster zerlegen?`, a: `Nein. Jeder Schnitt ist eine Ebene auf einem Objekt und wird für jedes Stück wiederholt. Bei vielen Teilen ist ein Splitter, der das ganze Raster auf einmal plant, schneller.` },
      ],
    },
  },
  // ---------------------------------------------------------------------------
  {
    slug: 'split-stl-orcaslicer',
    updated: '2026-10-08',
    cta: 'split',
    related: ['split-stl-bambu-studio', 'split-stl-prusaslicer', 'print-bigger-than-build-plate', 'dowels-vs-magnets', 'split-stl-tools-compared'],
    printers: ['creality-k1c', 'elegoo-centauri-carbon', 'anycubic-kobra-3', 'sovol-sv06', 'voron-2-4-350'],
    en: {
      title: `How to Split an STL in OrcaSlicer (Cut Tool) · SplitSTL`,
      desc: `Split a model in OrcaSlicer: the cut plane, plug and dowel connectors, multiple plates, calibrating for a good fit, and when a dedicated splitter is faster.`,
      h1: `Split an STL in OrcaSlicer: cut, connect, print`,
      lead: `OrcaSlicer inherits a full cut tool from Bambu Studio and adds the calibration tests that make connectors fit. Here is a practical workflow for models too big for your bed.`,
      sections: [
        {
          id: 'orca-cut-tool',
          h2: `What OrcaSlicer’s cut tool can do`,
          html: `<p>OrcaSlicer started as a fork of Bambu Studio, which itself grew out of PrusaSlicer, so the cut tool will feel familiar if you have used either. It cuts the selected object along one plane, can lay each half on its cut face and adds connectors: plugs (a peg on one side, a hole on the other) and dowels (holes on both sides plus separate pins). Depending on your version, you may also find a dovetail option.</p>
<p>It is the right tool when a model is just over your limit: a bust slightly too tall for a <a href="/printers/creality-k1c.html">K1C</a> or <a href="/printers/sovol-sv06.html">SV06</a>, or a helmet a little wide for a <a href="/printers/anycubic-kobra-3.html">Kobra 3</a> or <a href="/printers/elegoo-centauri-carbon.html">Centauri Carbon</a>. Even a <a href="/printers/voron-2-4-350.html">Voron 2.4 350</a> runs out of room for life-size cosplay pieces.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Cutting a model step by step`,
          html: `<ol>
<li>Load the model and select it. Try a rotation first: a long model often fits diagonally.</li>
<li>Press <kbd>C</kbd>, or pick the cut tool in the toolbar above the 3D view.</li>
<li>Move the plane by dragging its arrow, or type the height. Keep it level unless an angle hides the seam better.</li>
<li>For each half, choose whether to keep it as it is, place it on the cut face or flip it. Cut face down means a flat, support-free bottom.</li>
<li>Add connectors (next section), then perform the cut.</li>
<li>Press <kbd>A</kbd> to arrange. If the halves don’t fit on one plate, add a plate and move one half onto it.</li>
</ol>
<p>Orca projects hold several plates, so you can keep every piece of a model in one project and slice all plates at once. Any piece that still exceeds the build volume can be cut again.</p>`,
        },
        {
          id: 'connectors-and-fit',
          h2: `Connectors and a good fit`,
          html: `<p>Switch the cut panel to connector editing, click on the cut face to drop connectors, then set type, shape, size and depth. Place them in thick, solid areas: a connector that breaks through a thin wall leaves a hole on the visible surface.</p>
<p>Dowels are usually the better choice because both halves keep a flat face to print on, and a broken pin is easy to reprint. Plugs avoid extra parts but stick out of one cut face, so that half prints cut face up or with support.</p>
<p>Fit depends on your printer’s accuracy. Orca’s calibration menu includes flow rate and pressure advance tests, and a well-tuned flow keeps holes from shrinking and pins from swelling. Then print our free <a href="/tools/tolerance-test.html">tolerance test</a> to find the clearance for a snug fit, and apply it in the connector settings or by scaling the pins. For removable assemblies, compare <a href="/guides/dowels-vs-magnets.html">dowels and magnets</a>.</p>`,
        },
        {
          id: 'print-settings',
          h2: `Print settings for split parts`,
          html: `<ul>
<li>Use one filament, one process profile and one layer height for every part, or the seam will show a change of texture.</li>
<li>Set the seam position (aligned or back, for example) so the layer-start seam lands on a hidden side of each part instead of next to your cut line.</li>
<li>Give parts with connector holes a few extra walls, so the holes don’t crack when you press pins in.</li>
<li>Add a brim to tall parts standing on a small cut face.</li>
<li>Dry-fit, glue, then fill and sand the seam. Our guide to <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a> covers glues and fillers.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `When a dedicated splitter is faster`,
          html: `<p>Orca cuts one object with one plane at a time. Splitting a large model into a grid means repeating the cut on each piece, placing connectors face by face and tracking which of a dozen similar parts goes where.</p>
<p><a href="/app.html">SplitSTL</a> plans every cut at once from your printer’s build volume, with presets such as the K1C, Kobra 3 and Voron 2.4, or a custom size. It reads STL, OBJ, 3MF and GLB, lets you move any plane, can shift planes toward thinner sections (smart cuts) and adds pins, pegs or magnet pockets on every face. Parts get engraved numbers and lie flat on their largest cut face. The download includes one STL per part, 3MF plates to slice in Orca, an illustrated assembly guide and a filament estimate. The preview runs in your browser and the first export is free.</p>
<p>Related: <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> and <a href="/guides/split-stl-tools-compared.html">splitting tools compared</a>.</p>`,
        },
      ],
      faq: [
        { q: `Does OrcaSlicer have a cut tool?`, a: `Yes. Select an object and press C, or use the cut icon in the toolbar. It cuts along a plane and can add plug or dowel connectors.` },
        { q: `Can I put the cut parts on different plates?`, a: `Yes. An Orca project can hold several plates: add a plate, move a part onto it, then slice all plates and print them in turn.` },
        { q: `Why are my dowels too tight?`, a: `Printed holes tend to come out smaller than designed. Calibrate flow first, then print a tolerance test and use the clearance it shows in the connector settings, or scale the pins down slightly.` },
        { q: `Is OrcaSlicer’s cut tool the same as Bambu Studio’s?`, a: `Largely, since Orca is a fork of Bambu Studio, but options and labels can differ between versions of the two programs.` },
      ],
    },
    fr: {
      title: `Découper un STL dans OrcaSlicer, pas à pas · SplitSTL`,
      desc: `Découper un modèle dans OrcaSlicer : plan de coupe, tenons et chevilles, plateaux multiples, calibration de l’ajustement, et quand passer à un découpeur dédié.`,
      h1: `Découper un STL dans OrcaSlicer : couper, assembler, imprimer`,
      lead: `OrcaSlicer hérite de l’outil de coupe de Bambu Studio et ajoute les tests de calibration qui font tenir les connecteurs. Voici une méthode concrète pour les modèles trop grands.`,
      sections: [
        {
          id: 'orca-cut-tool',
          h2: `Ce que sait faire l’outil de coupe d’OrcaSlicer`,
          html: `<p>OrcaSlicer est un fork de Bambu Studio, lui-même issu de PrusaSlicer : l’outil vous sera familier. L’outil coupe l’objet sélectionné selon un plan, peut poser chaque moitié sur sa face de coupe et ajoute des connecteurs : tenons (un picot d’un côté, un trou de l’autre) et chevilles (des trous des deux côtés et des goupilles séparées). Selon votre version, vous trouverez aussi une option queue d’aronde.</p>
<p>C’est le bon outil quand un modèle dépasse de peu : un buste un peu trop haut pour une <a href="/printers/creality-k1c.html">K1C</a> ou une <a href="/printers/sovol-sv06.html">SV06</a>, un casque un peu large pour une <a href="/printers/anycubic-kobra-3.html">Kobra 3</a> ou une <a href="/printers/elegoo-centauri-carbon.html">Centauri Carbon</a>. Même une <a href="/printers/voron-2-4-350.html">Voron 2.4 350</a> manque de place pour une pièce de cosplay grandeur nature.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Couper un modèle étape par étape`,
          html: `<ol>
<li>Chargez le modèle et sélectionnez-le. Essayez d’abord une rotation : un modèle long tient souvent en diagonale.</li>
<li>Appuyez sur <kbd>C</kbd>, ou choisissez l’outil de coupe dans la barre d’outils au-dessus de la vue 3D.</li>
<li>Déplacez le plan avec sa flèche, ou saisissez la hauteur. Gardez-le horizontal, sauf si un angle cache mieux le joint.</li>
<li>Pour chaque moitié, choisissez de la garder telle quelle, de la poser sur sa face de coupe ou de la retourner.</li>
<li>Ajoutez des connecteurs (section suivante), puis lancez la coupe.</li>
<li>Appuyez sur <kbd>A</kbd> pour organiser. Si les moitiés ne tiennent pas sur un plateau, ajoutez-en un et déplacez-y une moitié.</li>
</ol>
<p>Un projet Orca contient plusieurs plateaux : toutes les pièces d’un modèle restent dans le même projet et se tranchent d’un coup. Un morceau qui dépasse encore du volume peut être recoupé.</p>`,
        },
        {
          id: 'connectors-and-fit',
          h2: `Connecteurs et ajustement`,
          html: `<p>Passez le panneau de coupe en édition des connecteurs, cliquez sur la face de coupe pour les placer, puis réglez type, forme, taille et profondeur. Placez-les dans des zones épaisses et pleines : un connecteur qui perce une paroi fine laisse un trou sur la surface visible.</p>
<p>Les chevilles sont en général le meilleur choix : les deux moitiés gardent une face plane pour l’impression, et une goupille cassée se réimprime facilement. Les tenons évitent des pièces en plus mais dépassent d’une face de coupe : cette moitié s’imprime face de coupe en haut ou avec support.</p>
<p>L’ajustement dépend de la précision de votre imprimante. Le menu de calibration d’Orca comprend des tests de débit et de pressure advance ; un débit bien réglé évite que les trous rétrécissent et que les goupilles gonflent. Imprimez ensuite notre <a href="/tools/tolerance-test.html">test de tolérance</a> gratuit pour trouver le bon jeu, à appliquer dans les réglages des connecteurs ou en réduisant les goupilles. Pour un assemblage démontable, comparez <a href="/guides/dowels-vs-magnets.html">chevilles et aimants</a>.</p>`,
        },
        {
          id: 'print-settings',
          h2: `Réglages d’impression des pièces découpées`,
          html: `<ul>
<li>Un seul filament, un seul profil et une seule hauteur de couche pour toutes les pièces, sinon le joint montre un changement de texture.</li>
<li>Réglez la position de la couture (alignée ou à l’arrière, par exemple) pour qu’elle tombe sur une face cachée de chaque pièce.</li>
<li>Donnez quelques parois de plus aux pièces percées pour les connecteurs, afin que les trous ne fendent pas quand vous enfoncez les goupilles.</li>
<li>Ajoutez une bordure (brim) aux pièces hautes posées sur une petite face de coupe.</li>
<li>Assemblez à blanc, collez, puis comblez et poncez le joint. Notre guide pour <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a> présente colles et mastics.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Quand un découpeur dédié va plus vite`,
          html: `<p>Orca coupe un objet avec un plan à la fois. Découper un grand modèle en grille, c’est répéter la coupe sur chaque morceau, placer les connecteurs face par face et retenir laquelle d’une douzaine de pièces semblables va où.</p>
<p><a href="/app.html">SplitSTL</a> planifie toutes les coupes d’un coup d’après le volume de votre imprimante, avec des préréglages comme la K1C, la Kobra 3 et la Voron 2.4, ou une taille personnalisée. Il lit STL, OBJ, 3MF et GLB, vous laisse déplacer chaque plan, peut rapprocher les plans des sections fines (coupes intelligentes) et ajoute chevilles, tenons ou logements d’aimants sur chaque face. Les pièces reçoivent un numéro gravé et sont posées à plat sur leur plus grande face de coupe. Le téléchargement comprend un STL par pièce, des plateaux 3MF à trancher dans Orca, un guide d’assemblage illustré et une estimation du filament. L’aperçu est calculé dans votre navigateur et le premier export est offert.</p>
<p>À lire aussi : <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> et le <a href="/guides/split-stl-tools-compared.html">comparatif des outils de découpe</a>.</p>`,
        },
      ],
      faq: [
        { q: `OrcaSlicer a-t-il un outil de coupe ?`, a: `Oui. Sélectionnez un objet et appuyez sur C, ou utilisez l’icône de coupe dans la barre d’outils. Il coupe selon un plan et peut ajouter des tenons ou des chevilles.` },
        { q: `Peut-on répartir les pièces coupées sur plusieurs plateaux ?`, a: `Oui. Un projet Orca peut contenir plusieurs plateaux : ajoutez-en un, déplacez-y une pièce, puis tranchez tous les plateaux et imprimez-les à la suite.` },
        { q: `Pourquoi mes chevilles sont-elles trop serrées ?`, a: `Les trous imprimés sortent souvent plus petits que prévu. Calibrez d’abord le débit, puis imprimez un test de tolérance et reportez le jeu obtenu dans les réglages des connecteurs, ou réduisez légèrement les goupilles.` },
        { q: `L’outil de coupe d’OrcaSlicer est-il le même que celui de Bambu Studio ?`, a: `En grande partie, puisqu’Orca est un fork de Bambu Studio, mais les options et libellés peuvent varier selon les versions des deux logiciels.` },
      ],
    },
    de: {
      title: `STL teilen in OrcaSlicer: Modell zerschneiden · SplitSTL`,
      desc: `Modell in OrcaSlicer zerschneiden: Schnittebene, Zapfen und Dübel, mehrere Druckplatten, Kalibrierung für gute Passung und wann ein Splitter schneller ist.`,
      h1: `STL in OrcaSlicer teilen: schneiden, verbinden, drucken`,
      lead: `OrcaSlicer übernimmt ein vollständiges Schneidewerkzeug von Bambu Studio und bringt die Kalibriertests mit, die Verbinder passend machen. Hier ein praxisnaher Ablauf für Modelle, die zu groß für Ihr Druckbett sind.`,
      sections: [
        {
          id: 'orca-cut-tool',
          h2: `Was das Schneidewerkzeug von OrcaSlicer kann`,
          html: `<p>OrcaSlicer ist als Fork von Bambu Studio entstanden, das wiederum auf PrusaSlicer zurückgeht. Wer eines der beiden kennt, findet sich sofort zurecht. Das Werkzeug schneidet das ausgewählte Objekt entlang einer Ebene, kann jede Hälfte auf ihre Schnittfläche legen und fügt Verbinder hinzu: Zapfen (Stift auf der einen Seite, Loch auf der anderen) und Dübel (Löcher auf beiden Seiten plus separate Stifte). Je nach Version gibt es auch eine Schwalbenschwanz-Option.</p>
<p>Es ist das richtige Werkzeug, wenn ein Modell knapp über dem Limit liegt: eine Büste etwas zu hoch für einen <a href="/printers/creality-k1c.html">K1C</a> oder <a href="/printers/sovol-sv06.html">SV06</a>, ein Helm etwas zu breit für einen <a href="/printers/anycubic-kobra-3.html">Kobra 3</a> oder <a href="/printers/elegoo-centauri-carbon.html">Centauri Carbon</a>. Selbst einem <a href="/printers/voron-2-4-350.html">Voron 2.4 350</a> fehlt der Platz für lebensgroße Cosplay-Teile.</p>`,
        },
        {
          id: 'cut-step-by-step',
          h2: `Ein Modell Schritt für Schritt zerschneiden`,
          html: `<ol>
<li>Laden Sie das Modell und wählen Sie es aus. Versuchen Sie zuerst eine Drehung: Ein langes Modell passt oft diagonal.</li>
<li>Drücken Sie <kbd>C</kbd> oder wählen Sie das Schneidewerkzeug in der Werkzeugleiste über der 3D-Ansicht.</li>
<li>Verschieben Sie die Ebene am Pfeil oder geben Sie die Höhe ein. Bleiben Sie waagerecht, außer ein Winkel versteckt die Naht besser.</li>
<li>Legen Sie für jede Hälfte fest: so lassen, auf die Schnittfläche legen oder umdrehen. Schnittfläche unten heißt flache Unterseite ohne Stützen.</li>
<li>Fügen Sie Verbinder hinzu (nächster Abschnitt) und führen Sie den Schnitt aus.</li>
<li>Drücken Sie <kbd>A</kbd> zum Anordnen. Passen die Hälften nicht auf eine Platte, fügen Sie eine Platte hinzu und verschieben eine Hälfte dorthin.</li>
</ol>
<p>Ein Orca-Projekt fasst mehrere Platten: Alle Teile eines Modells bleiben in einem Projekt und lassen sich gemeinsam slicen. Ein Stück, das noch über den Bauraum hinausgeht, schneiden Sie erneut.</p>`,
        },
        {
          id: 'connectors-and-fit',
          h2: `Verbinder und gute Passung`,
          html: `<p>Schalten Sie das Schneide-Panel in die Verbinder-Bearbeitung, klicken Sie auf die Schnittfläche, um Verbinder zu setzen, und stellen Sie Typ, Form, Größe und Tiefe ein. Setzen Sie sie in dicke, volle Bereiche: Ein Verbinder, der durch eine dünne Wand bricht, hinterlässt ein Loch in der sichtbaren Oberfläche.</p>
<p>Dübel sind meist die bessere Wahl, weil beide Hälften eine ebene Druckfläche behalten und ein abgebrochener Stift schnell nachgedruckt ist. Zapfen sparen Extrateile, stehen aber aus einer Schnittfläche heraus: Diese Hälfte wird mit der Schnittfläche nach oben oder mit Stütze gedruckt.</p>
<p>Die Passung hängt von der Genauigkeit Ihres Druckers ab. Das Kalibriermenü von Orca enthält Tests für Flussrate und Pressure Advance; ein gut eingestellter Fluss verhindert, dass Löcher schrumpfen und Stifte dicker werden. Drucken Sie danach unseren kostenlosen <a href="/tools/tolerance-test.html">Toleranztest</a>, um das Spiel für eine stramme Passung zu finden, und übernehmen Sie es in die Verbinder-Einstellungen oder skalieren Sie die Stifte. Für zerlegbare Modelle vergleichen Sie <a href="/guides/dowels-vs-magnets.html">Dübel und Magnete</a>.</p>`,
        },
        {
          id: 'print-settings',
          h2: `Druckeinstellungen für geteilte Teile`,
          html: `<ul>
<li>Ein Filament, ein Prozessprofil und eine Schichthöhe für alle Teile, sonst zeigt die Naht einen Wechsel der Oberfläche.</li>
<li>Stellen Sie die Nahtposition ein (zum Beispiel ausgerichtet oder hinten), damit der Schichtbeginn auf einer verdeckten Seite jedes Teils liegt und nicht neben Ihrer Schnittlinie.</li>
<li>Geben Sie Teilen mit Verbinderlöchern ein paar Wände mehr, damit die Löcher beim Eindrücken der Stifte nicht reißen.</li>
<li>Hohe Teile auf einer kleinen Schnittfläche bekommen einen Brim.</li>
<li>Trocken zusammenstecken, kleben, dann die Naht spachteln und schleifen. Unsere Anleitung zum <a href="/guides/glue-and-finish-seams.html">Kleben und Verspachteln von Nähten</a> stellt Kleber und Füller vor.</li>
</ul>`,
        },
        {
          id: 'when-a-splitter-is-faster',
          h2: `Wann ein spezialisierter Splitter schneller ist`,
          html: `<p>Orca schneidet ein Objekt mit jeweils einer Ebene. Ein großes Modell in ein Raster zu zerlegen heißt: den Schnitt an jedem Stück wiederholen, Verbinder Fläche für Fläche setzen und bei einem Dutzend ähnlicher Teile wissen, welches wohin gehört.</p>
<p><a href="/app.html">SplitSTL</a> plant alle Schnitte auf einmal aus dem Bauraum Ihres Druckers, mit Voreinstellungen wie K1C, Kobra 3 und Voron 2.4 oder einer eigenen Größe. Es liest STL, OBJ, 3MF und GLB, lässt Sie jede Ebene verschieben, kann Ebenen zu dünneren Querschnitten rücken (intelligente Schnitte) und setzt Stifte, Zapfen oder Magnettaschen auf jede Fläche. Die Teile bekommen gravierte Nummern und liegen flach auf ihrer größten Schnittfläche. Der Download enthält ein STL pro Teil, 3MF-Platten zum Slicen in Orca, eine bebilderte Montageanleitung und eine Filamentschätzung. Die Vorschau läuft in Ihrem Browser, der erste Export ist kostenlos.</p>
<p>Weiterlesen: <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> und der <a href="/guides/split-stl-tools-compared.html">Vergleich der Werkzeuge zum Teilen</a>.</p>`,
        },
      ],
      faq: [
        { q: `Hat OrcaSlicer ein Schneidewerkzeug?`, a: `Ja. Objekt auswählen und C drücken oder das Schneide-Symbol in der Werkzeugleiste nutzen. Es schneidet entlang einer Ebene und kann Zapfen oder Dübel hinzufügen.` },
        { q: `Kann ich die geschnittenen Teile auf mehrere Platten verteilen?`, a: `Ja. Ein Orca-Projekt kann mehrere Platten enthalten: Platte hinzufügen, ein Teil darauf verschieben, dann alle Platten slicen und nacheinander drucken.` },
        { q: `Warum sitzen meine Dübel zu stramm?`, a: `Gedruckte Löcher fallen oft kleiner aus als konstruiert. Kalibrieren Sie zuerst den Fluss, drucken Sie dann einen Toleranztest und übernehmen Sie das ermittelte Spiel in die Verbinder-Einstellungen, oder skalieren Sie die Stifte leicht herunter.` },
        { q: `Ist das Schneidewerkzeug von OrcaSlicer dasselbe wie in Bambu Studio?`, a: `Weitgehend, da Orca ein Fork von Bambu Studio ist. Optionen und Beschriftungen können sich zwischen den Versionen beider Programme aber unterscheiden.` },
      ],
    },
  },
  // ---------------------------------------------------------------------------
  {
    slug: 'split-stl-cura',
    updated: '2026-10-08',
    cta: 'split',
    related: ['split-stl-prusaslicer', 'split-stl-orcaslicer', 'print-bigger-than-build-plate', 'glue-and-finish-seams', 'split-stl-tools-compared'],
    printers: ['creality-ender-3-v3-se', 'creality-k1-max', 'elegoo-neptune-4-pro'],
    en: {
      title: `Split an STL in Cura: Workarounds That Work · SplitSTL`,
      desc: `UltiMaker Cura has no plane cut tool like other slicers. Here are the workarounds that work, their limits, and how to split a model before importing it.`,
      h1: `How to split a model for UltiMaker Cura`,
      lead: `Cura is an excellent slicer, but it has no built-in plane cut tool like PrusaSlicer, Bambu Studio or OrcaSlicer. Here are the workarounds that actually work, and what each one can’t do.`,
      sections: [
        {
          id: 'what-cura-can-do',
          h2: `What Cura can and cannot do`,
          html: `<p>Cura can scale, rotate, mirror and arrange models, and it slices very well. What it lacks is a cut tool: there is no built-in way to slice a solid model along a plane into two printable halves with connectors, as the cut tools of other slicers do.</p>
<p>That leaves three workarounds: sinking the model below the plate, trying a Marketplace plugin, or splitting the file before it reaches Cura. With an <a href="/printers/creality-ender-3-v3-se.html">Ender-3 V3 SE</a> (220 × 220 × 250 mm) or a <a href="/printers/elegoo-neptune-4-pro.html">Neptune 4 Pro</a>, oversized models come up often enough to deserve a routine; even a <a href="/printers/creality-k1-max.html">K1 Max</a> stops at 300 mm.</p>`,
        },
        {
          id: 'sink-below-the-plate',
          h2: `Workaround 1: sink the model below the plate`,
          html: `<p>Cura only prints what is above the build plate. If you stop it from dropping models onto the plate, you can push part of a model below it and print just the top section.</p>
<ol>
<li>In the preferences, untick <strong>Automatically drop models to the build plate</strong>.</li>
<li>Select the model, open the Move tool and lower it by the height you want to leave out, with a negative Z value.</li>
<li>Slice and check the layer preview: the first layer should start exactly where you want the cut.</li>
<li>For the other section, rotate the model 180° (rotate, don’t mirror) so the remaining part is on top, lower it so the cut height sits at the plate, and slice again.</li>
</ol>
<p>Each cut face ends up perfectly flat on the plate. The limits are real, though:</p>
<ul>
<li>horizontal cuts only, in the model’s current orientation;</li>
<li>positions you calculate yourself: the second lowering is the model height minus the first;</li>
<li>no connectors, so the parts only butt together with glue unless you drill holes afterwards;</li>
<li>no mesh is saved: Cura keeps the whole model, so there is no STL of each part to reuse or share.</li>
</ul>`,
        },
        {
          id: 'marketplace-plugins',
          h2: `Workaround 2: Marketplace plugins`,
          html: `<p>The Cura Marketplace has plugins that add mesh utilities. Mesh Tools, one of the best known, focuses on checking and fixing meshes and on splitting a model into the separate shells it already contains. That helps with a file exported as several disconnected bodies, but it is not the same as cutting through solid material.</p>
<p>Before relying on any plugin for cutting, read its description, check which Cura versions it supports and test it on a simple model. Even a plugin that cuts will rarely add connectors, number the parts or lay them flat for you.</p>`,
        },
        {
          id: 'split-before-cura',
          h2: `Workaround 3: split the file before Cura`,
          html: `<p>The cleanest option is to split the model first and import the parts into Cura as ordinary STL files. Free slicers such as PrusaSlicer and OrcaSlicer have cut tools and can export the parts (see our <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> and <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a> guides), which works well for one or two cuts.</p>
<p>For more parts, <a href="/app.html">SplitSTL</a> does it in the browser. Choose your printer (presets cover the Ender-3 family, K1 Max and Neptune 4 Pro, or enter a custom volume) and it computes the cuts so every part fits, lets you move the planes, adds pins, pegs or magnet pockets, engraves part numbers on the cut faces and lays each part flat on its largest cut face. You get one STL per part to drop into Cura, an illustrated assembly guide and a filament estimate. The first export is free.</p>`,
        },
        {
          id: 'printing-parts-in-cura',
          h2: `Printing the parts in Cura`,
          html: `<ul>
<li>Slice all parts with the same profile and material, so the surfaces match across each seam.</li>
<li>Print each part on its cut face whenever possible: it is flat and needs no support.</li>
<li>Test pin clearance once with our free <a href="/tools/tolerance-test.html">tolerance test</a>. If holes still come out tight, Cura’s horizontal expansion settings, including one for holes, can open them up slightly.</li>
<li>Glue, fill and sand the seams; our guide to <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a> walks through it.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Does Cura have a cut tool?`, a: `Not a plane cut tool like those in PrusaSlicer, Bambu Studio or OrcaSlicer. You can hide part of a model below the plate, try a plugin, or split the file before importing it.` },
        { q: `How do I print only part of a model in Cura?`, a: `Turn off automatic dropping to the build plate in the preferences, then lower the model with the Move tool. Only the part above the plate is sliced.` },
        { q: `Can I export the cut parts from Cura as STL files?`, a: `No. Sinking a model only changes what gets sliced; the model itself stays whole. To get one STL per part, split the model in another tool first.` },
        { q: `What should I use to split a model I will print with Cura?`, a: `A free slicer with a cut tool, such as PrusaSlicer or OrcaSlicer, for one or two cuts. For many parts with connectors and numbering, a dedicated splitter is faster.` },
      ],
    },
    fr: {
      title: `Découper un STL pour Cura : les solutions · SplitSTL`,
      desc: `UltiMaker Cura n’a pas d’outil de coupe par plan comme les autres slicers. Voici les solutions qui marchent, leurs limites, et comment découper avant l’import.`,
      h1: `Découper un modèle pour UltiMaker Cura`,
      lead: `Cura est un excellent slicer, mais il n’a pas d’outil de coupe par plan intégré comme PrusaSlicer, Bambu Studio ou OrcaSlicer. Voici les contournements qui fonctionnent vraiment, et ce que chacun ne sait pas faire.`,
      sections: [
        {
          id: 'what-cura-can-do',
          h2: `Ce que Cura sait faire, et ce qu’il ne fait pas`,
          html: `<p>Cura sait mettre à l’échelle, tourner, mettre en miroir et organiser les modèles, et il tranche très bien. Ce qui lui manque, c’est un outil de coupe : aucune fonction intégrée ne coupe un modèle plein selon un plan en deux moitiés imprimables avec connecteurs, comme le font les autres slicers.</p>
<p>Restent trois contournements : enfoncer le modèle sous le plateau, essayer un plugin du Marketplace, ou découper le fichier avant Cura. Avec une <a href="/printers/creality-ender-3-v3-se.html">Ender-3 V3 SE</a> (220 × 220 × 250 mm) ou une <a href="/printers/elegoo-neptune-4-pro.html">Neptune 4 Pro</a>, les modèles trop grands reviennent assez souvent pour mériter une méthode ; même une <a href="/printers/creality-k1-max.html">K1 Max</a> s’arrête à 300 mm.</p>`,
        },
        {
          id: 'sink-below-the-plate',
          h2: `Solution 1 : enfoncer le modèle sous le plateau`,
          html: `<p>Cura n’imprime que ce qui se trouve au-dessus du plateau. Si vous l’empêchez de poser les modèles sur le plateau, vous pouvez enfoncer une partie du modèle dessous et n’imprimer que la section du haut.</p>
<ol>
<li>Dans les préférences, décochez l’option qui dépose automatiquement les modèles sur le plateau (« Automatically drop models to the build plate » en anglais).</li>
<li>Sélectionnez le modèle, ouvrez l’outil Déplacer et abaissez-le de la hauteur à exclure, avec une valeur Z négative.</li>
<li>Tranchez et vérifiez l’aperçu des couches : la première couche doit commencer exactement à l’endroit de la coupe.</li>
<li>Pour l’autre section, faites tourner le modèle de 180° (rotation, pas miroir) pour que la partie restante soit en haut, abaissez-le pour que la hauteur de coupe soit au niveau du plateau, et tranchez à nouveau.</li>
</ol>
<p>Chaque face de coupe se retrouve parfaitement plane sur le plateau. Mais les limites sont réelles :</p>
<ul>
<li>coupes horizontales uniquement, dans l’orientation actuelle du modèle ;</li>
<li>positions à calculer vous-même : le second abaissement vaut la hauteur du modèle moins le premier ;</li>
<li>aucun connecteur : les pièces se collent bout à bout, sauf si vous percez des trous ensuite ;</li>
<li>aucun maillage enregistré : Cura garde le modèle entier, donc pas de STL par pièce à réutiliser ou partager.</li>
</ul>`,
        },
        {
          id: 'marketplace-plugins',
          h2: `Solution 2 : les plugins du Marketplace`,
          html: `<p>Le Marketplace de Cura propose des plugins d’outils de maillage. Mesh Tools, l’un des plus connus, sert surtout à vérifier et réparer les maillages et à séparer un modèle en coques déjà disjointes. C’est utile pour un fichier exporté en plusieurs corps séparés, mais ce n’est pas une coupe dans la matière.</p>
<p>Avant de compter sur un plugin pour couper, lisez sa description, vérifiez les versions de Cura prises en charge et testez-le sur un modèle simple. Même un plugin qui coupe ajoute rarement des connecteurs, numérote les pièces ou les pose à plat.</p>`,
        },
        {
          id: 'split-before-cura',
          h2: `Solution 3 : découper le fichier avant Cura`,
          html: `<p>Le plus propre est de découper le modèle d’abord, puis d’importer les pièces dans Cura comme des STL ordinaires. Des slicers gratuits comme PrusaSlicer et OrcaSlicer ont un outil de coupe et peuvent exporter les pièces (voir nos guides <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> et <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>), ce qui suffit pour une ou deux coupes.</p>
<p>Au-delà, <a href="/app.html">SplitSTL</a> le fait dans le navigateur. Choisissez votre imprimante (préréglages pour la famille Ender-3, la K1 Max et la Neptune 4 Pro, ou volume personnalisé) : il calcule les coupes pour que chaque pièce tienne, vous laisse déplacer les plans, ajoute chevilles, tenons ou logements d’aimants, grave les numéros sur les faces de coupe et pose chaque pièce à plat sur sa plus grande face de coupe. Vous obtenez un STL par pièce à glisser dans Cura, un guide d’assemblage illustré et une estimation du filament. Le premier export est offert.</p>`,
        },
        {
          id: 'printing-parts-in-cura',
          h2: `Imprimer les pièces dans Cura`,
          html: `<ul>
<li>Tranchez toutes les pièces avec le même profil et le même matériau, pour que les surfaces se ressemblent à chaque joint.</li>
<li>Imprimez chaque pièce sur sa face de coupe dès que possible : elle est plane et ne demande pas de support.</li>
<li>Testez une fois le jeu des chevilles avec notre <a href="/tools/tolerance-test.html">test de tolérance</a> gratuit. Si les trous restent serrés, les réglages d’expansion horizontale de Cura, dont un réservé aux trous, permettent de les ouvrir légèrement.</li>
<li>Collez, comblez et poncez les joints ; notre guide pour <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a> détaille chaque étape.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Cura a-t-il un outil de coupe ?`, a: `Pas d’outil de coupe par plan comme dans PrusaSlicer, Bambu Studio ou OrcaSlicer. Vous pouvez cacher une partie du modèle sous le plateau, essayer un plugin ou découper le fichier avant l’import.` },
        { q: `Comment imprimer seulement une partie d’un modèle dans Cura ?`, a: `Désactivez le dépôt automatique sur le plateau dans les préférences, puis abaissez le modèle avec l’outil Déplacer. Seule la partie au-dessus du plateau est tranchée.` },
        { q: `Peut-on exporter les pièces coupées depuis Cura en STL ?`, a: `Non. Enfoncer un modèle change seulement ce qui est tranché ; le modèle reste entier. Pour obtenir un STL par pièce, découpez d’abord le modèle dans un autre outil.` },
        { q: `Avec quoi découper un modèle que j’imprimerai dans Cura ?`, a: `Un slicer gratuit avec outil de coupe, comme PrusaSlicer ou OrcaSlicer, pour une ou deux coupes. Pour de nombreuses pièces avec connecteurs et numéros, un découpeur dédié va plus vite.` },
      ],
    },
    de: {
      title: `STL teilen für Cura: Workarounds im Überblick · SplitSTL`,
      desc: `UltiMaker Cura hat kein Schneidewerkzeug wie andere Slicer. Hier die Workarounds, die funktionieren, ihre Grenzen und wie Sie ein Modell vorher zerschneiden.`,
      h1: `Ein Modell für UltiMaker Cura zerschneiden`,
      lead: `Cura ist ein hervorragender Slicer, hat aber kein eingebautes Schneidewerkzeug mit Schnittebene wie PrusaSlicer, Bambu Studio oder OrcaSlicer. Hier die Workarounds, die wirklich funktionieren, und was jeder davon nicht kann.`,
      sections: [
        {
          id: 'what-cura-can-do',
          h2: `Was Cura kann und was nicht`,
          html: `<p>Cura kann Modelle skalieren, drehen, spiegeln und anordnen, und das Slicen selbst beherrscht es sehr gut. Was fehlt, ist ein Schneidewerkzeug: Es gibt keine eingebaute Funktion, die ein volles Modell entlang einer Ebene in zwei druckbare Hälften mit Verbindern teilt, wie es die anderen Slicer tun.</p>
<p>Bleiben drei Workarounds: das Modell unter die Druckplatte absenken, ein Plugin aus dem Marketplace probieren oder die Datei schon vor Cura zerschneiden. Mit einem <a href="/printers/creality-ender-3-v3-se.html">Ender-3 V3 SE</a> (220 × 220 × 250 mm) oder einem <a href="/printers/elegoo-neptune-4-pro.html">Neptune 4 Pro</a> kommen zu große Modelle oft genug vor, um sich eine Routine zuzulegen; selbst ein <a href="/printers/creality-k1-max.html">K1 Max</a> endet bei 300 mm.</p>`,
        },
        {
          id: 'sink-below-the-plate',
          h2: `Workaround 1: Modell unter die Druckplatte absenken`,
          html: `<p>Cura druckt nur, was über der Druckplatte liegt. Wenn Sie verhindern, dass Modelle automatisch auf die Platte fallen, können Sie einen Teil des Modells darunter schieben und nur den oberen Abschnitt drucken.</p>
<ol>
<li>Deaktivieren Sie in den Einstellungen die Option, die Modelle automatisch auf die Druckplatte legt („Automatically drop models to the build plate“ in der englischen Oberfläche).</li>
<li>Wählen Sie das Modell aus, öffnen Sie das Verschieben-Werkzeug und senken Sie es um die Höhe ab, die wegfallen soll, mit einem negativen Z-Wert.</li>
<li>Slicen Sie und prüfen Sie die Schichtvorschau: Die erste Schicht sollte genau an der gewünschten Schnittstelle beginnen.</li>
<li>Für den anderen Abschnitt drehen Sie das Modell um 180° (drehen, nicht spiegeln), sodass der restliche Teil oben liegt, senken es so ab, dass die Schnitthöhe auf der Platte liegt, und slicen erneut.</li>
</ol>
<p>Jede Schnittfläche liegt perfekt eben auf der Platte. Die Grenzen sind aber deutlich:</p>
<ul>
<li>nur waagerechte Schnitte, in der aktuellen Ausrichtung des Modells;</li>
<li>Positionen rechnen Sie selbst: Die zweite Absenkung ist die Modellhöhe minus die erste;</li>
<li>keine Verbinder, die Teile werden stumpf verklebt, außer Sie bohren nachträglich Löcher;</li>
<li>kein Netz wird gespeichert: Cura behält das ganze Modell, es gibt also kein STL pro Teil zum Weiterverwenden oder Teilen.</li>
</ul>`,
        },
        {
          id: 'marketplace-plugins',
          h2: `Workaround 2: Plugins aus dem Marketplace`,
          html: `<p>Im Cura Marketplace gibt es Plugins mit Mesh-Werkzeugen. Mesh Tools, eines der bekanntesten, dient vor allem zum Prüfen und Reparieren von Netzen und zum Auftrennen eines Modells in die getrennten Körper, die es bereits enthält. Das hilft bei einer Datei aus mehreren losen Körpern, ist aber kein Schnitt durch volles Material.</p>
<p>Bevor Sie sich beim Schneiden auf ein Plugin verlassen, lesen Sie die Beschreibung, prüfen Sie die unterstützten Cura-Versionen und testen Sie es an einem einfachen Modell. Selbst ein Plugin, das schneidet, setzt selten Verbinder, nummeriert die Teile oder legt sie flach hin.</p>`,
        },
        {
          id: 'split-before-cura',
          h2: `Workaround 3: Datei vor Cura zerschneiden`,
          html: `<p>Am saubersten ist es, das Modell zuerst zu zerschneiden und die Teile als normale STL-Dateien in Cura zu importieren. Kostenlose Slicer wie PrusaSlicer und OrcaSlicer haben ein Schneidewerkzeug und können die Teile exportieren (siehe unsere Anleitungen für <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> und <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>); für ein oder zwei Schnitte reicht das.</p>
<p>Bei mehr Teilen erledigt <a href="/app.html">SplitSTL</a> das im Browser. Wählen Sie Ihren Drucker (Voreinstellungen für die Ender-3-Familie, K1 Max und Neptune 4 Pro oder ein eigener Bauraum): SplitSTL berechnet die Schnitte so, dass jedes Teil passt, lässt Sie die Ebenen verschieben, setzt Stifte, Zapfen oder Magnettaschen, graviert Teilenummern in die Schnittflächen und legt jedes Teil flach auf seine größte Schnittfläche. Sie erhalten ein STL pro Teil für Cura, eine bebilderte Montageanleitung und eine Filamentschätzung. Der erste Export ist kostenlos.</p>`,
        },
        {
          id: 'printing-parts-in-cura',
          h2: `Die Teile in Cura drucken`,
          html: `<ul>
<li>Slicen Sie alle Teile mit demselben Profil und Material, damit die Oberflächen an jeder Naht zusammenpassen.</li>
<li>Drucken Sie jedes Teil wenn möglich auf seiner Schnittfläche: Sie ist eben und braucht keine Stützen.</li>
<li>Prüfen Sie das Spiel der Stifte einmal mit unserem kostenlosen <a href="/tools/tolerance-test.html">Toleranztest</a>. Sind Löcher trotzdem zu eng, können die Einstellungen zur horizontalen Erweiterung in Cura, darunter eine eigene für Löcher, sie leicht öffnen.</li>
<li>Kleben, spachteln, schleifen: Unsere Anleitung zum <a href="/guides/glue-and-finish-seams.html">Kleben und Verspachteln von Nähten</a> zeigt die Schritte.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Hat Cura ein Schneidewerkzeug?`, a: `Kein Schneidewerkzeug mit Schnittebene wie PrusaSlicer, Bambu Studio oder OrcaSlicer. Sie können einen Teil des Modells unter der Platte verstecken, ein Plugin probieren oder die Datei vor dem Import zerschneiden.` },
        { q: `Wie drucke ich in Cura nur einen Teil eines Modells?`, a: `Schalten Sie in den Einstellungen das automatische Ablegen auf der Druckplatte aus und senken Sie das Modell mit dem Verschieben-Werkzeug ab. Nur der Teil über der Platte wird gesliced.` },
        { q: `Kann ich die Teile aus Cura als STL exportieren?`, a: `Nein. Das Absenken ändert nur, was gesliced wird; das Modell selbst bleibt ganz. Für ein STL pro Teil zerschneiden Sie das Modell zuerst in einem anderen Werkzeug.` },
        { q: `Womit zerschneide ich ein Modell, das ich mit Cura drucke?`, a: `Mit einem kostenlosen Slicer mit Schneidewerkzeug wie PrusaSlicer oder OrcaSlicer für ein oder zwei Schnitte. Für viele Teile mit Verbindern und Nummern ist ein spezialisierter Splitter schneller.` },
      ],
    },
  },
  // ---------------------------------------------------------------------------
  {
    slug: 'print-bigger-than-build-plate',
    updated: '2026-10-08',
    cta: 'split',
    related: ['dowels-vs-magnets', 'glue-and-finish-seams', 'cosplay-helmet-split', 'repair-non-manifold-stl', 'split-stl-tools-compared'],
    printers: ['bambu-lab-a1-mini', 'prusa-mini', 'creality-ender-3-v3-se', 'elegoo-saturn-4-ultra'],
    en: {
      title: `How to Print Something Bigger Than Your 3D Printer · SplitSTL`,
      desc: `Print an object bigger than your build plate: scale or split, where to cut, part orientation, pins and magnets, tolerances, material and hiding the seams.`,
      h1: `How to print an object bigger than your printer`,
      lead: `A small printer doesn’t limit you to small prints: split the model into parts that fit, join them cleanly and the seams can all but disappear.`,
      sections: [
        {
          id: 'scale-or-split',
          h2: `Scale it down or split it?`,
          html: `<p>First, does the object need to be this big? Scaling down is one click in any slicer and keeps the model in one piece: the right call for a display piece, as long as thin walls and small details stay printable.</p>
<p>Split when size matters: a helmet that must fit a head, a part that mates with something real, a full-size prop. Splitting keeps every detail and the true dimensions, at the cost of some assembly. On a 180 mm printer such as the <a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> or <a href="/printers/prusa-mini.html">MINI+</a>, or a resin printer like the <a href="/printers/elegoo-saturn-4-ultra.html">Saturn 4 Ultra</a>, this comes up all the time. Load the file in our free <a href="/tools/stl-viewer.html">STL viewer</a> first: it shows the real dimensions and which printers it fits on. A model a few millimetres too tall often fits diagonally or lying down.</p>`,
        },
        {
          id: 'where-to-cut',
          h2: `Choosing where to cut`,
          html: `<p>Where the seams go decides how the finished piece looks. Good places to cut:</p>
<ul>
<li><strong>Natural joints</strong>: neck, wrists, waist, the line between a figure and its base, a change of colour. A seam there looks intended.</li>
<li><strong>Flat or simple areas</strong>: a flat surface is easy to fill and sand, while a seam through fine texture, a face or lettering is hard to hide.</li>
<li><strong>Hidden sides</strong>: the back, the underside, the inside of a helmet.</li>
<li><strong>Thinner cross-sections</strong>: a smaller cut face means a shorter seam to finish, as long as it leaves room for connectors and glue.</li>
</ul>
<p>Use as few cuts as the build volume allows and keep them parallel to the main axes where you can: parts align and print more easily. In <a href="/app.html">SplitSTL</a>, smart cuts move planes toward thinner sections automatically, and the Pro mode cuts at natural joints such as the neck, arms or base instead of a straight grid. See also <a href="/guides/cosplay-helmet-split.html">splitting a cosplay helmet</a>.</p>`,
        },
        {
          id: 'orient-each-part',
          h2: `Orienting each part`,
          html: `<ul>
<li>A cut face on the plate is usually best: it is flat, sticks well and needs no support, and the seam edge is the crisp first layer.</li>
<li>Check overhangs: sometimes another face needs less support.</li>
<li>Think about strength. Layer lines are the weak direction, so a thin part under load, such as a blade or a handle, should have its layers running along its length.</li>
<li>Resin parts are usually tilted and supported, so the flat face matters less there. Keep supports off the cut face so it stays flat for gluing.</li>
</ul>`,
        },
        {
          id: 'connectors-and-tolerances',
          h2: `Connectors and tolerances`,
          html: `<ul>
<li><strong>Pins or dowels</strong>: holes in both parts and a separate pin. Simple, strong and the default for glued builds; wooden dowels or metal rods of the same diameter work too.</li>
<li><strong>Integrated pegs</strong>: a peg on one part, a hole in the other. No loose pins, but that part can’t print flat on its cut face.</li>
<li><strong>Magnets</strong>: pockets on both sides for a build you can take apart. Check the polarity before gluing them in.</li>
<li><strong>Glue only</strong>: fine for small, light parts with large flat contact faces.</li>
</ul>
<p>Printed holes come out smaller and pins larger than designed, so connectors need clearance, and the right amount depends on your printer, nozzle and material. Don’t guess: print our free <a href="/tools/tolerance-test.html">tolerance test</a> once per printer and material, and use the tightest clearance that still assembles by hand. Our comparison of <a href="/guides/dowels-vs-magnets.html">dowels and magnets</a> goes further.</p>`,
        },
        {
          id: 'plan-the-prints',
          h2: `Estimating material and planning the prints`,
          html: `<ul>
<li>Check the volume and estimated weight in the STL viewer, then work out the cost with our <a href="/tools/3d-print-calculators.html">3D printing calculators</a>.</li>
<li>Have enough filament from one batch: shades can differ between spools, and a colour change halfway up a model is obvious.</li>
<li>If the file shows holes or errors, fix it before splitting; see <a href="/guides/repair-non-manifold-stl.html">repairing a non-manifold STL</a>.</li>
<li>Print one part with connectors first, check the fit, then print the rest.</li>
</ul>`,
        },
        {
          id: 'glue-and-finish',
          h2: `Gluing, sanding and filling seams`,
          html: `<ol>
<li>Dry-fit every part. Sand high spots and any elephant’s foot on the cut faces until the parts sit flush.</li>
<li>Glue: cyanoacrylate for quick bonds on PLA, two-part epoxy for large or load-bearing joints, since it also fills small gaps. ABS and ASA can be solvent-welded with acetone, and resin parts can be joined with a little of the same resin cured under UV light.</li>
<li>Fill the seam line with putty or filler, let it cure, then sand flush, working up through the grits.</li>
<li>Spray a filler primer to reveal what is left, fill and sand again, then paint.</li>
</ol>
<p>More in our guide to <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a>.</p>`,
        },
      ],
      faq: [
        { q: `Should I scale or split a model that is too big?`, a: `Scale it if the exact size doesn’t matter and the details survive. Split it if the object must keep its real dimensions or fine detail, such as a wearable helmet or a part that fits something else.` },
        { q: `How much clearance do printed pins need?`, a: `It depends on the printer, nozzle and material, so measure it: print a tolerance test with a range of clearances and use the tightest one that still assembles by hand.` },
        { q: `Does splitting make the model weaker?`, a: `A glued joint with pins is strong enough for display pieces and most props. For parts under load, run dowels or metal rods across the joint, use epoxy, and orient layers along the load.` },
      ],
    },
    fr: {
      title: `Imprimer un objet plus grand que son imprimante 3D · SplitSTL`,
      desc: `Imprimer plus grand que son plateau : réduire ou découper, où couper, orienter les pièces, chevilles et aimants, tolérances, matière et joints invisibles.`,
      h1: `Imprimer un objet plus grand que son imprimante`,
      lead: `Une petite imprimante ne condamne pas aux petites pièces : découpez le modèle en morceaux qui tiennent, assemblez-les proprement, et les joints peuvent presque disparaître.`,
      sections: [
        {
          id: 'scale-or-split',
          h2: `Réduire l’échelle ou découper ?`,
          html: `<p>D’abord : l’objet doit-il vraiment être aussi grand ? Réduire l’échelle se fait en un clic dans n’importe quel slicer et garde le modèle d’un seul tenant : le bon choix pour une pièce d’exposition, tant que les parois fines et les petits détails restent imprimables.</p>
<p>Découpez quand la taille compte : un casque à porter, une pièce qui s’emboîte dans un objet réel, un accessoire grandeur nature. La découpe garde détails et vraies dimensions, au prix d’un peu d’assemblage. Sur une imprimante de 180 mm comme l’<a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> ou la <a href="/printers/prusa-mini.html">MINI+</a>, ou sur une imprimante résine comme la <a href="/printers/elegoo-saturn-4-ultra.html">Saturn 4 Ultra</a>, la question se pose sans arrêt. Ouvrez d’abord le fichier dans notre <a href="/tools/stl-viewer.html">visionneuse STL</a> gratuite : elle affiche ses dimensions et les imprimantes qui peuvent l’accueillir. Trop haut de quelques millimètres ? Il passe souvent en diagonale ou couché.</p>`,
        },
        {
          id: 'where-to-cut',
          h2: `Choisir où couper`,
          html: `<p>L’emplacement des joints décide de l’aspect final. Les bons endroits pour couper :</p>
<ul>
<li><strong>Articulations naturelles</strong> : cou, poignets, taille, limite entre une figurine et son socle, changement de couleur. Un joint à cet endroit semble voulu.</li>
<li><strong>Zones planes ou simples</strong> : faciles à mastiquer et à poncer, contrairement à une texture fine, un visage ou un lettrage.</li>
<li><strong>Faces cachées</strong> : l’arrière, le dessous, l’intérieur d’un casque.</li>
<li><strong>Sections plus fines</strong> : un joint plus court à finir, s’il reste de la place pour les connecteurs et la colle.</li>
</ul>
<p>Faites aussi peu de coupes que possible, parallèles aux axes principaux si vous le pouvez : les pièces s’alignent et s’impriment plus facilement. Dans <a href="/app.html">SplitSTL</a>, les coupes intelligentes déplacent les plans vers les sections fines, et le mode Pro coupe aux articulations naturelles, comme le cou, les bras ou le socle, au lieu d’une grille droite. Voir aussi <a href="/guides/cosplay-helmet-split.html">découper un casque de cosplay</a>.</p>`,
        },
        {
          id: 'orient-each-part',
          h2: `Orienter chaque pièce`,
          html: `<ul>
<li>Une face de coupe sur le plateau est en général le meilleur choix : plane, elle adhère bien, sans support, et l’arête du joint sort nette.</li>
<li>Vérifiez les surplombs : parfois une autre face demande moins de supports.</li>
<li>Pensez à la solidité : les couches sont le sens faible, donc une pièce fine qui travaille, comme une lame ou une poignée, s’imprime couches dans le sens de la longueur.</li>
<li>En résine, les pièces sont souvent inclinées et supportées, la face plane compte donc moins. Gardez les supports hors de la face de coupe pour qu’elle reste plane au collage.</li>
</ul>`,
        },
        {
          id: 'connectors-and-tolerances',
          h2: `Connecteurs et tolérances`,
          html: `<ul>
<li><strong>Chevilles</strong> : des trous dans les deux pièces et une goupille séparée. Simple et solide, le choix par défaut pour un assemblage collé ; des tourillons en bois ou tiges métalliques du même diamètre conviennent aussi.</li>
<li><strong>Tenons intégrés</strong> : un picot sur une pièce, un trou dans l’autre. Pas de goupille à perdre, mais cette pièce ne peut pas s’imprimer à plat sur sa face de coupe.</li>
<li><strong>Aimants</strong> : des logements des deux côtés pour un objet démontable. Vérifiez la polarité avant de les coller.</li>
<li><strong>Colle seule</strong> : suffisant pour de petites pièces légères avec de grandes faces de contact planes.</li>
</ul>
<p>Les trous imprimés sortent plus petits et les goupilles plus grosses que prévu : il faut du jeu, et sa valeur dépend de l’imprimante, de la buse et du matériau. Ne devinez pas : imprimez notre <a href="/tools/tolerance-test.html">test de tolérance</a> gratuit une fois par imprimante et matériau. Notre comparatif <a href="/guides/dowels-vs-magnets.html">chevilles ou aimants</a> va plus loin.</p>`,
        },
        {
          id: 'plan-the-prints',
          h2: `Estimer la matière et planifier les impressions`,
          html: `<ul>
<li>Vérifiez le volume et le poids estimé dans la visionneuse STL, puis calculez le coût avec nos <a href="/tools/3d-print-calculators.html">calculateurs d’impression 3D</a>.</li>
<li>Prévoyez assez de filament d’un même lot : la teinte peut varier d’une bobine à l’autre, et un changement de couleur à mi-hauteur se voit.</li>
<li>Un fichier troué ou défectueux se répare avant la découpe : voyez <a href="/guides/repair-non-manifold-stl.html">réparer un STL non manifold</a>.</li>
<li>Imprimez d’abord une pièce avec connecteurs, vérifiez l’ajustement, puis lancez le reste.</li>
</ul>`,
        },
        {
          id: 'glue-and-finish',
          h2: `Coller, poncer et combler les joints`,
          html: `<ol>
<li>Assemblez tout à blanc. Poncez les points hauts et l’éventuel pied d’éléphant des faces de coupe jusqu’à ce que les pièces affleurent.</li>
<li>Collez : cyanoacrylate pour le PLA, époxy bicomposant pour les grands joints ou ceux qui travaillent (elle comble aussi les petits jeux). L’ABS et l’ASA se soudent à l’acétone, et les pièces en résine se collent avec un peu de la même résine durcie aux UV.</li>
<li>Comblez le joint au mastic, laissez durcir, puis poncez à fleur en affinant le grain.</li>
<li>Passez un apprêt garnissant pour révéler ce qui reste, comblez et poncez encore, puis peignez.</li>
</ol>
<p>Plus de détails dans notre guide pour <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a>.</p>`,
        },
      ],
      faq: [
        { q: `Faut-il réduire ou découper un modèle trop grand ?`, a: `Réduisez-le si la taille exacte importe peu et que les détails survivent. Découpez-le si l’objet doit garder ses vraies dimensions ou ses détails fins, comme un casque à porter.` },
        { q: `Quel jeu prévoir pour des chevilles imprimées ?`, a: `Cela dépend de l’imprimante, de la buse et du matériau, donc mesurez-le : imprimez un test de tolérance avec plusieurs jeux et gardez le plus serré qui s’assemble encore à la main.` },
        { q: `Découper un modèle le rend-il plus fragile ?`, a: `Un joint collé avec chevilles suffit pour une pièce d’exposition et la plupart des accessoires. Pour une pièce qui travaille, faites traverser le joint par des tourillons ou des tiges métalliques, collez à l’époxy et orientez les couches dans le sens de l’effort.` },
      ],
    },
    de: {
      title: `Größer drucken als das Druckbett: so geht’s · SplitSTL`,
      desc: `Größer drucken als das Druckbett: skalieren oder teilen, wo schneiden, Teile ausrichten, Stifte und Magnete, Toleranzen, Materialbedarf und Nähte verstecken.`,
      h1: `Ein Objekt drucken, das größer ist als Ihr Drucker`,
      lead: `Ein kleiner Drucker bedeutet nicht nur kleine Drucke: Teilen Sie das Modell in Stücke, die passen, verbinden Sie sie sauber, und die Nähte verschwinden fast.`,
      sections: [
        {
          id: 'scale-or-split',
          h2: `Verkleinern oder teilen?`,
          html: `<p>Zuerst: Muss das Objekt wirklich so groß sein? Verkleinern ist in jedem Slicer ein Klick und hält das Modell an einem Stück. Für ein Ausstellungsstück ist das richtig, solange dünne Wände und feine Details druckbar bleiben.</p>
<p>Teilen Sie, wenn die Größe zählt: ein Helm, der auf einen Kopf passen muss, ein Teil, das mit etwas Realem zusammenpasst, eine Requisite in Originalgröße. Teilen erhält alle Details und die echten Maße, kostet aber etwas Montage. Auf einem 180-mm-Drucker wie dem <a href="/printers/bambu-lab-a1-mini.html">A1 mini</a> oder <a href="/printers/prusa-mini.html">MINI+</a> oder einem Resin-Drucker wie dem <a href="/printers/elegoo-saturn-4-ultra.html">Saturn 4 Ultra</a> kommt das ständig vor. Laden Sie die Datei zuerst in unseren kostenlosen <a href="/tools/stl-viewer.html">STL-Viewer</a>: Er zeigt die echten Maße und auf welche Drucker sie passt. Ein paar Millimeter zu hoch? Oft passt das Modell diagonal oder liegend.</p>`,
        },
        {
          id: 'where-to-cut',
          h2: `Wo schneiden?`,
          html: `<p>Wo die Nähte liegen, entscheidet über den Look des fertigen Stücks. Gute Stellen zum Schneiden:</p>
<ul>
<li><strong>Natürliche Gelenke</strong>: Hals, Handgelenke, Taille, die Linie zwischen Figur und Sockel, ein Farbwechsel. Eine Naht dort wirkt gewollt.</li>
<li><strong>Ebene oder einfache Flächen</strong>: Eine ebene Fläche lässt sich leicht spachteln und schleifen, eine Naht durch feine Struktur, ein Gesicht oder Schrift dagegen kaum verstecken.</li>
<li><strong>Verdeckte Seiten</strong>: Rückseite, Unterseite, die Innenseite eines Helms.</li>
<li><strong>Dünnere Querschnitte</strong>: Eine kleinere Schnittfläche bedeutet eine kürzere Naht, solange Platz für Verbinder und Kleber bleibt.</li>
</ul>
<p>Schneiden Sie so selten, wie der Bauraum es erlaubt, und möglichst parallel zu den Hauptachsen: Die Teile lassen sich leichter ausrichten und drucken. In <a href="/app.html">SplitSTL</a> schieben intelligente Schnitte die Ebenen automatisch zu dünneren Querschnitten, und der Pro-Modus schneidet an natürlichen Gelenken wie Hals, Armen oder Sockel statt in einem geraden Raster. Siehe auch <a href="/guides/cosplay-helmet-split.html">Cosplay-Helm teilen</a>.</p>`,
        },
        {
          id: 'orient-each-part',
          h2: `Jedes Teil richtig ausrichten`,
          html: `<ul>
<li>Die Schnittfläche auf der Platte ist meist am besten: eben, gute Haftung, keine Stützen, und die Kante an der Naht ist die saubere erste Schicht.</li>
<li>Prüfen Sie die Überhänge: Manchmal braucht eine andere Seite weniger Stützen.</li>
<li>Denken Sie an die Festigkeit. Schichtlinien sind die Schwachstelle, ein dünnes, belastetes Teil wie eine Klinge oder ein Griff sollte seine Schichten in Längsrichtung haben.</li>
<li>Resin-Teile werden meist schräg und mit Stützen gedruckt, die ebene Fläche zählt dort weniger. Halten Sie Stützen von der Schnittfläche fern, damit sie zum Kleben eben bleibt.</li>
</ul>`,
        },
        {
          id: 'connectors-and-tolerances',
          h2: `Verbinder und Toleranzen`,
          html: `<ul>
<li><strong>Stifte oder Dübel</strong>: Löcher in beiden Teilen und ein separater Stift. Einfach, stabil und Standard für geklebte Modelle; Holzdübel oder Metallstäbe mit gleichem Durchmesser gehen auch.</li>
<li><strong>Angeformte Zapfen</strong>: ein Zapfen am einen Teil, ein Loch im anderen. Keine losen Stifte, aber dieses Teil kann nicht flach auf seiner Schnittfläche gedruckt werden.</li>
<li><strong>Magnete</strong>: Taschen auf beiden Seiten für ein zerlegbares Modell. Prüfen Sie die Polung, bevor Sie sie einkleben.</li>
<li><strong>Nur Kleber</strong>: reicht für kleine, leichte Teile mit großen ebenen Kontaktflächen.</li>
</ul>
<p>Gedruckte Löcher fallen kleiner und Stifte dicker aus als konstruiert. Verbinder brauchen also Spiel, und der richtige Wert hängt von Drucker, Düse und Material ab. Nicht raten: Drucken Sie unseren kostenlosen <a href="/tools/tolerance-test.html">Toleranztest</a> einmal pro Drucker und Material und nehmen Sie das engste Spiel, das sich noch von Hand zusammenstecken lässt. Unser Vergleich <a href="/guides/dowels-vs-magnets.html">Dübel oder Magnete</a> geht tiefer.</p>`,
        },
        {
          id: 'plan-the-prints',
          h2: `Materialbedarf schätzen und Drucke planen`,
          html: `<ul>
<li>Prüfen Sie Volumen und geschätztes Gewicht im STL-Viewer und berechnen Sie die Kosten mit unseren <a href="/tools/3d-print-calculators.html">3D-Druck-Rechnern</a>.</li>
<li>Halten Sie genug Filament aus einer Charge bereit: Farbtöne können von Spule zu Spule abweichen, und ein Farbwechsel auf halber Höhe fällt auf.</li>
<li>Hat die Datei Löcher oder Fehler, reparieren Sie sie vor dem Teilen; siehe <a href="/guides/repair-non-manifold-stl.html">nicht-manifold STL reparieren</a>.</li>
<li>Drucken Sie zuerst ein Teil mit Verbindern, prüfen Sie die Passung und starten Sie dann den Rest.</li>
</ul>`,
        },
        {
          id: 'glue-and-finish',
          h2: `Kleben, schleifen, Nähte füllen`,
          html: `<ol>
<li>Alles trocken zusammenstecken. Schleifen Sie erhabene Stellen und einen eventuellen Elefantenfuß an den Schnittflächen ab, bis die Teile bündig sitzen.</li>
<li>Kleben: Sekundenkleber für schnelle Verbindungen bei PLA, Zwei-Komponenten-Epoxid für große oder belastete Fugen, da es auch kleine Spalten füllt. ABS und ASA lassen sich mit Aceton verschweißen, Resin-Teile mit etwas desselben Harzes, das unter UV-Licht aushärtet.</li>
<li>Füllen Sie die Nahtlinie mit Spachtelmasse, lassen Sie sie aushärten und schleifen Sie bündig, mit immer feinerer Körnung.</li>
<li>Sprühen Sie Füllgrundierung auf, um Reste sichtbar zu machen, spachteln und schleifen Sie erneut, dann lackieren.</li>
</ol>
<p>Mehr dazu in unserer Anleitung zum <a href="/guides/glue-and-finish-seams.html">Kleben und Verspachteln von Nähten</a>.</p>`,
        },
      ],
      faq: [
        { q: `Soll ich ein zu großes Modell verkleinern oder teilen?`, a: `Verkleinern, wenn die exakte Größe egal ist und die Details erhalten bleiben. Teilen, wenn das Objekt seine echten Maße oder feine Details behalten muss, etwa ein tragbarer Helm oder ein Teil, das an etwas anderes passen soll.` },
        { q: `Wie viel Spiel brauchen gedruckte Stifte?`, a: `Das hängt von Drucker, Düse und Material ab, also messen Sie es: Drucken Sie einen Toleranztest mit mehreren Spielmaßen und nehmen Sie das engste, das sich noch von Hand zusammenstecken lässt.` },
        { q: `Wird ein geteiltes Modell schwächer?`, a: `Eine geklebte Verbindung mit Stiften ist für Ausstellungsstücke und die meisten Requisiten stabil genug. Bei belasteten Teilen führen Sie Dübel oder Metallstäbe durch die Fuge, kleben mit Epoxid und richten die Schichten in Lastrichtung aus.` },
      ],
    },
  },
];
