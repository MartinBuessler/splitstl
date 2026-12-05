// SEO guides, batch B: joining parts, cosplay helmets, mesh repair, seams, tool comparison.
// Format: see scripts/content/README.md. Internal links are language-neutral.

export const GUIDES = [
  // ───────────────────────────────────────────────────────────── dowels-vs-magnets
  {
    slug: 'dowels-vs-magnets',
    updated: '2026-10-08',
    cta: 'split',
    related: ['print-bigger-than-build-plate', 'glue-and-finish-seams', 'cosplay-helmet-split'],
    printers: [],
    fr: {
      title: `Assembler des pièces 3D : chevilles ou aimants ? · SplitSTL`,
      desc: `Assembler des impressions 3D découpées : chevilles, tourillons, tenons, aimants, queues d’aronde ou colle. Jeux en FDM, logements d’aimants et polarité.`,
      h1: `Chevilles, tenons ou aimants : comment assembler des pièces imprimées en 3D`,
      lead: `Chaque joint d’un modèle découpé demande un repère qui aligne les pièces et quelque chose qui les tient. Voici les méthodes courantes, avec des jeux et des logements d’aimants qui fonctionnent en FDM.`,
      sections: [
        {
          id: 'methodes',
          h2: `Six façons d’assembler des pièces imprimées`,
          html: `<table><thead><tr><th>Méthode</th><th>Alignement</th><th>Solidité</th><th>Démontable</th><th>Idéal pour</th></tr></thead><tbody>
<tr><td>Chevilles imprimées à part</td><td>Très bon</td><td>Bonne une fois collées</td><td>Oui, à sec</td><td>Assemblages collés</td></tr>
<tr><td>Tourillons bois ou tiges métal</td><td>Très bon</td><td>Très bonne</td><td>Rarement</td><td>Grandes statues, accessoires lourds</td></tr>
<tr><td>Tenons intégrés</td><td>Bon</td><td>Moyenne (casse entre deux couches)</td><td>Oui</td><td>Petites pièces, rien à perdre</td></tr>
<tr><td>Aimants</td><td>Faible seuls</td><td>Faible en cisaillement</td><td>Oui</td><td>Pièces à démonter</td></tr>
<tr><td>Queues d’aronde, clés</td><td>Bon dans un sens</td><td>Bonne</td><td>En glissant</td><td>Panneaux, enseignes, dalles de décor</td></tr>
<tr><td>Colle seule (bout à bout)</td><td>Mauvais</td><td>Selon la surface collée</td><td>Non</td><td>Parois trop fines</td></tr>
</tbody></table>
<p>Imprimée couchée, une cheville séparée est plus solide qu’un tenon debout, qui ne tient que par quelques couches.</p>`,
        },
        {
          id: 'choisir',
          h2: `Quelle méthode pour quel projet`,
          html: `<ul>
<li><strong>Pièce d’exposition définitive :</strong> chevilles imprimées ou tourillons bois, plus colle. Les chevilles alignent, la colle tient.</li>
<li><strong>Modèle grand ou lourd :</strong> tourillons bois ou tige filetée traversant plusieurs pièces, noyés dans l’époxy.</li>
<li><strong>Pièce à démonter :</strong> aimants, de préférence avec une cheville ou un tenon contre le glissement : visière de casque, modèle transporté en voiture.</li>
<li><strong>Coques fines (moins de 6 mm environ) :</strong> pas de place pour un trou. Collez bout à bout et renforcez par l’intérieur avec une bande imprimée ou de la toile de verre (voir <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a>).</li>
</ul>`,
        },
        {
          id: 'jeu',
          h2: `Le jeu : imprimez toujours un test`,
          html: `<p>En FDM, un jeu de <strong>0,1 à 0,3 mm par côté</strong> est courant : environ 0,15 mm en PLA, 0,2 mm en PETG, ABS et ASA, moins en résine. Il dépend aussi du débit et du sens du trou : vertical, il reste rond ; horizontal, il s’affaisse en haut.</p>
<ol>
<li>Imprimez un test avec votre matière et vos réglages, par exemple avec le <a href="/tools/tolerance-test.html">générateur de test de tolérance</a> gratuit.</li>
<li>Pour un joint collé, choisissez le jeu où la cheville entre avec une légère pression : la colle a besoin de place. Pour un joint à sec, prenez le plus serré.</li>
<li>Faites chaque cheville environ 0,5 mm plus courte que les deux trous réunis : elle ne tiendra pas le joint ouvert.</li>
<li>Ébavurez la patte d’éléphant des faces de coupe posées sur le plateau.</li>
</ol>
<p>Dans l’<a href="/app.html">éditeur SplitSTL</a>, le jeu se règle une fois pour tous les trous, et l’export contient une éprouvette : le bloc 2 utilise votre jeu, le bloc 1 est 0,05 mm plus serré, le bloc 3 0,05 mm plus large.</p>`,
        },
        {
          id: 'tailles-aimants',
          h2: `Tailles d’aimants et dimensions des logements`,
          html: `<p>Les aimants néodyme en disque se vendent en diamètre × épaisseur (mm). Prévoyez un logement 0,1 à 0,2 mm plus large et environ 0,2 mm plus profond que l’aimant : il reste juste sous la surface sans tenir le joint ouvert.</p>
<table><thead><tr><th>Aimant (Ø × ép.)</th><th>Ø du logement</th><th>Profondeur</th><th>Paroi mini autour</th><th>Usage typique</th></tr></thead><tbody>
<tr><td>5 × 2 mm</td><td>5,1–5,2 mm</td><td>2,2 mm</td><td>1,5 mm</td><td>Figurines, petits couvercles</td></tr>
<tr><td>6 × 2 mm</td><td>6,1–6,2 mm</td><td>2,2 mm</td><td>1,8 mm</td><td>Socles, petites pièces</td></tr>
<tr><td>6 × 3 mm</td><td>6,1–6,2 mm</td><td>3,2 mm</td><td>1,8 mm</td><td>Petites pièces, un peu plus de force</td></tr>
<tr><td>8 × 3 mm</td><td>8,1–8,2 mm</td><td>3,2 mm</td><td>2,4 mm</td><td>Casques, pièces d’armure</td></tr>
<tr><td>10 × 3 mm</td><td>10,1–10,2 mm</td><td>3,2 mm</td><td>3 mm</td><td>Accessoires moyens, panneaux</td></tr>
<tr><td>12 × 3 mm</td><td>12,1–12,2 mm</td><td>3,2 mm</td><td>3,6 mm</td><td>Grandes sections démontables</td></tr>
</tbody></table>
<p>Gardez au moins 1 mm de plastique sous le logement pour qu’il ne marque pas la surface. Deux petits aimants écartés résistent mieux à la torsion qu’un gros, et la force chute vite avec la distance : même une peinture épaisse entre deux aimants affaiblit le joint.</p>`,
        },
        {
          id: 'polarite',
          h2: `Coller les aimants dans le bon sens`,
          html: `<p>Collé à l’envers, un aimant repousse son partenaire, et on le découvre une fois la colle prise. Marquez-les d’abord :</p>
<ol>
<li>Empilez tous les aimants en une seule colonne : ils s’orientent tout seuls.</li>
<li>Marquez la face du dessus de chacun au feutre indélébile avant de le retirer de la pile. Toutes les faces marquées ont le même pôle.</li>
<li>Collez les aimants face marquée vers l’extérieur dans une pièce, face marquée vers l’intérieur dans la pièce voisine.</li>
<li>Vérifiez chaque paire avec un aimant libre avant que la colle prenne.</li>
</ol>
<p>La <strong>cyanoacrylate</strong> prend en quelques secondes, mais son accroche sur le nickelage est cassante : un aimant peut sauter après une chute. L’<strong>époxy bi-composant</strong> comble les jeux, encaisse mieux les chocs et laisse le temps de retourner un aimant mal placé ; préférez-la pour ce qui se porte ou se manipule. N’enfoncez jamais un aimant au fer à souder : le néodyme courant faiblit au-delà d’environ 80 °C.</p>`,
        },
      ],
      faq: [
        { q: `Quel jeu prévoir pour des chevilles imprimées ?`, a: `Partez d’environ 0,15 mm par côté en PLA et 0,2 mm en PETG, ABS ou ASA, puis imprimez un test de tolérance. Un joint collé demande un peu plus de jeu.` },
        { q: `Des aimants suffisent-ils à tenir les pièces ?`, a: `Ils plaquent bien les pièces mais résistent mal au glissement. Pour une pièce d’exposition, cela suffit souvent ; pour une pièce manipulée, ajoutez une cheville, un tenon ou d’autres aimants écartés.` },
        { q: `Cyanoacrylate ou époxy pour les aimants ?`, a: `La cyanoacrylate pour un logement serré sur une pièce statique ; l’époxy pour un objet porté ou manipulé, car elle comble les jeux et résiste mieux aux chocs.` },
        { q: `SplitSTL ajoute-t-il les connecteurs automatiquement ?`, a: `Oui. Choisissez des chevilles séparées avec leurs trous, des tenons intégrés ou des logements d’aimants, réglez diamètre et jeu : chaque coupe les reçoit, avec le numéro de pièce gravé sur les faces de coupe.` },
      ],
    },
    en: {
      title: `Dowels, Pins or Magnets for Split 3D Prints · SplitSTL`,
      desc: `Join split 3D prints with printed pins, wooden dowels, pegs, magnets, dovetails or glue: pros and cons, FDM clearances, magnet pocket sizes and polarity.`,
      h1: `Dowels, pegs or magnets: how to join 3D printed parts`,
      lead: `Every seam in a split model needs something that lines the parts up and something that holds them. Here is how the usual methods compare, with clearances and magnet pocket sizes that work on FDM printers.`,
      sections: [
        {
          id: 'methods',
          h2: `Six ways to join printed parts`,
          html: `<table><thead><tr><th>Method</th><th>Alignment</th><th>Strength</th><th>Removable</th><th>Best for</th></tr></thead><tbody>
<tr><td>Separate printed pins</td><td>Very good</td><td>Good once glued</td><td>Yes, if dry-fitted</td><td>Most glued assemblies</td></tr>
<tr><td>Wooden dowels or metal rod</td><td>Very good</td><td>Very good</td><td>Rarely</td><td>Large statues, heavy props</td></tr>
<tr><td>Integrated pegs</td><td>Good</td><td>Medium: pegs snap between layers</td><td>Yes</td><td>Small and medium parts, nothing to lose</td></tr>
<tr><td>Magnets</td><td>Weak on their own</td><td>Low in shear</td><td>Yes</td><td>Parts that come apart for transport or access</td></tr>
<tr><td>Dovetails and keys</td><td>Good in one direction</td><td>Good</td><td>By sliding</td><td>Flat panels, signs, terrain tiles</td></tr>
<tr><td>Glue only (butt joint)</td><td>Poor</td><td>Depends on the glued area</td><td>No</td><td>Walls too thin for a connector</td></tr>
</tbody></table>
<p>Printed lying down, a separate pin is stronger than an upright peg, which is held only by a few layers.</p>`,
        },
        {
          id: 'which',
          h2: `Which method for which project`,
          html: `<ul>
<li><strong>Permanent display piece:</strong> printed pins or wooden dowels, plus glue. The pins align, the glue holds.</li>
<li><strong>Large or heavy model:</strong> wooden dowels or a threaded rod through several parts, set in epoxy.</li>
<li><strong>Must come apart:</strong> magnets, ideally with a pin or peg so the parts cannot slide, for example a helmet faceplate or a model that travels by car.</li>
<li><strong>Thin shells (under about 6 mm):</strong> there is no room for a hole. Glue the butt joint and reinforce it from the inside with a printed strip or fibreglass cloth (see <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a>).</li>
</ul>`,
        },
        {
          id: 'clearance',
          h2: `Clearance: always print a test first`,
          html: `<p>On FDM printers a clearance of <strong>0.1 to 0.3 mm per side</strong> is typical: about 0.15 mm in PLA, 0.2 mm in PETG, ABS and ASA, less in resin. It also depends on flow calibration and hole direction: vertical holes stay round, horizontal ones sag at the top.</p>
<ol>
<li>Print a tolerance test in your material and settings, for example with the free <a href="/tools/tolerance-test.html">tolerance test generator</a>.</li>
<li>For glued joints, pick the gap where the pin slides in with light pressure, since glue needs room. For dry joints, pick the snug one.</li>
<li>Make each pin about 0.5 mm shorter than the two holes combined, so it never holds the seam open.</li>
<li>Trim the elephant foot on cut faces that sat on the bed.</li>
</ol>
<p>In the <a href="/app.html">SplitSTL editor</a> you set the clearance once for every hole, and the export includes a fit-test coupon: block 2 uses your clearance, block 1 is 0.05 mm tighter, block 3 is 0.05 mm looser.</p>`,
        },
        {
          id: 'magnet-sizes',
          h2: `Magnet sizes and pocket dimensions`,
          html: `<p>Neodymium disc magnets are sold as diameter × thickness in millimetres. Make the pocket 0.1 to 0.2 mm wider than the magnet and about 0.2 mm deeper, so it sits just below the surface without holding the seam open.</p>
<table><thead><tr><th>Magnet (Ø × thickness)</th><th>Pocket Ø</th><th>Pocket depth</th><th>Min. wall around</th><th>Typical use</th></tr></thead><tbody>
<tr><td>5 × 2 mm</td><td>5.1–5.2 mm</td><td>2.2 mm</td><td>1.5 mm</td><td>Miniatures, small lids</td></tr>
<tr><td>6 × 2 mm</td><td>6.1–6.2 mm</td><td>2.2 mm</td><td>1.8 mm</td><td>Figure bases, small parts</td></tr>
<tr><td>6 × 3 mm</td><td>6.1–6.2 mm</td><td>3.2 mm</td><td>1.8 mm</td><td>Small parts, a bit more pull</td></tr>
<tr><td>8 × 3 mm</td><td>8.1–8.2 mm</td><td>3.2 mm</td><td>2.4 mm</td><td>Helmet and armour parts</td></tr>
<tr><td>10 × 3 mm</td><td>10.1–10.2 mm</td><td>3.2 mm</td><td>3 mm</td><td>Medium props, panels</td></tr>
<tr><td>12 × 3 mm</td><td>12.1–12.2 mm</td><td>3.2 mm</td><td>3.6 mm</td><td>Large removable sections</td></tr>
</tbody></table>
<p>Leave at least 1 mm of plastic under the pocket so it does not show through. Two small magnets spaced apart resist twisting better than one big one, and pull drops fast with distance: even thick paint between magnets weakens the joint.</p>`,
        },
        {
          id: 'polarity',
          h2: `Gluing magnets with the right polarity`,
          html: `<p>A magnet glued the wrong way round repels its partner, and you usually notice once the glue has set. Mark them first:</p>
<ol>
<li>Stack all the magnets into one column; they line up by themselves.</li>
<li>Mark the top face of each one with a permanent marker before taking it off the stack. Every marked face is now the same pole.</li>
<li>Glue the magnets marked side out in one part and marked side in on the mating part.</li>
<li>Check each pair with a loose magnet before the glue sets.</li>
</ol>
<p><strong>CA (super glue)</strong> sets in seconds and suits snug pockets, but its bond to the nickel plating is brittle: a magnet can pop out after a drop. <strong>Two-part epoxy</strong> fills gaps, takes shocks better and leaves time to turn a flipped magnet round, so use it for worn or handled items. Never push magnets in with a soldering iron: common neodymium grades weaken above about 80 °C.</p>`,
        },
      ],
      faq: [
        { q: `What clearance should I use for printed pins?`, a: `Start with about 0.15 mm per side in PLA and 0.2 mm in PETG, ABS or ASA, then print a tolerance test. Glued joints need a slightly looser fit than dry joints.` },
        { q: `Can magnets hold parts together on their own?`, a: `They pull parts together but resist sliding poorly. That is often enough for display pieces; for handled parts, add a pin, a peg or more magnets spaced apart.` },
        { q: `Super glue or epoxy for magnets?`, a: `CA for tight pockets on static pieces; epoxy for worn or handled items, because it fills gaps and survives shocks better.` },
        { q: `Does SplitSTL add connectors automatically?`, a: `Yes. Choose separate pins with matching holes, integrated pegs or magnet pockets, set diameter and clearance, and every cut gets them, with each part number engraved on its cut faces.` },
      ],
    },
    de: {
      title: `Magnete oder Passstifte für geteilte 3D-Drucke · SplitSTL`,
      desc: `Geteilte 3D-Drucke verbinden: Passstifte, Holzdübel, Zapfen, Magnete, Schwalbenschwanz oder nur Kleber. Toleranzen, Maße für Magnettaschen und Polarität.`,
      h1: `Passstifte, Zapfen oder Magnete: 3D-gedruckte Teile richtig verbinden`,
      lead: `Jede Naht eines geteilten Modells braucht zweierlei: etwas, das die Teile ausrichtet, und etwas, das sie zusammenhält. Hier der Vergleich der üblichen Verbindungen, mit Toleranzen und Magnettaschen-Maßen, die auf FDM-Druckern funktionieren.`,
      sections: [
        {
          id: 'methoden',
          h2: `Sechs Arten, gedruckte Teile zu verbinden`,
          html: `<table><thead><tr><th>Methode</th><th>Ausrichtung</th><th>Festigkeit</th><th>Lösbar</th><th>Ideal für</th></tr></thead><tbody>
<tr><td>Separat gedruckte Passstifte</td><td>Sehr gut</td><td>Gut, wenn verklebt</td><td>Ja, wenn trocken gesteckt</td><td>Die meisten verklebten Baugruppen</td></tr>
<tr><td>Holzdübel oder Metallstab</td><td>Sehr gut</td><td>Sehr gut</td><td>Selten</td><td>Große Statuen, schwere Props</td></tr>
<tr><td>Angedruckte Zapfen</td><td>Gut</td><td>Mittel: Zapfen brechen zwischen Schichten</td><td>Ja</td><td>Kleine und mittlere Teile, nichts geht verloren</td></tr>
<tr><td>Magnete</td><td>Allein schwach</td><td>Gering bei Scherung</td><td>Ja</td><td>Teile, die zerlegbar bleiben sollen</td></tr>
<tr><td>Schwalbenschwanz, Nut und Feder</td><td>Gut in einer Richtung</td><td>Gut</td><td>Durch Schieben</td><td>Platten, Schilder, Gelände-Kacheln</td></tr>
<tr><td>Nur Kleber (stumpf)</td><td>Schlecht</td><td>Je nach Klebefläche</td><td>Nein</td><td>Wände, zu dünn für einen Verbinder</td></tr>
</tbody></table>
<p>Liegend gedruckte Passstifte sind stabiler als ein stehender Zapfen, der nur über wenige Schichten hält.</p>`,
        },
        {
          id: 'auswahl',
          h2: `Welche Verbindung für welches Projekt`,
          html: `<ul>
<li><strong>Dauerhaftes Ausstellungsstück:</strong> gedruckte Passstifte oder Holzdübel plus Kleber. Die Stifte richten aus, der Kleber hält.</li>
<li><strong>Großes oder schweres Modell:</strong> Holzdübel oder eine Gewindestange durch mehrere Teile, in Epoxid eingeklebt.</li>
<li><strong>Muss zerlegbar bleiben:</strong> Magnete, am besten mit einem Stift oder Zapfen gegen Verrutschen, etwa für die Gesichtsplatte eines Helms oder ein Modell, das im Auto transportiert wird.</li>
<li><strong>Dünne Schalen (unter etwa 6 mm):</strong> Für eine Bohrung ist kein Platz. Stumpf verkleben und innen mit einem gedruckten Streifen oder Glasfasergewebe verstärken (siehe <a href="/guides/glue-and-finish-seams.html">Teile kleben und Nahtstellen verspachteln</a>).</li>
</ul>`,
        },
        {
          id: 'toleranz',
          h2: `Toleranz: immer zuerst einen Test drucken`,
          html: `<p>Beim FDM-Druck sind <strong>0,1 bis 0,3 mm Spiel pro Seite</strong> üblich: etwa 0,15 mm bei PLA, 0,2 mm bei PETG, ABS und ASA, weniger bei Resin. Es hängt auch von der Flusskalibrierung und der Lochrichtung ab: Senkrechte Löcher bleiben rund, waagerechte hängen oben durch.</p>
<ol>
<li>Drucken Sie einen Toleranztest mit Ihrem Material und Ihren Einstellungen, zum Beispiel mit dem kostenlosen <a href="/tools/tolerance-test.html">Toleranztest-Generator</a>.</li>
<li>Für verklebte Verbindungen wählen Sie das Spiel, bei dem der Stift mit leichtem Druck hineingeht, denn Kleber braucht Platz. Für trockene Verbindungen nehmen Sie die strammere Passung.</li>
<li>Machen Sie jeden Stift etwa 0,5 mm kürzer als beide Löcher zusammen, damit er die Naht nie offen hält.</li>
<li>Entfernen Sie den Elefantenfuß an Schnittflächen, die auf dem Druckbett lagen.</li>
</ol>
<p>Im <a href="/app.html">SplitSTL-Editor</a> stellen Sie das Spiel einmal für alle Löcher ein, und der Export enthält ein Passungsmuster: Block 2 nutzt Ihr Spiel, Block 1 ist 0,05 mm enger, Block 3 0,05 mm weiter.</p>`,
        },
        {
          id: 'magnetgroessen',
          h2: `Magnetgrößen und Maße der Magnettaschen`,
          html: `<p>Neodym-Scheibenmagnete werden als Durchmesser × Dicke in Millimetern verkauft. Die Tasche sollte 0,1 bis 0,2 mm weiter und etwa 0,2 mm tiefer sein als der Magnet, damit er knapp unter der Oberfläche sitzt und die Naht nicht offen hält.</p>
<table><thead><tr><th>Magnet (Ø × Dicke)</th><th>Taschen-Ø</th><th>Taschentiefe</th><th>Mindestwand rundum</th><th>Typische Verwendung</th></tr></thead><tbody>
<tr><td>5 × 2 mm</td><td>5,1–5,2 mm</td><td>2,2 mm</td><td>1,5 mm</td><td>Miniaturen, kleine Deckel</td></tr>
<tr><td>6 × 2 mm</td><td>6,1–6,2 mm</td><td>2,2 mm</td><td>1,8 mm</td><td>Figurensockel, kleine Teile</td></tr>
<tr><td>6 × 3 mm</td><td>6,1–6,2 mm</td><td>3,2 mm</td><td>1,8 mm</td><td>Kleine Teile, etwas mehr Haltekraft</td></tr>
<tr><td>8 × 3 mm</td><td>8,1–8,2 mm</td><td>3,2 mm</td><td>2,4 mm</td><td>Helm- und Rüstungsteile</td></tr>
<tr><td>10 × 3 mm</td><td>10,1–10,2 mm</td><td>3,2 mm</td><td>3 mm</td><td>Mittelgroße Props, Paneele</td></tr>
<tr><td>12 × 3 mm</td><td>12,1–12,2 mm</td><td>3,2 mm</td><td>3,6 mm</td><td>Große abnehmbare Segmente</td></tr>
</tbody></table>
<p>Lassen Sie mindestens 1 mm Kunststoff unter der Tasche, damit sie sich nicht abzeichnet. Zwei kleine, auseinanderliegende Magnete halten gegen Verdrehen besser als ein großer, und die Haftkraft sinkt schnell mit dem Abstand: Schon dicker Lack zwischen den Magneten schwächt die Verbindung.</p>`,
        },
        {
          id: 'polaritaet',
          h2: `Magnete mit der richtigen Polarität einkleben`,
          html: `<p>Ein falsch herum eingeklebter Magnet stößt sein Gegenstück ab, und meist merkt man es erst, wenn der Kleber fest ist. Markieren Sie die Magnete deshalb vorher:</p>
<ol>
<li>Stapeln Sie alle Magnete zu einer einzigen Säule. Sie richten sich von selbst aus.</li>
<li>Markieren Sie die Oberseite jedes Magneten mit einem Permanentmarker, bevor Sie ihn abnehmen. Alle markierten Seiten haben jetzt denselben Pol.</li>
<li>Kleben Sie die Magnete im einen Teil mit der Markierung nach außen ein, im Gegenstück mit der Markierung nach innen.</li>
<li>Prüfen Sie jedes Paar mit einem losen Magneten, bevor der Kleber anzieht.</li>
</ol>
<p><strong>Sekundenkleber</strong> zieht in Sekunden an und reicht in stramm sitzenden Taschen, haftet auf der Vernickelung aber spröde: Nach einem Sturz kann ein Magnet herausspringen. <strong>2K-Epoxid</strong> füllt Spalten, verträgt Stöße besser und lässt Zeit, einen verdrehten Magneten umzudrehen; nehmen Sie es für getragene oder oft bewegte Teile. Drücken Sie Magnete nie mit dem Lötkolben ein: Gängige Neodym-Sorten verlieren oberhalb von etwa 80 °C an Kraft.</p>`,
        },
      ],
      faq: [
        { q: `Wie viel Spiel brauchen gedruckte Passstifte?`, a: `Beginnen Sie mit etwa 0,15 mm pro Seite bei PLA und 0,2 mm bei PETG, ABS oder ASA und drucken Sie dann einen Toleranztest. Verklebte Verbindungen brauchen etwas mehr Spiel als trockene.` },
        { q: `Halten Magnete die Teile allein zusammen?`, a: `Sie ziehen die Teile gut zusammen, halten aber schlecht gegen Verschieben. Für Ausstellungsstücke reicht das oft; für Teile, die man anfasst, ergänzen Sie einen Stift, einen Zapfen oder mehrere verteilte Magnete.` },
        { q: `Sekundenkleber oder Epoxid für Magnete?`, a: `Sekundenkleber genügt in engen Taschen bei Teilen, die nur stehen. Epoxid ist für getragene oder oft bewegte Teile die sicherere Wahl, weil es Spalten füllt und Stöße besser verträgt.` },
        { q: `Fügt SplitSTL die Verbinder automatisch hinzu?`, a: `Ja. Sie wählen separate Passstifte mit passenden Löchern, angedruckte Zapfen oder Magnettaschen, stellen Durchmesser und Spiel ein, und jeder Schnitt erhält sie. Die Teilenummer wird auf die Schnittflächen graviert.` },
      ],
    },
  },
  // ───────────────────────────────────────────────────────────── cosplay-helmet-split
  {
    slug: 'cosplay-helmet-split',
    updated: '2026-10-08',
    cta: 'split',
    related: ['dowels-vs-magnets', 'glue-and-finish-seams', 'print-bigger-than-build-plate'],
    printers: ['bambu-lab-a1-mini', 'bambu-lab-p1s', 'creality-k1-max', 'prusa-mk4s'],
    fr: {
      title: `Découper un casque cosplay pour l’imprimer en 3D · SplitSTL`,
      desc: `Imprimer un casque cosplay sur une petite imprimante : mesurer sa tête, mettre à l’échelle, couper sur les lignes du design, orienter, coller, enduire, peindre.`,
      h1: `Découper un casque cosplay pour une petite imprimante 3D`,
      lead: `Un casque complet dépasse presque toujours le volume d’une imprimante de loisir. Bien le découper, c’est surtout une question d’échelle et d’emplacement des coupes : réussissez-les et les joints disparaissent sous l’enduit et la peinture.`,
      sections: [
        {
          id: 'mesurer',
          h2: `1. Mesurer sa tête et mettre le modèle à l’échelle`,
          html: `<ol>
<li>Mesurez le tour de tête juste au-dessus des sourcils et des oreilles, la largeur d’une oreille à l’autre et la longueur du front à l’arrière du crâne.</li>
<li>Ajoutez la place de la mousse de confort, en général 5 à 10 mm par côté : la largeur intérieure doit dépasser celle de votre tête de 10 à 20 mm.</li>
<li>Ouvrez le modèle dans la <a href="/tools/stl-viewer.html">visionneuse STL</a> gratuite pour lire ses dimensions, et lisez les notes du créateur : beaucoup de fichiers indiquent la taille de tête prévue.</li>
<li>Mettez à l’échelle de façon uniforme : étirer un seul axe déforme le design.</li>
<li>Coupez d’abord dans votre slicer une bande de 10 mm au niveau le plus large ou à l’ouverture du cou, et imprimez-la : vous vérifiez vite que la tête passe.</li>
</ol>`,
        },
        {
          id: 'ou-couper',
          h2: `2. Où couper : suivre les lignes du design`,
          html: `<p>Chaque coupe devient un joint à enduire et à poncer : placez-les là où le design a déjà une arête.</p>
<ul>
<li><strong>Bons endroits :</strong> lignes de panneaux, nervures, rainures, bords de garniture et limites de couleur.</li>
<li><strong>À éviter :</strong> le visage, le cadre de la visière et le milieu des grandes courbes lisses comme le dôme, où un joint est le plus dur à effacer.</li>
<li><strong>Détails fins</strong> (ailerons, oreilles, antennes) : séparez-les, imprimez-les à plat et recollez-les.</li>
</ul>
<p>Plus le plateau est grand, moins il y a de joints. Ordre de grandeur pour un casque complet adulte :</p>
<table><thead><tr><th>Imprimante</th><th>Volume</th><th>Pièces typiques</th></tr></thead><tbody>
<tr><td><a href="/printers/bambu-lab-a1-mini.html">Bambu Lab A1 mini</a></td><td>180 × 180 × 180 mm</td><td>6 à 10</td></tr>
<tr><td><a href="/printers/prusa-mk4s.html">Prusa MK4S</a></td><td>250 × 210 × 220 mm</td><td>3 à 5</td></tr>
<tr><td><a href="/printers/bambu-lab-p1s.html">Bambu Lab P1S</a></td><td>256 × 256 × 256 mm</td><td>2 à 4</td></tr>
<tr><td><a href="/printers/creality-k1-max.html">Creality K1 Max</a></td><td>300 × 300 × 300 mm</td><td>1 à 2</td></tr>
</tbody></table>
<p>Dans l’<a href="/app.html">éditeur SplitSTL</a>, choisissez votre imprimante pour obtenir la grille la plus réduite, puis glissez chaque plan de coupe sur une ligne de panneau. Les coupes intelligentes se déplacent vers les sections les plus fines, où les joints sont plus courts.</p>`,
        },
        {
          id: 'orientation',
          h2: `3. Orientation, supports et réglages`,
          html: `<ul>
<li><strong>Supports à l’intérieur :</strong> orientez chaque pièce pour que les supports touchent l’intérieur de la coque ; les supports arborescents laissent moins de traces.</li>
<li><strong>Effet d’escalier :</strong> les couches se voient surtout sur les pentes faibles, comme le sommet du dôme. Inclinez la pièce pour redresser ces zones.</li>
<li><strong>Parois plutôt que remplissage :</strong> 3 à 4 parois donnent de la solidité et de la matière à poncer ; 10 à 15 % de remplissage suffit.</li>
<li><strong>Matière :</strong> le PLA s’imprime et se ponce facilement mais ramollit vers 55–60 °C : un casque oublié dans une voiture au soleil peut se déformer. Le PETG et l’ASA tiennent mieux la chaleur mais se poncent moins bien.</li>
</ul>
<p>SplitSTL couche chaque pièce sur sa plus grande face de coupe, le choix le plus sûr pour l’adhérence ; pour une surface d’exposition, vous pouvez la réorienter dans le slicer.</p>`,
        },
        {
          id: 'assemblage',
          h2: `4. Connecteurs et collage`,
          html: `<p>Une coque de casque ne fait souvent que 2 à 4 mm d’épaisseur, trop peu pour des chevilles.</p>
<ul>
<li><strong>Zones épaisses (bord, cou, menton) :</strong> chevilles ou tenons pour l’alignement.</li>
<li><strong>Joints sur coque fine :</strong> collez bord à bord, puis renforcez par l’intérieur avec de la toile de verre et de l’époxy, ou des bandes imprimées.</li>
<li><strong>Visière amovible ou accès à l’électronique :</strong> aimants dans des bossages épais (tailles des logements dans <a href="/guides/dowels-vs-magnets.html">chevilles ou aimants</a>).</li>
</ul>
<p>Pointez les pièces à la cyanoacrylate, vérifiez l’alignement, puis renforcez à l’époxy. Assemblez d’abord l’avant et l’arrière séparément, pour que les petits écarts ne s’additionnent pas autour de la tête.</p>`,
        },
        {
          id: 'finition',
          h2: `5. Enduire, poncer, apprêter, peindre`,
          html: `<ol>
<li>Comblez joints et creux au mastic polyester bi-composant ou à l’enduit de rebouchage, en légère surépaisseur.</li>
<li>Poncez au grain 120, puis 220 et 400, avec une cale sur les grandes courbes.</li>
<li>Passez un apprêt garnissant, poncez au 400–600 et recommencez jusqu’à ce que couches et joints disparaissent.</li>
<li>Peignez en couches fines ; les métallisés rendent mieux sur une base noir brillant. Finissez au vernis.</li>
<li>Ajoutez mousse, sangles et visière (feuille de PETG teintée ou grille derrière les fentes des yeux), puis vérifiez champ de vision et aération.</li>
</ol>
<p>Colles et mastics en détail : <a href="/guides/glue-and-finish-seams.html">coller et masquer les joints</a>.</p>`,
        },
      ],
      faq: [
        { q: `Résine ou FDM pour un casque ?`, a: `Le FDM pour la coque : plus grand volume, pièces plus résistantes, matière moins chère. La résine donne plus de détail mais ses plateaux sont petits et la résine standard est cassante ; beaucoup impriment la coque en FDM et les petits détails en résine.` },
        { q: `En combien de pièces sera mon casque ?`, a: `Cela dépend du casque et de l’imprimante : environ 6 à 10 sur une imprimante de 180 mm, 2 à 5 sur une 250 mm, 1 à 2 sur une 300 mm. Chargez le fichier dans SplitSTL avec votre imprimante pour voir la grille exacte.` },
        { q: `Combien de parois et de remplissage ?`, a: `3 à 4 parois et 10 à 15 % de remplissage. Les parois font la solidité et laissent de quoi poncer ; plus de remplissage ajoute surtout du poids.` },
        { q: `Un casque en PLA résiste-t-il à l’été ?`, a: `À l’intérieur, oui. Le PLA ramollit vers 55–60 °C : ne le laissez jamais dans une voiture au soleil, ou passez au PETG ou à l’ASA.` },
      ],
    },
    en: {
      title: `How to Split a Cosplay Helmet for 3D Printing · SplitSTL`,
      desc: `Print a cosplay helmet on a small printer: measure your head, scale the model, cut along design lines, orient for clean surfaces, then glue, fill and paint.`,
      h1: `Splitting a cosplay helmet for a small 3D printer`,
      lead: `A full helmet is almost always bigger than a hobby printer’s build volume. Splitting it well is mostly about scale and cut placement: get those right and the seams disappear under filler and paint.`,
      sections: [
        {
          id: 'measure',
          h2: `1. Measure your head and scale the model`,
          html: `<ol>
<li>Measure your head circumference just above the eyebrows and ears, the width from ear to ear and the length from forehead to the back of the head.</li>
<li>Add room for foam padding, typically 5 to 10 mm per side: the inner width should exceed your head width by 10 to 20 mm.</li>
<li>Open the model in the free <a href="/tools/stl-viewer.html">STL viewer</a> to read its dimensions, and check the designer’s notes: many helmet files state the head size they were made for.</li>
<li>Scale uniformly. Stretching a single axis distorts the design.</li>
<li>First cut a 10 mm band at the widest level or at the neck opening in your slicer and print it: a quick check that your head fits through.</li>
</ol>`,
        },
        {
          id: 'where-to-cut',
          h2: `2. Where to cut: follow the design lines`,
          html: `<p>Every cut becomes a seam to fill and sand, so put cuts where the design already has an edge.</p>
<ul>
<li><strong>Good places:</strong> panel lines, ridges, recessed grooves, trim edges and colour boundaries.</li>
<li><strong>Avoid:</strong> the face, the visor frame and the middle of large smooth curves such as the dome, where a seam is hardest to hide.</li>
<li><strong>Thin features</strong> (fins, ears, antennas): cut them off, print them flat and glue them back.</li>
</ul>
<p>The bigger the printer, the fewer the seams. A rough guide for an adult full helmet:</p>
<table><thead><tr><th>Printer</th><th>Build volume</th><th>Typical parts</th></tr></thead><tbody>
<tr><td><a href="/printers/bambu-lab-a1-mini.html">Bambu Lab A1 mini</a></td><td>180 × 180 × 180 mm</td><td>6 to 10</td></tr>
<tr><td><a href="/printers/prusa-mk4s.html">Prusa MK4S</a></td><td>250 × 210 × 220 mm</td><td>3 to 5</td></tr>
<tr><td><a href="/printers/bambu-lab-p1s.html">Bambu Lab P1S</a></td><td>256 × 256 × 256 mm</td><td>2 to 4</td></tr>
<tr><td><a href="/printers/creality-k1-max.html">Creality K1 Max</a></td><td>300 × 300 × 300 mm</td><td>1 to 2</td></tr>
</tbody></table>
<p>In the <a href="/app.html">SplitSTL editor</a>, pick your printer to get the smallest grid of cuts, then drag each cut plane onto a panel line. Smart cuts move toward thinner cross-sections, where seams are shorter.</p>`,
        },
        {
          id: 'orientation',
          h2: `3. Orientation, supports and print settings`,
          html: `<ul>
<li><strong>Supports inside:</strong> orient each part so supports touch the inside of the shell; tree or organic supports leave fewer marks.</li>
<li><strong>Stair-stepping:</strong> layer lines show most on shallow slopes such as the top of the dome. Tilt the part so those areas become steeper.</li>
<li><strong>Walls over infill:</strong> 3 to 4 walls give strength and leave material to sand into; 10 to 15 % infill is enough.</li>
<li><strong>Material:</strong> PLA is the easiest to print and sand but softens around 55–60 °C, so a helmet left in a hot car can deform. PETG and ASA handle heat better but are harder to sand.</li>
</ul>
<p>SplitSTL lays each part flat on its largest cut face, the safest default for bed adhesion; for show surfaces you can still reorient a part in your slicer.</p>`,
        },
        {
          id: 'assembly',
          h2: `4. Connectors and gluing`,
          html: `<p>A helmet shell is often only 2 to 4 mm thick, too thin for pins.</p>
<ul>
<li><strong>Thick areas (rim, neck, chin):</strong> pins or pegs for alignment.</li>
<li><strong>Seams in a thin shell:</strong> glue edge to edge, then reinforce from the inside with fibreglass cloth and epoxy, or glued-in printed strips.</li>
<li><strong>Removable faceplate or access to electronics:</strong> magnets in thicker bosses (pocket sizes in <a href="/guides/dowels-vs-magnets.html">dowels vs magnets</a>).</li>
</ul>
<p>Tack the parts with CA, check the alignment, then reinforce with epoxy. Assemble the front and back halves separately first, so small errors do not add up around the head.</p>`,
        },
        {
          id: 'finishing',
          h2: `5. Fill, sand, prime and paint`,
          html: `<ol>
<li>Fill seams and gaps with two-part body filler or spot putty, slightly proud of the surface.</li>
<li>Sand with 120, then 220 and 400 grit, using a sanding block on broad curves.</li>
<li>Spray filler primer, sand with 400–600 grit and repeat until layer lines and seams are gone.</li>
<li>Paint in thin coats; metallics look best over a gloss black base. Finish with a clear coat.</li>
<li>Fit padding, straps and a visor (tinted PETG sheet or mesh behind the eye slits), then check your field of view and ventilation.</li>
</ol>
<p>Glues and fillers in detail: <a href="/guides/glue-and-finish-seams.html">gluing and finishing seams</a>.</p>`,
        },
      ],
      faq: [
        { q: `Resin or FDM for a helmet?`, a: `FDM for the shell: larger build volume, tougher parts, cheaper material. Resin gives finer detail but has small plates and standard resin is brittle, so many makers print the shell in FDM and small details in resin.` },
        { q: `How many parts will my helmet need?`, a: `It depends on the helmet and the printer: roughly 6 to 10 on a 180 mm printer, 2 to 5 on a 250 mm class printer and 1 to 2 on a 300 mm one. Load the file in SplitSTL with your printer to see the exact grid.` },
        { q: `What wall count and infill should I use?`, a: `3 to 4 walls and 10 to 15 % infill. Walls carry the strength and leave material for sanding; more infill mostly adds weight.` },
        { q: `Will a PLA helmet survive the summer?`, a: `Indoors, yes. PLA softens around 55–60 °C, so never leave it in a car in the sun, or print it in PETG or ASA instead.` },
      ],
    },
    de: {
      title: `Cosplay-Helm drucken und teilen: Anleitung · SplitSTL`,
      desc: `Cosplay-Helm drucken und teilen, auch auf kleinen Druckern: Kopf messen, Modell skalieren, an Designlinien schneiden, ausrichten, kleben, spachteln, lackieren.`,
      h1: `Cosplay-Helm für einen kleinen 3D-Drucker teilen`,
      lead: `Ein kompletter Helm ist fast immer größer als der Bauraum eines Hobbydruckers. Gutes Teilen ist vor allem eine Frage von Maßstab und Schnittlage: Stimmen beide, verschwinden die Nähte unter Spachtel und Lack.`,
      sections: [
        {
          id: 'messen',
          h2: `1. Kopf messen und Modell skalieren`,
          html: `<ol>
<li>Messen Sie den Kopfumfang knapp über Augenbrauen und Ohren, die Kopfbreite von Ohr zu Ohr und die Länge von der Stirn zum Hinterkopf.</li>
<li>Planen Sie Platz für die Schaumstoffpolsterung ein, meist 5 bis 10 mm pro Seite: Die Innenbreite sollte 10 bis 20 mm über Ihrer Kopfbreite liegen.</li>
<li>Öffnen Sie das Modell im kostenlosen <a href="/tools/stl-viewer.html">STL-Viewer</a>, um die Maße abzulesen, und lesen Sie die Hinweise des Designers: Viele Helmdateien nennen die vorgesehene Kopfgröße.</li>
<li>Skalieren Sie gleichmäßig. Wer nur eine Achse streckt, verzerrt das Design.</li>
<li>Schneiden Sie im Slicer zuerst einen 10 mm hohen Ring an der breitesten Stelle oder an der Halsöffnung ab und drucken Sie ihn: So prüfen Sie schnell, ob der Kopf durchpasst.</li>
</ol>`,
        },
        {
          id: 'schnitte',
          h2: `2. Wo schneiden: den Designlinien folgen`,
          html: `<p>Jeder Schnitt wird zu einer Naht, die gespachtelt und geschliffen werden muss. Legen Sie Schnitte deshalb dorthin, wo das Design ohnehin eine Kante hat.</p>
<ul>
<li><strong>Gute Stellen:</strong> Panellinien, Grate, Rillen, Zierkanten und Farbgrenzen.</li>
<li><strong>Vermeiden:</strong> das Gesicht, den Visierrahmen und die Mitte großer glatter Rundungen wie der Kuppel, wo eine Naht am schwersten verschwindet.</li>
<li><strong>Feine Details</strong> (Finnen, Ohren, Antennen): abtrennen, flach drucken und wieder ankleben.</li>
</ul>
<p>Je größer der Drucker, desto weniger Nähte. Richtwerte für einen Vollhelm für Erwachsene:</p>
<table><thead><tr><th>Drucker</th><th>Bauraum</th><th>Typische Teilezahl</th></tr></thead><tbody>
<tr><td><a href="/printers/bambu-lab-a1-mini.html">Bambu Lab A1 mini</a></td><td>180 × 180 × 180 mm</td><td>6 bis 10</td></tr>
<tr><td><a href="/printers/prusa-mk4s.html">Prusa MK4S</a></td><td>250 × 210 × 220 mm</td><td>3 bis 5</td></tr>
<tr><td><a href="/printers/bambu-lab-p1s.html">Bambu Lab P1S</a></td><td>256 × 256 × 256 mm</td><td>2 bis 4</td></tr>
<tr><td><a href="/printers/creality-k1-max.html">Creality K1 Max</a></td><td>300 × 300 × 300 mm</td><td>1 bis 2</td></tr>
</tbody></table>
<p>Im <a href="/app.html">SplitSTL-Editor</a> wählen Sie Ihren Drucker für das kleinste Schnittraster und ziehen dann jede Schnittebene auf eine Panellinie. Intelligente Schnitte wandern zu den dünnsten Querschnitten, wo die Nähte kürzer sind.</p>`,
        },
        {
          id: 'ausrichtung',
          h2: `3. Ausrichtung, Stützen und Druckeinstellungen`,
          html: `<ul>
<li><strong>Stützen nach innen:</strong> Richten Sie jedes Teil so aus, dass die Stützen die Innenseite der Schale berühren; Baumstützen hinterlassen weniger Spuren.</li>
<li><strong>Treppenstufen:</strong> Schichtlinien fallen an flachen Steigungen wie der Helmkuppel am stärksten auf. Kippen Sie das Teil, damit diese Bereiche steiler werden.</li>
<li><strong>Wände statt Füllung:</strong> 3 bis 4 Wandlinien geben Festigkeit und Material zum Schleifen; 10 bis 15 % Füllung genügen.</li>
<li><strong>Material:</strong> PLA lässt sich am leichtesten drucken und schleifen, wird aber ab etwa 55–60 °C weich: Ein Helm im heißen Auto kann sich verformen. PETG und ASA vertragen Wärme besser, lassen sich aber schwerer schleifen.</li>
</ul>
<p>SplitSTL legt jedes Teil auf seine größte Schnittfläche, die sicherste Wahl für die Haftung; für Sichtflächen können Sie ein Teil im Slicer neu ausrichten.</p>`,
        },
        {
          id: 'verbinden',
          h2: `4. Verbinder und Kleben`,
          html: `<p>Eine Helmschale ist oft nur 2 bis 4 mm dick, zu dünn für Passstifte.</p>
<ul>
<li><strong>Dicke Bereiche (Rand, Hals, Kinn):</strong> Passstifte oder Zapfen zur Ausrichtung.</li>
<li><strong>Nähte in dünner Schale:</strong> Kante an Kante kleben und innen mit Glasfasergewebe und Epoxid oder mit gedruckten Streifen verstärken.</li>
<li><strong>Abnehmbares Visier oder Zugang zur Elektronik:</strong> Magnete in verdickten Aufnahmen (Taschenmaße unter <a href="/guides/dowels-vs-magnets.html">Magnete oder Passstifte</a>).</li>
</ul>
<p>Heften Sie die Teile mit Sekundenkleber, prüfen Sie die Ausrichtung und verstärken Sie dann mit Epoxid. Kleben Sie Vorder- und Rückseite zuerst getrennt, damit sich kleine Fehler rund um den Kopf nicht aufsummieren.</p>`,
        },
        {
          id: 'finish',
          h2: `5. Spachteln, schleifen, grundieren, lackieren`,
          html: `<ol>
<li>Füllen Sie Nähte und Lücken mit 2K-Polyesterspachtel oder Feinspachtel, leicht überstehend.</li>
<li>Schleifen Sie mit Körnung 120, dann 220 und 400, auf großen Rundungen mit Schleifklotz.</li>
<li>Sprühen Sie Füller, schleifen Sie mit 400–600 nach und wiederholen Sie das, bis Schichtlinien und Nähte verschwunden sind.</li>
<li>Lackieren Sie in dünnen Schichten; Metallic-Töne wirken am besten auf glänzend schwarzem Grund. Zum Schluss Klarlack.</li>
<li>Bringen Sie Polster, Gurte und Visier an (getönte PETG-Platte oder Gaze hinter den Augenschlitzen) und prüfen Sie Sichtfeld und Belüftung.</li>
</ol>
<p>Kleber und Spachtel im Detail: <a href="/guides/glue-and-finish-seams.html">3D-Drucke kleben und Nahtstellen verspachteln</a>.</p>`,
        },
      ],
      faq: [
        { q: `Resin oder FDM für einen Helm?`, a: `FDM für die Schale: größerer Bauraum, zähere Teile, günstigeres Material. Resin liefert feinere Details, hat aber kleine Druckplatten, und Standardharz ist spröde; viele drucken die Schale in FDM und kleine Details in Resin.` },
        { q: `In wie viele Teile wird mein Helm geteilt?`, a: `Das hängt von Helm und Drucker ab: etwa 6 bis 10 bei 180 mm Bauraum, 2 bis 5 bei rund 250 mm und 1 bis 2 bei 300 mm. Laden Sie die Datei mit Ihrem Drucker in SplitSTL, um das genaue Raster zu sehen.` },
        { q: `Wie viele Wände und wie viel Füllung?`, a: `3 bis 4 Wandlinien und 10 bis 15 % Füllung. Die Wände tragen die Festigkeit und lassen Material zum Schleifen; mehr Füllung bringt vor allem Gewicht.` },
        { q: `Übersteht ein PLA-Helm den Sommer?`, a: `In Innenräumen ja. PLA wird ab etwa 55–60 °C weich: Lassen Sie ihn nie im Auto in der Sonne liegen, oder drucken Sie in PETG oder ASA.` },
      ],
    },
  },
  // ───────────────────────────────────────────────────────────── repair-non-manifold-stl
  {
    slug: 'repair-non-manifold-stl',
    updated: '2026-10-08',
    cta: 'repair',
    related: ['print-bigger-than-build-plate', 'split-stl-prusaslicer', 'split-stl-bambu-studio'],
    printers: [],
    fr: {
      title: `Réparer un fichier STL non étanche ou non manifold · SplitSTL`,
      desc: `Trous, normales inversées, auto-intersections : ce que veut dire « non manifold », pourquoi slicers et découpeurs échouent, comment détecter et réparer un STL.`,
      h1: `Réparer un STL non manifold : trous, normales et coques ouvertes`,
      lead: `Slicers et découpeurs ont besoin d’un solide fermé. Quand un fichier a des trous, des faces inversées ou des coques qui se chevauchent, l’impression perd des couches et les coupes échouent. Voici ce que signifie chaque défaut et comment le corriger.`,
      sections: [
        {
          id: 'definition',
          h2: `Ce que veut dire « non manifold »`,
          html: `<p>Un maillage imprimable décrit un volume fermé : chaque arête est partagée par exactement deux triangles, tous les triangles regardent vers l’extérieur et la surface ne se traverse jamais. On le dit « manifold » ou étanche. Les défauts courants :</p>
<table><thead><tr><th>Défaut</th><th>Ce que c’est</th><th>Cause typique</th></tr></thead><tbody>
<tr><td>Trous (arêtes ouvertes)</td><td>Arêtes bordées d’un seul triangle : la surface a des lacunes</td><td>Scans, modèles faits pour le rendu, exports ratés</td></tr>
<tr><td>Arêtes non manifold</td><td>Arêtes partagées par trois triangles ou plus</td><td>Deux volumes qui se touchent par une arête, faces internes</td></tr>
<tr><td>Normales inversées</td><td>Triangles tournés vers l’intérieur : dedans et dehors se confondent</td><td>Symétries, modélisation négligée</td></tr>
<tr><td>Auto-intersections</td><td>La surface se traverse elle-même</td><td>Pièces posées l’une dans l’autre au lieu d’être fusionnées</td></tr>
<tr><td>Coques superposées</td><td>Plusieurs volumes fermés imbriqués</td><td>Figurines assemblées, modèles de jeux vidéo</td></tr>
<tr><td>Faces dégénérées</td><td>Triangles d’aire nulle, sommets en double</td><td>Erreurs d’export ou de conversion</td></tr>
</tbody></table>`,
        },
        {
          id: 'pourquoi',
          h2: `Pourquoi slicers et découpeurs échouent`,
          html: `<p>Un slicer tranche le maillage en couches et a besoin d’un contour fermé sur chacune pour savoir où est l’intérieur. Avec une arête ouverte, il devine : couches manquantes, parois qui s’arrêtent dans le vide, remplissage là où le modèle devrait être creux. Des normales inversées lui font prendre l’intérieur pour l’extérieur.</p>
<p>Un découpeur bute encore plus tôt. Chaque coupe doit être refermée par une face plane, ce qui n’est possible que si la section forme une boucle fermée, et creuser les trous des chevilles ou des aimants est une opération booléenne qui exige un solide bien défini. C’est pourquoi SplitSTL vérifie chaque modèle à l’import.</p>`,
        },
        {
          id: 'detecter',
          h2: `Détecter les problèmes`,
          html: `<ol>
<li>Ouvrez le fichier dans la <a href="/tools/stl-viewer.html">visionneuse STL</a> gratuite. Elle tourne dans votre navigateur, n’envoie rien, et indique si le maillage est étanche et combien d’arêtes ouvertes il compte.</li>
<li>Chargez-le dans votre slicer : la plupart affichent une alerte quand ils ont dû corriger des erreurs à l’import.</li>
<li>Dans Blender, en mode Édition, le menu Select › Select All by Trait › Non Manifold surligne les arêtes fautives ; l’extension 3D-Print Toolbox fait aussi un bilan complet.</li>
<li>Repérez les faces qui s’affichent sombres ou transparentes : ce sont souvent des normales inversées.</li>
</ol>`,
        },
        {
          id: 'solutions',
          h2: `Les solutions, de la plus rapide à la plus complète`,
          html: `<table><thead><tr><th>Outil</th><th>Utile pour</th><th>Limites</th></tr></thead><tbody>
<tr><td>Réparation automatique du slicer (Bambu Studio, PrusaSlicer, OrcaSlicer)</td><td>Petits trous, normales inversées, sans rien faire</td><td>Peu fiable sur les grands trous et les coques superposées</td></tr>
<tr><td>Meshmixer (Inspector, Make Solid)</td><td>Boucher vite les trous ; Make Solid reconstruit un volume fermé</td><td>Plus développé par Autodesk ; Make Solid peut adoucir les détails</td></tr>
<tr><td>Blender (Merge by Distance, Fill Holes, Recalculate Outside, 3D-Print Toolbox)</td><td>Réparation manuelle précise qui garde chaque détail</td><td>Prise en main longue, fastidieux sur un maillage très abîmé</td></tr>
<tr><td>Réparation GPU de SplitSTL</td><td>Fichiers très cassés, coques superposées, scans, modèles de jeux</td><td>Maillage reconstruit : les petits détails peuvent s’adoucir légèrement ; compte gratuit requis</td></tr>
</tbody></table>
<p>Commencez par le plus simple : si le slicer répare sans alerte et que l’aperçu couche par couche est propre, inutile d’aller plus loin.</p>`,
        },
        {
          id: 'reparation-gpu',
          h2: `Reconstruire un solide avec la réparation GPU de SplitSTL`,
          html: `<p>L’<a href="/app.html">éditeur SplitSTL</a> vérifie chaque modèle à l’import. Les petits défauts (trous, normales inversées, faces en double) sont corrigés automatiquement, et l’éditeur vous le signale. Si le maillage est trop abîmé, il est marqué non étanche et vous pouvez le reconstruire sur notre GPU :</p>
<ol>
<li>Connectez-vous avec un compte gratuit.</li>
<li>Cliquez sur « Réparer avec le GPU » et choisissez la précision : plus elle est haute, plus les détails sont conservés.</li>
<li>Le serveur classe l’intérieur et l’extérieur sur une grille de voxels fine, puis reconstruit la surface en un seul solide étanche, même à travers les trous et les coques superposées.</li>
<li>Vérifiez le résultat dans la vue 3D, puis découpez comme d’habitude.</li>
</ol>
<p>Comme la surface est reconstruite, les détails plus petits que la grille (arêtes très fines, gravures légères) peuvent s’adoucir un peu. Pour une pièce mécanique aux cotes exactes, mieux vaut réparer dans votre logiciel de CAO.</p>`,
        },
      ],
      faq: [
        { q: `Non manifold, c’est la même chose que non étanche ?`, a: `Presque. Étanche signifie que la surface n’a pas de trou ; manifold ajoute que chaque arête relie exactement deux faces. Un fichier imprimable doit être les deux.` },
        { q: `Peut-on imprimer un STL non manifold quand même ?`, a: `Souvent, si le slicer le répare à l’import. Contrôlez l’aperçu couche par couche avant d’imprimer : parois manquantes, trous, remplissage au mauvais endroit.` },
        { q: `Pourquoi mon modèle a-t-il tant d’arêtes ouvertes ?`, a: `Les sources typiques sont les scans 3D, les modèles faits pour l’animation ou le jeu vidéo (surfaces simples, yeux et vêtements séparés) et certains exports de logiciels de sculpture.` },
        { q: `La réparation GPU modifie-t-elle mon modèle ?`, a: `Elle produit un nouveau maillage étanche à partir de la forme d’origine. La forme et les dimensions restent les mêmes ; les détails très fins peuvent s’adoucir légèrement, comparez avant d’imprimer.` },
      ],
    },
    en: {
      title: `Repair a Non-Manifold STL: Holes, Normals, Fixes · SplitSTL`,
      desc: `Holes, flipped normals, self-intersections: what non-manifold means, why slicers and splitters fail on broken meshes, and how to detect and repair an STL file.`,
      h1: `Repairing a non-manifold STL: holes, normals and open shells`,
      lead: `Slicers and splitters need a closed solid. When a file has holes, flipped faces or overlapping shells, prints lose layers and cuts fail. Here is what each defect means and how to fix it.`,
      sections: [
        {
          id: 'definition',
          h2: `What “non-manifold” means`,
          html: `<p>A printable mesh describes a closed volume: every edge is shared by exactly two triangles, all triangles face outward and the surface never passes through itself. Such a mesh is called manifold, or watertight. The usual defects:</p>
<table><thead><tr><th>Defect</th><th>What it is</th><th>Typical cause</th></tr></thead><tbody>
<tr><td>Holes (open edges)</td><td>Edges used by only one triangle, so the surface has gaps</td><td>Scans, models made for rendering, bad exports</td></tr>
<tr><td>Non-manifold edges</td><td>Edges shared by three or more triangles</td><td>Two bodies touching along an edge, internal faces</td></tr>
<tr><td>Flipped normals</td><td>Triangles facing inward, so inside and outside get confused</td><td>Mirroring, careless modelling</td></tr>
<tr><td>Self-intersections</td><td>The surface passes through itself</td><td>Parts placed overlapping instead of merged</td></tr>
<tr><td>Overlapping shells</td><td>Several closed bodies nested inside each other</td><td>Kitbashed figures, game assets</td></tr>
<tr><td>Degenerate faces</td><td>Zero-area triangles, duplicate vertices</td><td>Export and conversion errors</td></tr>
</tbody></table>`,
        },
        {
          id: 'why-it-fails',
          h2: `Why slicers and splitters fail on them`,
          html: `<p>A slicer cuts the mesh into layers and needs a closed outline on each one to know where the inside is. With an open edge it has to guess: you get missing layers, walls that stop in mid-air, or infill where the model should be hollow. Flipped normals make it treat inside as outside.</p>
<p>A splitter hits the problem even earlier. Each cut must be capped with a flat face, which is only possible if the cross-section is a closed loop, and subtracting holes for pins or magnets is a Boolean operation that needs a well-defined solid. That is why SplitSTL checks every model on import.</p>`,
        },
        {
          id: 'detect',
          h2: `How to detect problems`,
          html: `<ol>
<li>Open the file in the free <a href="/tools/stl-viewer.html">STL viewer</a>. It runs in your browser, uploads nothing, and reports whether the mesh is watertight and how many open edges it has.</li>
<li>Load it in your slicer: most show a warning when they had to fix errors on import.</li>
<li>In Blender, Select › Select All by Trait › Non Manifold in Edit Mode highlights the bad edges, and the 3D-Print Toolbox extension runs a full set of checks.</li>
<li>Look for faces that render dark or see-through: they are often flipped normals.</li>
</ol>`,
        },
        {
          id: 'fix',
          h2: `Fixing options, from quickest to most thorough`,
          html: `<table><thead><tr><th>Option</th><th>Good for</th><th>Limits</th></tr></thead><tbody>
<tr><td>Slicer auto-repair (Bambu Studio, PrusaSlicer, OrcaSlicer)</td><td>Small holes and flipped normals, with no effort</td><td>Unreliable on large holes and overlapping shells</td></tr>
<tr><td>Meshmixer (Inspector, Make Solid)</td><td>Quick hole filling; Make Solid rebuilds a closed body</td><td>No longer developed by Autodesk; Make Solid can soften detail</td></tr>
<tr><td>Blender (Merge by Distance, Fill Holes, Recalculate Outside, 3D-Print Toolbox)</td><td>Precise manual repair that keeps every detail</td><td>Learning curve, tedious on badly broken meshes</td></tr>
<tr><td>SplitSTL GPU repair</td><td>Badly broken files, overlapping shells, scans, game assets</td><td>Rebuilt mesh: small details can soften slightly; needs a free account</td></tr>
</tbody></table>
<p>Start with the simplest: if the slicer repairs the file without complaint and the layer preview looks clean, you are done.</p>`,
        },
        {
          id: 'gpu-repair',
          h2: `Rebuilding a solid with SplitSTL GPU repair`,
          html: `<p>The <a href="/app.html">SplitSTL editor</a> checks every model on import. Small defects (holes, flipped normals, duplicate faces) are fixed automatically and the editor tells you so. When a mesh is too broken for that, it is marked as not watertight and you can rebuild it on our GPU:</p>
<ol>
<li>Sign in with a free account.</li>
<li>Click “Repair on the GPU” and choose the precision: the higher it is, the more detail is kept.</li>
<li>The server sorts inside from outside on a fine voxel grid, then rebuilds the surface as one watertight solid, even across holes and overlapping shells.</li>
<li>Check the result in the 3D view, then split it as usual.</li>
</ol>
<p>Because the surface is rebuilt, details smaller than the grid, such as very thin edges or shallow engraving, can soften a little. For a mechanical part with exact dimensions, repair it in your CAD software instead.</p>`,
        },
      ],
      faq: [
        { q: `Is non-manifold the same as not watertight?`, a: `Almost. Watertight means the surface has no holes; manifold also means every edge joins exactly two faces. A printable file should be both.` },
        { q: `Can I print a non-manifold STL anyway?`, a: `Often, if the slicer repairs it on import. Check the sliced preview layer by layer before printing: missing walls, gaps or infill in the wrong place.` },
        { q: `Why does my model have so many open edges?`, a: `Typical sources are 3D scans, models made for animation or games (single-sided surfaces, separate eyes and clothes) and some exports from sculpting apps.` },
        { q: `Will GPU repair change my model?`, a: `It builds a new watertight mesh from the original shape. The overall form and size stay the same; very fine details can soften slightly, so compare before printing.` },
      ],
    },
    de: {
      title: `STL reparieren: Löcher und Non-Manifold beheben · SplitSTL`,
      desc: `Löcher, gedrehte Normalen, Selbstüberschneidungen: was non-manifold bedeutet, warum Slicer daran scheitern und wie Sie eine STL-Datei prüfen und reparieren.`,
      h1: `STL reparieren: Löcher, Normalen und offene Kanten beheben`,
      lead: `Slicer und Teilungsprogramme brauchen einen geschlossenen Körper. Hat eine Datei Löcher, falsch herum zeigende Flächen oder überlappende Schalen, fehlen im Druck Schichten und Schnitte schlagen fehl. Hier, was jeder Fehler bedeutet und wie Sie ihn beheben.`,
      sections: [
        {
          id: 'begriffe',
          h2: `Was „non-manifold“ bedeutet`,
          html: `<p>Ein druckbares Netz beschreibt ein geschlossenes Volumen: Jede Kante gehört zu genau zwei Dreiecken, alle Dreiecke zeigen nach außen, und die Oberfläche durchdringt sich nirgends. Ein solches Netz heißt „manifold“ oder wasserdicht. Die häufigsten Fehler:</p>
<table><thead><tr><th>Fehler</th><th>Was es ist</th><th>Typische Ursache</th></tr></thead><tbody>
<tr><td>Löcher (offene Kanten)</td><td>Kanten mit nur einem Dreieck: Die Oberfläche hat Lücken</td><td>Scans, Modelle fürs Rendering, fehlerhafte Exporte</td></tr>
<tr><td>Non-manifold-Kanten</td><td>Kanten, die drei oder mehr Dreiecke teilen</td><td>Zwei Körper, die sich an einer Kante berühren, innere Flächen</td></tr>
<tr><td>Gedrehte Normalen</td><td>Dreiecke zeigen nach innen: Innen und außen werden verwechselt</td><td>Spiegeln, unsauberes Modellieren</td></tr>
<tr><td>Selbstüberschneidungen</td><td>Die Oberfläche durchdringt sich selbst</td><td>Teile ineinandergeschoben statt vereinigt</td></tr>
<tr><td>Überlappende Schalen</td><td>Mehrere geschlossene Körper ineinander</td><td>Zusammengesetzte Figuren, Spielmodelle</td></tr>
<tr><td>Degenerierte Flächen</td><td>Dreiecke ohne Fläche, doppelte Punkte</td><td>Export- und Konvertierungsfehler</td></tr>
</tbody></table>`,
        },
        {
          id: 'warum',
          h2: `Warum Slicer und Teilungsprogramme scheitern`,
          html: `<p>Ein Slicer zerlegt das Netz in Schichten und braucht auf jeder eine geschlossene Kontur, um innen und außen zu unterscheiden. Bei einer offenen Kante muss er raten: Es fehlen Schichten, Wände enden im Leeren, oder Füllung landet dort, wo das Modell hohl sein sollte. Gedrehte Normalen lassen ihn innen für außen halten.</p>
<p>Ein Teilungsprogramm scheitert noch früher. Jeder Schnitt muss mit einer ebenen Fläche geschlossen werden, was nur bei einem geschlossenen Querschnitt geht, und Löcher für Stifte oder Magnete abzuziehen ist eine boolesche Operation, die einen sauberen Körper verlangt. Deshalb prüft SplitSTL jedes Modell beim Import.</p>`,
        },
        {
          id: 'erkennen',
          h2: `Fehler erkennen`,
          html: `<ol>
<li>Öffnen Sie die Datei im kostenlosen <a href="/tools/stl-viewer.html">STL-Viewer</a>. Er läuft im Browser, lädt nichts hoch und zeigt, ob das Netz wasserdicht ist und wie viele offene Kanten es hat.</li>
<li>Laden Sie die Datei in Ihren Slicer: Die meisten zeigen eine Warnung, wenn sie beim Import Fehler beheben mussten.</li>
<li>In Blender markiert im Bearbeitungsmodus Select › Select All by Trait › Non Manifold die fehlerhaften Kanten; die Erweiterung 3D-Print Toolbox prüft das Netz umfassend.</li>
<li>Achten Sie auf Flächen, die dunkel oder durchsichtig erscheinen: oft gedrehte Normalen.</li>
</ol>`,
        },
        {
          id: 'loesungen',
          h2: `Reparaturwege, vom schnellsten zum gründlichsten`,
          html: `<table><thead><tr><th>Weg</th><th>Gut für</th><th>Grenzen</th></tr></thead><tbody>
<tr><td>Automatische Reparatur im Slicer (Bambu Studio, PrusaSlicer, OrcaSlicer)</td><td>Kleine Löcher, gedrehte Normalen, ohne Zutun</td><td>Unzuverlässig bei großen Löchern und überlappenden Schalen</td></tr>
<tr><td>Meshmixer (Inspector, Make Solid)</td><td>Löcher schnell schließen; Make Solid erzeugt einen geschlossenen Körper</td><td>Von Autodesk nicht mehr weiterentwickelt; Make Solid kann Details glätten</td></tr>
<tr><td>Blender (Merge by Distance, Fill Holes, Recalculate Outside, 3D-Print Toolbox)</td><td>Präzise Handarbeit, die jedes Detail erhält</td><td>Einarbeitung nötig, mühsam bei stark beschädigten Netzen</td></tr>
<tr><td>GPU-Reparatur von SplitSTL</td><td>Stark beschädigte Dateien, überlappende Schalen, Scans, Spielmodelle</td><td>Neu aufgebautes Netz: feine Details können leicht weicher werden; kostenloses Konto nötig</td></tr>
</tbody></table>
<p>Beginnen Sie mit dem Einfachsten: Repariert der Slicer ohne Warnung und sieht die Schichtvorschau sauber aus, sind Sie fertig.</p>`,
        },
        {
          id: 'gpu-reparatur',
          h2: `Einen Körper mit der GPU-Reparatur von SplitSTL neu aufbauen`,
          html: `<p>Der <a href="/app.html">SplitSTL-Editor</a> prüft jedes Modell beim Import. Kleine Fehler (Löcher, gedrehte Normalen, doppelte Flächen) werden automatisch behoben, und der Editor zeigt das an. Ist das Netz dafür zu beschädigt, wird es als nicht wasserdicht markiert, und Sie können es auf unserer GPU neu aufbauen:</p>
<ol>
<li>Melden Sie sich mit einem kostenlosen Konto an.</li>
<li>Starten Sie die GPU-Reparatur und wählen Sie die Präzision: Je höher, desto mehr Details bleiben erhalten.</li>
<li>Der Server bestimmt auf einem feinen Voxelraster, was innen und außen liegt, und baut die Oberfläche als einen wasserdichten Körper neu auf, auch über Löcher und überlappende Schalen hinweg.</li>
<li>Prüfen Sie das Ergebnis in der 3D-Ansicht und teilen Sie das Modell dann wie gewohnt.</li>
</ol>
<p>Da die Oberfläche neu entsteht, können Details unterhalb der Rasterauflösung, etwa sehr feine Kanten oder flache Gravuren, etwas weicher werden. Für ein technisches Teil mit exakten Maßen ist eine Reparatur im CAD-Programm besser.</p>`,
        },
      ],
      faq: [
        { q: `Ist non-manifold dasselbe wie nicht wasserdicht?`, a: `Fast. Wasserdicht heißt, dass die Oberfläche keine Löcher hat; manifold heißt zusätzlich, dass jede Kante genau zwei Flächen verbindet. Eine druckbare Datei sollte beides sein.` },
        { q: `Kann ich eine fehlerhafte STL trotzdem drucken?`, a: `Oft ja, wenn der Slicer sie beim Import repariert. Prüfen Sie vor dem Druck die Vorschau Schicht für Schicht auf fehlende Wände, Lücken oder falsch platzierte Füllung.` },
        { q: `Warum hat mein Modell so viele offene Kanten?`, a: `Typische Quellen sind 3D-Scans, Modelle für Animation oder Spiele (einseitige Flächen, separate Augen und Kleidung) und manche Exporte aus Sculpting-Programmen.` },
        { q: `Verändert die GPU-Reparatur mein Modell?`, a: `Sie erzeugt aus der ursprünglichen Form ein neues, wasserdichtes Netz. Form und Maße bleiben gleich; sehr feine Details können leicht weicher werden, vergleichen Sie also vor dem Druck.` },
      ],
    },
  },
  // ───────────────────────────────────────────────────────────── glue-and-finish-seams
  {
    slug: 'glue-and-finish-seams',
    updated: '2026-10-08',
    cta: 'split',
    related: ['dowels-vs-magnets', 'cosplay-helmet-split', 'print-bigger-than-build-plate'],
    printers: [],
    fr: {
      title: `Coller ses impressions 3D et masquer les joints · SplitSTL`,
      desc: `Coller des pièces imprimées en 3D et cacher les joints : préparation, cyanoacrylate, époxy ou soudure plastique, serrage, mastic, ponçage, apprêt et peinture.`,
      h1: `Coller des pièces imprimées en 3D et faire disparaître les joints`,
      lead: `Une impression découpée ne vaut que par ses joints. La bonne colle pour votre matière, un serrage soigné et une routine patiente de mastic et d’apprêt les font disparaître sous la peinture.`,
      sections: [
        {
          id: 'preparation',
          h2: `1. Préparer les surfaces`,
          html: `<ol>
<li>Assemblez tout à sec d’abord : les chevilles doivent entrer à fond et le joint se fermer sans forcer.</li>
<li>Retirez traces de bordure et patte d’éléphant en frottant les faces de coupe sur un papier abrasif posé à plat.</li>
<li>Dépolissez les faces à coller au grain 120–180 pour donner de l’accroche.</li>
<li>Dégraissez à l’alcool isopropylique et laissez sécher.</li>
<li>Pièces en résine : lavez-les et terminez la post-polymérisation d’abord ; une surface collante affaiblit tout collage.</li>
<li>Prévoyez l’ordre : collez d’abord des sous-ensembles (une rangée, un membre), puis réunissez-les, pour que les petits écarts ne s’additionnent pas.</li>
</ol>
<p>Les numéros gravés sur les faces de coupe, comme ceux qu’ajoute l’<a href="/app.html">éditeur SplitSTL</a>, évitent bien des hésitations à cette étape.</p>`,
        },
        {
          id: 'colle',
          h2: `2. Choisir la colle selon la matière`,
          html: `<table><thead><tr><th>Méthode</th><th>Prise</th><th>Points forts</th><th>Points faibles</th></tr></thead><tbody>
<tr><td>Cyanoacrylate (fluide ou gel)</td><td>Secondes</td><td>Rapide, solide sur joints ajustés ; un activateur accélère la prise</td><td>Cassante, comble mal, voile blanc autour du joint</td></tr>
<tr><td>Époxy bi-composant</td><td>5 min à 24 h selon le type</td><td>Comble les jeux, résistante, laisse le temps d’aligner</td><td>Dosage précis, plus lente</td></tr>
<tr><td>Soudure plastique (stylo 3D ou fer à souder avec du filament)</td><td>Dès refroidissement</td><td>Fond la même matière en une seule pièce</td><td>Bourrelet à poncer ; la chaleur peut déformer les parois fines</td></tr>
<tr><td>Soudure au solvant (ABS/ASA et acétone)</td><td>Minutes</td><td>Fusionne les pièces ; la « soupe d’ABS » comble les jeux</td><td>ABS et ASA seulement ; ventilez</td></tr>
</tbody></table>
<ul>
<li><strong>PLA :</strong> cyanoacrylate pour les petites pièces, époxy pour les grandes, soudure possible. L’acétone ne dissout pas le PLA.</li>
<li><strong>PETG :</strong> résiste à la plupart des solvants ; dépolissez bien et collez à l’époxy, ou soudez-le.</li>
<li><strong>ABS et ASA :</strong> l’acétone ou la soupe d’ABS (ABS dissous dans l’acétone) donne une vraie soudure.</li>
<li><strong>Résine :</strong> cyanoacrylate, ou résine liquide durcie à la lampe UV, qui comble aussi les petits jeux.</li>
</ul>`,
        },
        {
          id: 'soudure',
          h2: `3. Souder au filament, pas à pas`,
          html: `<ol>
<li>Utilisez du filament de la même matière que les pièces, et une panne de fer à souder dédiée : elle va se couvrir de plastique.</li>
<li>Pointez d’abord le joint en quelques endroits en y fondant un bout de filament.</li>
<li>Passez ensuite la panne le long du joint en poussant le filament et en le mélangeant aux deux bords, pour que le plastique fusionne au lieu de rester en surface.</li>
<li>Réglez le fer autour de la température d’impression de la matière : trop chaud, le PLA bulle et les parois fines se déforment. Travaillez par courtes sections et laissez refroidir.</li>
<li>Soudez par l’intérieur quand c’est possible : l’extérieur n’aura besoin que d’un peu de mastic.</li>
<li>Aérez, car le plastique fondu dégage des fumées.</li>
</ol>`,
        },
        {
          id: 'serrage',
          h2: `4. Serrer et aligner pendant la prise`,
          html: `<ul>
<li>Élastiques, ruban de masquage, pinces à ressort ou pinces imprimées : les <a href="/guides/dowels-vs-magnets.html">chevilles ou tenons</a> alignent, la pince n’a qu’à tenir.</li>
<li>Sur une grande pièce, mettez de l’époxy sur l’essentiel de la face et quelques points de cyanoacrylate gel près des bords, puis fermez : la cyano prend en secondes et tient l’alignement pendant que l’époxy durcit.</li>
<li>Ne serrez pas trop un joint à l’époxy : chasser toute la colle affame le joint.</li>
<li>Essuyez les bavures d’époxy à l’alcool isopropylique avant la prise ; durcie, la colle se ponce bien plus mal que le plastique.</li>
<li>Respectez le temps de durcissement complet indiqué sur la colle avant de poncer.</li>
</ul>`,
        },
        {
          id: 'mastic',
          h2: `5. Combler le joint`,
          html: `<table><thead><tr><th>Produit</th><th>Idéal pour</th><th>À savoir</th></tr></thead><tbody>
<tr><td>Cyanoacrylate + bicarbonate de soude</td><td>Petits jeux, rapide</td><td>Prise immédiate, mais plus dur à poncer que le plastique autour</td></tr>
<tr><td>Enduit acrylique de rebouchage</td><td>Rayures et jeux de moins de 1 mm</td><td>Se rétracte un peu, deux passes parfois</td></tr>
<tr><td>Mastic polyester bi-composant</td><td>Jeux profonds, remodelage</td><td>Se ponce bien ; travaillez en lieu ventilé</td></tr>
<tr><td>Pâte époxy à modeler</td><td>Reconstruire arêtes et détails</td><td>Se lisse à l’eau avant durcissement</td></tr>
<tr><td>Résine UV</td><td>Impressions résine</td><td>Durcit en quelques secondes sous une lampe UV</td></tr>
</tbody></table>
<p>Appliquez en légère surépaisseur et poncez à niveau une fois durci.</p>`,
        },
        {
          id: 'poncage-peinture',
          h2: `6. Poncer, apprêter, peindre`,
          html: `<ol>
<li>Arasez le mastic au grain 120–180 sur une cale, pour que les surfaces planes le restent.</li>
<li>Affinez au grain 240–320.</li>
<li>Passez deux ou trois voiles d’apprêt garnissant.</li>
<li>Poncez à l’eau au 400 puis au 600 : l’eau empêche le PLA de chauffer et d’encrasser le papier. Évitez les outils rotatifs rapides, qui le font fondre.</li>
<li>Recommencez apprêt et ponçage jusqu’à ce que le joint disparaisse sous une lumière rasante.</li>
<li>Peignez en couches fines, puis protégez avec un vernis mat, satiné ou brillant.</li>
</ol>
<p>Peignez par température douce et air sec, et testez toute nouvelle peinture sur une chute d’impression.</p>`,
        },
      ],
      faq: [
        { q: `Quelle est la meilleure colle pour le PLA ?`, a: `La cyanoacrylate pour les petites pièces et le pointage, l’époxy bi-composant pour les grands joints ou ceux qui travaillent. La soudure au filament PLA est la plus solide si vous acceptez de poncer le bourrelet.` },
        { q: `Comment coller du PETG ?`, a: `Dépolissez les deux faces, dégraissez à l’alcool isopropylique et collez à l’époxy. La soudure avec du filament PETG fonctionne aussi.` },
        { q: `Comment rendre un joint invisible ?`, a: `Comblez en légère surépaisseur, poncez à plat avec une cale, puis alternez apprêt garnissant et ponçage à l’eau jusqu’à ce qu’aucune ligne ne se voie en lumière rasante.` },
        { q: `Peut-on coller des impressions résine ?`, a: `Oui, à la cyanoacrylate, ou avec un peu de résine liquide durcie à la lampe UV, qui colle et comble en même temps.` },
      ],
    },
    en: {
      title: `How to Glue 3D Printed Parts and Hide the Seams · SplitSTL`,
      desc: `Glue 3D printed parts and hide the seams: surface prep, CA vs epoxy vs plastic welding, clamping, filler putty, sanding grits, filler primer and painting tips.`,
      h1: `Gluing 3D printed parts and hiding the seams`,
      lead: `A split print is only as good as its seams. The right glue for your material, careful clamping and a patient filler and primer routine make the joints disappear under paint.`,
      sections: [
        {
          id: 'prep',
          h2: `1. Prepare the surfaces`,
          html: `<ol>
<li>Dry-fit every joint first: pins should seat fully and the seam should close without force.</li>
<li>Remove brim marks and elephant foot by rubbing the cut faces on sandpaper laid on a flat surface.</li>
<li>Scuff the mating faces with 120–180 grit so the glue can grip.</li>
<li>Degrease with isopropyl alcohol and let it dry.</li>
<li>Resin parts: wash and fully post-cure them first; a tacky surface weakens any bond.</li>
<li>Plan the order: glue sub-assemblies first (one row, one limb), then join them, so small errors do not add up.</li>
</ol>
<p>Part numbers engraved on the cut faces, like the ones the <a href="/app.html">SplitSTL editor</a> adds, save a lot of guessing at this stage.</p>`,
        },
        {
          id: 'glue',
          h2: `2. Choose a glue for your material`,
          html: `<table><thead><tr><th>Method</th><th>Sets in</th><th>Strengths</th><th>Weak points</th></tr></thead><tbody>
<tr><td>CA (super glue), thin or gel</td><td>Seconds</td><td>Fast, strong on tight joints; an activator speeds it up</td><td>Brittle, fills gaps poorly, white haze around the joint</td></tr>
<tr><td>Two-part epoxy</td><td>5 min to 24 h depending on type</td><td>Fills gaps, tough, leaves time to align</td><td>Must be mixed accurately, slower</td></tr>
<tr><td>Plastic welding (3D pen or soldering iron with filament)</td><td>As soon as it cools</td><td>Fuses the same plastic into one piece</td><td>Leaves a bead to sand; heat can warp thin walls</td></tr>
<tr><td>Solvent welding (ABS/ASA with acetone)</td><td>Minutes</td><td>Melts the parts together; ABS slurry fills gaps</td><td>ABS and ASA only; ventilate</td></tr>
</tbody></table>
<ul>
<li><strong>PLA:</strong> CA for small parts, epoxy for large ones, and welding works well. Acetone does not dissolve PLA.</li>
<li><strong>PETG:</strong> resists most solvents; scuff it well and use epoxy, or weld it.</li>
<li><strong>ABS and ASA:</strong> acetone or ABS slurry (ABS dissolved in acetone) gives a true weld.</li>
<li><strong>Resin:</strong> CA, or liquid resin cured with a UV lamp, which also fills small gaps.</li>
</ul>`,
        },
        {
          id: 'plastic-welding',
          h2: `3. Plastic welding, step by step`,
          html: `<ol>
<li>Use filament of the same material as the parts, and a spare soldering iron tip: it will get coated in plastic.</li>
<li>Tack the joint at a few points first by melting a short piece of filament into the seam.</li>
<li>Then run the tip along the seam, pushing filament in and stirring it into both edges, so the plastic fuses instead of sitting on top.</li>
<li>Set the iron near the material’s printing temperature: too hot and PLA bubbles and thin walls distort. Work in short sections and let them cool.</li>
<li>Weld from the inside where you can, so the outside only needs light filling.</li>
<li>Ventilate, because molten plastic gives off fumes.</li>
</ol>`,
        },
        {
          id: 'clamp',
          h2: `4. Clamp and align while it sets`,
          html: `<ul>
<li>Rubber bands, painter’s tape, spring clamps or printed clamps all work: the <a href="/guides/dowels-vs-magnets.html">pins or pegs</a> align, the clamp only has to hold.</li>
<li>On a large part, put epoxy on most of the face and a few dots of CA gel near the edges, then close the joint: the CA grabs in seconds and holds the alignment while the epoxy cures.</li>
<li>Do not over-tighten epoxy joints: squeezing all the glue out starves the joint.</li>
<li>Wipe epoxy squeeze-out with isopropyl alcohol before it sets; cured glue is much harder to sand than plastic.</li>
<li>Wait for the full cure time stated on the glue before sanding.</li>
</ul>`,
        },
        {
          id: 'fill',
          h2: `5. Fill the seam`,
          html: `<table><thead><tr><th>Filler</th><th>Best for</th><th>Good to know</th></tr></thead><tbody>
<tr><td>CA + baking soda</td><td>Small gaps, fast</td><td>Sets instantly but sands harder than the plastic around it</td></tr>
<tr><td>Acrylic spot putty</td><td>Scratches and gaps under 1 mm</td><td>Shrinks slightly, may need two passes</td></tr>
<tr><td>Two-part polyester body filler</td><td>Deep gaps, reshaping</td><td>Sands well; work with ventilation</td></tr>
<tr><td>Epoxy putty</td><td>Rebuilding edges and details</td><td>Smooth it with water before it cures</td></tr>
<tr><td>UV resin</td><td>Resin prints</td><td>Cures in seconds under a UV lamp</td></tr>
</tbody></table>
<p>Apply it slightly proud of the surface and sand it flush once cured.</p>`,
        },
        {
          id: 'sand-prime-paint',
          h2: `6. Sand, prime and paint`,
          html: `<ol>
<li>Level the filler with 120–180 grit on a sanding block, so flat areas stay flat.</li>
<li>Refine with 240–320 grit.</li>
<li>Spray two or three light coats of filler primer.</li>
<li>Wet-sand with 400, then 600 grit: water keeps PLA from heating up and clogging the paper. Avoid fast rotary tools, which melt it.</li>
<li>Repeat primer and sanding until the seam disappears under raking light.</li>
<li>Paint in thin coats, then seal with a matt, satin or gloss clear coat.</li>
</ol>
<p>Spray at mild temperatures and low humidity, and test any new paint on a scrap print first.</p>`,
        },
      ],
      faq: [
        { q: `What is the best glue for PLA?`, a: `CA for small parts and tacking, two-part epoxy for large or load-bearing joints. Welding with PLA filament is the strongest option if you are happy to sand the bead.` },
        { q: `How do I glue PETG?`, a: `Scuff both faces, degrease them with isopropyl alcohol and use epoxy. Welding with PETG filament works too.` },
        { q: `How do I make a seam invisible?`, a: `Fill slightly proud, sand flat with a block, then alternate filler primer and wet sanding until no line shows under low, raking light.` },
        { q: `Can I glue resin prints?`, a: `Yes, with CA, or with a little liquid resin cured by a UV lamp, which bonds and fills at the same time.` },
      ],
    },
    de: {
      title: `3D-Drucke kleben und Nahtstellen verspachteln · SplitSTL`,
      desc: `3D-gedruckte Teile kleben und Nahtstellen verspachteln: Vorbereitung, Sekundenkleber, Epoxid oder Kunststoffschweißen, Spachtel, Schleifen, Füller und Lack.`,
      h1: `3D-gedruckte Teile kleben und Nahtstellen unsichtbar machen`,
      lead: `Ein geteilter Druck ist nur so gut wie seine Nähte. Der passende Kleber für Ihr Material, sorgfältiges Fixieren und Geduld mit Spachtel und Füller lassen die Fugen unter dem Lack verschwinden.`,
      sections: [
        {
          id: 'vorbereitung',
          h2: `1. Flächen vorbereiten`,
          html: `<ol>
<li>Stecken Sie zuerst alles trocken zusammen: Die Stifte müssen ganz hineingehen, die Naht muss sich ohne Kraft schließen.</li>
<li>Entfernen Sie Brim-Reste und Elefantenfuß, indem Sie die Schnittflächen auf flach aufgelegtem Schleifpapier abziehen.</li>
<li>Rauen Sie die Klebeflächen mit Körnung 120–180 an, damit der Kleber greift.</li>
<li>Entfetten Sie mit Isopropanol und lassen Sie alles trocknen.</li>
<li>Resin-Teile zuerst waschen und vollständig nachhärten; eine klebrige Oberfläche schwächt jede Verbindung.</li>
<li>Planen Sie die Reihenfolge: zuerst Baugruppen kleben (eine Reihe, ein Arm), dann diese verbinden, damit sich kleine Fehler nicht aufsummieren.</li>
</ol>
<p>Gravierte Teilenummern auf den Schnittflächen, wie sie der <a href="/app.html">SplitSTL-Editor</a> anbringt, ersparen hier viel Rätselraten.</p>`,
        },
        {
          id: 'kleber',
          h2: `2. Den passenden Kleber wählen`,
          html: `<table><thead><tr><th>Methode</th><th>Aushärtung</th><th>Stärken</th><th>Schwächen</th></tr></thead><tbody>
<tr><td>Sekundenkleber (dünn oder Gel)</td><td>Sekunden</td><td>Schnell, fest bei passgenauen Fugen; Aktivator beschleunigt</td><td>Spröde, füllt schlecht, weißer Schleier an der Fuge</td></tr>
<tr><td>2K-Epoxid</td><td>5 Min. bis 24 Std. je nach Sorte</td><td>Füllt Spalten, zäh, lässt Zeit zum Ausrichten</td><td>Genaues Mischen nötig, langsamer</td></tr>
<tr><td>Kunststoffschweißen (3D-Stift oder Lötkolben mit Filament)</td><td>Sobald abgekühlt</td><td>Verschmilzt gleiches Material zu einem Stück</td><td>Wulst muss geschliffen werden; Hitze kann dünne Wände verziehen</td></tr>
<tr><td>Lösemittelschweißen (ABS/ASA mit Aceton)</td><td>Minuten</td><td>Verschmilzt die Teile; ABS-Brei füllt Spalten</td><td>Nur ABS und ASA; gut lüften</td></tr>
</tbody></table>
<ul>
<li><strong>PLA:</strong> Sekundenkleber für kleine Teile, Epoxid für große, Schweißen geht gut. Aceton löst PLA nicht.</li>
<li><strong>PETG:</strong> widersteht den meisten Lösemitteln; gut anrauen und mit Epoxid kleben oder schweißen.</li>
<li><strong>ABS und ASA:</strong> Aceton oder ABS-Brei (in Aceton gelöstes ABS) ergibt eine echte Verschweißung.</li>
<li><strong>Resin:</strong> Sekundenkleber oder flüssiges Harz, mit der UV-Lampe gehärtet, das zugleich kleine Spalten füllt.</li>
</ul>`,
        },
        {
          id: 'schweissen',
          h2: `3. Mit Filament schweißen, Schritt für Schritt`,
          html: `<ol>
<li>Verwenden Sie Filament aus demselben Material wie die Teile und eine eigene Lötspitze, denn sie wird mit Kunststoff überzogen.</li>
<li>Heften Sie die Fuge zuerst an einigen Punkten, indem Sie ein kurzes Stück Filament hineinschmelzen.</li>
<li>Führen Sie die Spitze dann an der Naht entlang, drücken Sie Filament hinein und verrühren Sie es mit beiden Kanten, damit der Kunststoff verschmilzt, statt nur aufzuliegen.</li>
<li>Stellen Sie den Lötkolben etwa auf die Drucktemperatur des Materials: Ist er zu heiß, wirft PLA Blasen und dünne Wände verziehen sich. Arbeiten Sie in kurzen Abschnitten und lassen Sie sie abkühlen.</li>
<li>Schweißen Sie wenn möglich von innen; außen genügt dann etwas Spachtel.</li>
<li>Lüften Sie gut, denn geschmolzener Kunststoff gibt Dämpfe ab.</li>
</ol>`,
        },
        {
          id: 'fixieren',
          h2: `4. Fixieren und ausrichten, während es aushärtet`,
          html: `<ul>
<li>Gummibänder, Malerkrepp, Federklemmen oder gedruckte Klemmen: Die <a href="/guides/dowels-vs-magnets.html">Passstifte oder Zapfen</a> richten aus, die Klemme muss nur halten.</li>
<li>Bei großen Teilen Epoxid auf den Großteil der Fläche und ein paar Tropfen Gel-Sekundenkleber nahe den Rändern geben, dann schließen: Der Sekundenkleber greift in Sekunden und hält die Ausrichtung, während das Epoxid aushärtet.</li>
<li>Pressen Sie Epoxid-Fugen nicht zu stark: Wird der ganze Kleber herausgedrückt, hungert die Fuge aus.</li>
<li>Wischen Sie ausgetretenes Epoxid vor dem Aushärten mit Isopropanol ab; ausgehärteter Kleber schleift sich viel schwerer als Kunststoff.</li>
<li>Warten Sie die volle Aushärtezeit laut Packung ab, bevor Sie schleifen.</li>
</ul>`,
        },
        {
          id: 'spachteln',
          h2: `5. Die Naht verspachteln`,
          html: `<table><thead><tr><th>Mittel</th><th>Ideal für</th><th>Hinweis</th></tr></thead><tbody>
<tr><td>Sekundenkleber + Natron</td><td>Kleine Spalten, schnell</td><td>Härtet sofort, schleift sich aber härter als der umgebende Kunststoff</td></tr>
<tr><td>Acryl-Feinspachtel</td><td>Kratzer und Spalten unter 1 mm</td><td>Schrumpft etwas, oft zwei Durchgänge</td></tr>
<tr><td>2K-Polyesterspachtel</td><td>Tiefe Spalten, Formkorrekturen</td><td>Gut schleifbar; nur bei guter Lüftung</td></tr>
<tr><td>Epoxid-Knetmasse</td><td>Kanten und Details neu formen</td><td>Vor dem Aushärten mit Wasser glätten</td></tr>
<tr><td>UV-Harz</td><td>Resin-Drucke</td><td>Härtet unter der UV-Lampe in Sekunden</td></tr>
</tbody></table>
<p>Tragen Sie leicht überstehend auf und schleifen Sie nach dem Aushärten bündig.</p>`,
        },
        {
          id: 'schleifen-lackieren',
          h2: `6. Schleifen, grundieren, lackieren`,
          html: `<ol>
<li>Ebnen Sie den Spachtel mit Körnung 120–180 auf dem Schleifklotz ein, damit ebene Flächen eben bleiben.</li>
<li>Verfeinern Sie mit 240–320.</li>
<li>Sprühen Sie zwei bis drei dünne Schichten Füller.</li>
<li>Schleifen Sie nass mit 400, dann 600: Wasser verhindert, dass PLA warm wird und das Papier zusetzt. Meiden Sie schnelle Rotationswerkzeuge, sie schmelzen PLA.</li>
<li>Wiederholen Sie Füller und Schliff, bis die Naht im Streiflicht verschwunden ist.</li>
<li>Lackieren Sie in dünnen Schichten und versiegeln Sie mit mattem, seidenmattem oder glänzendem Klarlack.</li>
</ol>
<p>Lackieren Sie bei milder Temperatur und trockener Luft, und testen Sie neue Farbe zuerst an einem Probedruck.</p>`,
        },
      ],
      faq: [
        { q: `Welcher Kleber ist am besten für PLA?`, a: `Sekundenkleber für kleine Teile und zum Heften, 2K-Epoxid für große oder belastete Fugen. Schweißen mit PLA-Filament hält am besten, wenn Sie die Wulst nachschleifen.` },
        { q: `Wie klebt man PETG?`, a: `Beide Flächen anrauen, mit Isopropanol entfetten und mit Epoxid kleben. Schweißen mit PETG-Filament funktioniert ebenfalls.` },
        { q: `Wie wird eine Naht unsichtbar?`, a: `Leicht überstehend spachteln, mit dem Schleifklotz plan schleifen, dann Füller und Nassschliff abwechseln, bis im Streiflicht keine Linie mehr zu sehen ist.` },
        { q: `Kann man Resin-Drucke kleben?`, a: `Ja, mit Sekundenkleber oder mit etwas flüssigem Harz, das unter der UV-Lampe aushärtet und dabei zugleich klebt und füllt.` },
      ],
    },
  },
  // ───────────────────────────────────────────────────────────── split-stl-tools-compared
  {
    slug: 'split-stl-tools-compared',
    updated: '2026-10-08',
    cta: 'split',
    related: ['split-stl-bambu-studio', 'split-stl-prusaslicer', 'print-bigger-than-build-plate'],
    printers: [],
    fr: {
      title: `Découper un STL en 2026 : 8 solutions comparées · SplitSTL`,
      desc: `LuBan 3D, Split3r, 3D Splitter, PartFit 3D, slicers, IA, freelances et SplitSTL : comparatif factuel des façons de découper un modèle 3D trop grand en 2026.`,
      h1: `Découper un STL en 2026 : les solutions comparées`,
      lead: `On peut couper un modèle trop grand avec son slicer, un logiciel de bureau, un outil web gratuit, l’IA ou un freelance. Voici un comparatif factuel, établi d’après le site de chaque outil le 8 octobre 2026.`,
      sections: [
        {
          id: 'vue-ensemble',
          h2: `Les solutions en un coup d’œil`,
          html: `<p>Prix et fonctions évoluent : vérifiez sur chaque site avant de choisir. SplitSTL est notre propre outil ; nous avons essayé de décrire les autres équitablement.</p>
<table><thead><tr><th>Outil</th><th>Type</th><th>Modèle de prix</th><th>Points notables</th></tr></thead><tbody>
<tr><td>LuBan 3D</td><td>Logiciel de bureau</td><td>Environ 25 $/mois, 125 $/an ou 625 $ à vie</td><td>Nombreux modes : lithophanie, puzzle, panneaux, relief</td></tr>
<tr><td>Split3r</td><td>Logiciel de bureau</td><td>Licence unique, environ 60–95 €</td><td>Licence perpétuelle, étiquettes 3D</td></tr>
<tr><td>3D Splitter</td><td>Outil web</td><td>Gratuit</td><td>Joints ondulés, calcul local dans le navigateur</td></tr>
<tr><td>PartFit 3D</td><td>Outil web</td><td>Gratuit</td><td>Rien n’est envoyé ; verdict « rentre / ne rentre pas »</td></tr>
<tr><td>PrusaSlicer, Bambu Studio, OrcaSlicer</td><td>Slicers</td><td>Gratuits</td><td>Outil de coupe avec tenons, chevilles et queues d’aronde, une coupe à la fois</td></tr>
<tr><td>3D AI Studio (Hitem3D)</td><td>Web, IA</td><td>Payant en crédits</td><td>Découpe sémantique selon les parties naturelles, assemblages à clipser</td></tr>
<tr><td>Freelances (par ex. Fiverr)</td><td>Service humain</td><td>Prix par projet</td><td>Quelqu’un fait le travail pour vous</td></tr>
<tr><td>SplitSTL</td><td>Application web</td><td>Aperçu et premier export gratuits</td><td>Grille automatique selon l’imprimante, plans de coupe inclinables, chevilles rondes, hexagonales ou en D, tenons, queues d’aronde ou aimants, numéros gravés, plateaux 3MF, guide d’assemblage, réparation GPU, image vers 3D, mode articulations naturelles (Pro)</td></tr>
</tbody></table>`,
        },
        {
          id: 'bureau',
          h2: `Logiciels de bureau : LuBan 3D et Split3r`,
          html: `<p>Les deux s’installent sur votre ordinateur : ils fonctionnent hors ligne et vos fichiers restent chez vous. LuBan 3D est la boîte à outils la plus large du lot, avec des modes au-delà de la simple découpe, en abonnement ou en licence à vie. Split3r se vend en licence perpétuelle unique et ajoute des étiquettes 3D aux pièces.</p>
<p><strong>Le meilleur choix si</strong> vous découpez des modèles chaque semaine, travaillez hors ligne ou préférez une licence qui vous appartient.</p>`,
        },
        {
          id: 'gratuit',
          h2: `Outils web gratuits et votre slicer`,
          html: `<p>3D Splitter et PartFit 3D traitent les fichiers localement dans le navigateur. 3D Splitter coupe avec des joints ondulés qui s’emboîtent ; PartFit 3D vérifie si un modèle tient sur votre imprimante.</p>
<p>L’outil de coupe de votre slicer (PrusaSlicer, Bambu Studio, OrcaSlicer) ajoute tenons, chevilles ou queues d’aronde, mais une coupe à la fois : parfait pour deux ou trois pièces, fastidieux pour vingt. Nos guides couvrent <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> et <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>.</p>
<p><strong>Le meilleur choix si</strong> vous n’avez besoin que d’une coupe, ou voulez seulement savoir si un modèle rentre.</p>`,
        },
        {
          id: 'ia-humain',
          h2: `Découpe par IA et aide humaine`,
          html: `<p>3D AI Studio (Hitem3D) découpe un modèle de façon sémantique, selon ses parties naturelles comme la tête ou les membres, avec des assemblages à clipser ; il se paie en crédits. Des freelances, par exemple sur Fiverr, préparent les fichiers à la main, au prix du projet.</p>
<p><strong>Le meilleur choix si</strong> un personnage doit être coupé selon son anatomie (IA), ou si vous voulez déléguer un travail unique et complexe (freelance).</p>`,
        },
        {
          id: 'splitstl',
          h2: `La place de SplitSTL`,
          html: `<p>L’<a href="/app.html">éditeur SplitSTL</a> tourne dans le navigateur, sans installation. Il importe STL, OBJ, 3MF et GLB, calcule la grille de coupes la plus réduite pour votre imprimante et vous laisse déplacer chaque plan, ou utiliser les coupes intelligentes qui glissent vers les sections les plus fines. Les joints reçoivent chevilles séparées, tenons intégrés ou logements d’aimants, et les numéros de pièces sont gravés. Le ZIP contient un STL par pièce, des plateaux 3MF, un guide d’assemblage illustré et une estimation de filament. La réparation GPU reconstruit les maillages cassés (compte gratuit), et un nouveau mode Pro coupe aux articulations naturelles : cou, bras, socle.</p>
<p>L’aperçu est calculé dans votre navigateur et le premier export est gratuit : vous pouvez comparer sur votre propre modèle.</p>`,
        },
        {
          id: 'choisir',
          h2: `Lequel choisir`,
          html: `<ul>
<li><strong>Une ou deux coupes :</strong> votre slicer.</li>
<li><strong>Travail hors ligne ou licence à vous :</strong> un logiciel de bureau comme Split3r ou LuBan 3D.</li>
<li><strong>Simple vérification, ou joints ondulés gratuits :</strong> PartFit 3D ou 3D Splitter.</li>
<li><strong>Personnages coupés selon l’anatomie :</strong> la découpe sémantique par IA, ou le mode articulations naturelles de SplitSTL.</li>
<li><strong>Beaucoup de pièces avec connecteurs, rien à installer :</strong> SplitSTL.</li>
<li><strong>Un travail unique et complexe à déléguer :</strong> un freelance.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Peut-on découper un STL gratuitement ?`, a: `Oui. L’outil de coupe de votre slicer, 3D Splitter et PartFit 3D sont gratuits, tout comme l’aperçu et le premier export de SplitSTL.` },
        { q: `Faut-il envoyer son modèle en ligne ?`, a: `Pas avec un slicer, un logiciel de bureau, 3D Splitter ou PartFit 3D. SplitSTL calcule l’aperçu dans votre navigateur et n’envoie le fichier qu’à l’export ou pour la réparation GPU.` },
        { q: `Ces prix sont-ils à jour ?`, a: `Ils viennent du site de chaque outil au 8 octobre 2026. Prix et fonctions changent souvent : vérifiez sur le site de l’outil.` },
        { q: `SplitSTL est-il meilleur que l’outil de coupe de mon slicer ?`, a: `Pour une seule coupe, non : le slicer est plus rapide. SplitSTL sert quand il y a beaucoup de pièces, avec connecteurs, numéros, plateaux et guide d’assemblage générés ensemble.` },
      ],
    },
    en: {
      title: `How to Split an STL in 2026: 8 Options Compared · SplitSTL`,
      desc: `LuBan 3D, Split3r, 3D Splitter, PartFit 3D, slicers, AI, freelancers and SplitSTL: a factual comparison of the ways to split an oversized 3D model in 2026.`,
      h1: `How to split an STL in 2026: the options compared`,
      lead: `You can cut an oversized model with your slicer, desktop software, a free web tool, AI or a freelancer. Here is a factual overview based on each tool’s own site on 8 October 2026.`,
      sections: [
        {
          id: 'at-a-glance',
          h2: `The options at a glance`,
          html: `<p>Prices and features change, so check each site before deciding. SplitSTL is our own tool; we have tried to describe the others fairly.</p>
<table><thead><tr><th>Tool</th><th>Type</th><th>Price model</th><th>Notable features</th></tr></thead><tbody>
<tr><td>LuBan 3D</td><td>Desktop software</td><td>About $25/month, $125/year or $625 lifetime</td><td>Many modes: lithophane, puzzle, panels, relief</td></tr>
<tr><td>Split3r</td><td>Desktop software</td><td>One-time licence, about €60–95</td><td>Perpetual licence, 3D labels</td></tr>
<tr><td>3D Splitter</td><td>Web tool</td><td>Free</td><td>Wavy joints, processing local in the browser</td></tr>
<tr><td>PartFit 3D</td><td>Web tool</td><td>Free</td><td>Nothing uploaded; “fits / does not fit” check</td></tr>
<tr><td>PrusaSlicer, Bambu Studio, OrcaSlicer</td><td>Slicers</td><td>Free</td><td>Cut tool with plugs, dowels and dovetails, one cut at a time</td></tr>
<tr><td>3D AI Studio (Hitem3D)</td><td>Web, AI</td><td>Paid in credits</td><td>Semantic splitting along natural parts, snap joints</td></tr>
<tr><td>Freelancers (e.g. Fiverr)</td><td>Human service</td><td>Priced per project</td><td>Someone does the work for you</td></tr>
<tr><td>SplitSTL</td><td>Web app</td><td>Free preview and first export</td><td>Automatic grid sized to the printer, tiltable cut planes, round, hexagonal or D-shaped pins, pegs, dovetails or magnets, engraved numbers, 3MF plates, assembly guide, GPU repair, image to 3D, natural-joint mode (Pro)</td></tr>
</tbody></table>`,
        },
        {
          id: 'desktop',
          h2: `Desktop software: LuBan 3D and Split3r`,
          html: `<p>Both install on your computer, so they work offline and keep files local. LuBan 3D is the broadest toolbox here, with modes beyond plain splitting, sold as a subscription or a lifetime licence. Split3r is a one-time perpetual licence and adds 3D labels to parts.</p>
<p><strong>Better choice when</strong> you split models every week, work offline or prefer a licence you own.</p>`,
        },
        {
          id: 'free-tools',
          h2: `Free web tools and your slicer`,
          html: `<p>3D Splitter and PartFit 3D process files locally in the browser. 3D Splitter cuts with wavy joints that interlock; PartFit 3D checks whether a model fits your printer.</p>
<p>Your slicer’s cut tool (PrusaSlicer, Bambu Studio, OrcaSlicer) adds plugs, dowels or dovetails, but one cut at a time: fine for two or three parts, tedious for twenty. Our guides cover <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> and <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>.</p>
<p><strong>Better choice when</strong> you need a single cut, or only want to know whether a model fits.</p>`,
        },
        {
          id: 'ai-and-humans',
          h2: `AI splitting and human help`,
          html: `<p>3D AI Studio (Hitem3D) splits a model semantically, along natural parts such as the head or limbs, with snap joints, and is paid in credits. Freelancers, for example on Fiverr, prepare files by hand at a per-project price.</p>
<p><strong>Better choice when</strong> a figure must be cut along its anatomy (AI), or you want a complex one-off job done for you (freelancer).</p>`,
        },
        {
          id: 'splitstl',
          h2: `Where SplitSTL fits`,
          html: `<p>The <a href="/app.html">SplitSTL editor</a> runs in the browser with nothing to install. It imports STL, OBJ, 3MF and GLB, picks the smallest grid of cuts for your printer, and lets you move each cut plane or use smart cuts that shift toward thinner sections. Joints get separate pins, integrated pegs or magnet pockets, and part numbers are engraved. The ZIP holds one STL per part, 3MF plates, an illustrated assembly guide and a filament estimate. GPU repair rebuilds broken meshes (free account), and a new Pro mode cuts at natural joints such as the neck, arms or base.</p>
<p>The preview is computed in your browser and the first export is free, so you can compare results on your own model.</p>`,
        },
        {
          id: 'which-one',
          h2: `Which one to pick`,
          html: `<ul>
<li><strong>One or two cuts:</strong> your slicer.</li>
<li><strong>Offline work or a licence you own:</strong> desktop software such as Split3r or LuBan 3D.</li>
<li><strong>Just checking the fit, or free wavy joints:</strong> PartFit 3D or 3D Splitter.</li>
<li><strong>Figures cut along their anatomy:</strong> AI semantic splitting, or SplitSTL’s natural-joint mode.</li>
<li><strong>Many parts with connectors, nothing to install:</strong> SplitSTL.</li>
<li><strong>A complex one-off job to hand over:</strong> a freelancer.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Can I split an STL for free?`, a: `Yes. Your slicer’s cut tool, 3D Splitter and PartFit 3D are free, and so are SplitSTL’s preview and first export.` },
        { q: `Do I have to upload my model?`, a: `Not with a slicer, desktop software, 3D Splitter or PartFit 3D. SplitSTL computes the preview in your browser and only sends the file when you export or use GPU repair.` },
        { q: `Are these prices current?`, a: `They come from each tool’s site on 8 October 2026. Prices and features change often, so check the tool’s own site.` },
        { q: `Is SplitSTL better than my slicer’s cut tool?`, a: `Not for a single cut: the slicer is quicker. SplitSTL is built for many parts at once, with connectors, part numbers, plates and an assembly guide generated together.` },
      ],
    },
    de: {
      title: `STL-Datei teilen: 8 Tools im Vergleich (2026) · SplitSTL`,
      desc: `LuBan 3D, Split3r, 3D Splitter, PartFit 3D, Slicer, KI, Freelancer und SplitSTL: ein sachlicher Vergleich, wie Sie 2026 ein zu großes 3D-Modell teilen.`,
      h1: `STL teilen 2026: Programme und Dienste im Vergleich`,
      lead: `Ein zu großes Modell lässt sich mit dem Slicer, mit Desktop-Software, einem kostenlosen Web-Tool, KI oder einem Freelancer teilen. Hier ein sachlicher Überblick nach den Angaben der Anbieter-Websites vom 8. Oktober 2026.`,
      sections: [
        {
          id: 'ueberblick',
          h2: `Die Optionen auf einen Blick`,
          html: `<p>Preise und Funktionen ändern sich, prüfen Sie deshalb vor der Entscheidung die jeweilige Website. SplitSTL ist unser eigenes Werkzeug; die anderen haben wir so fair wie möglich beschrieben.</p>
<table><thead><tr><th>Werkzeug</th><th>Art</th><th>Preismodell</th><th>Besonderheiten</th></tr></thead><tbody>
<tr><td>LuBan 3D</td><td>Desktop-Software</td><td>Etwa 25 $/Monat, 125 $/Jahr oder 625 $ dauerhaft</td><td>Viele Modi: Lithophanie, Puzzle, Paneele, Relief</td></tr>
<tr><td>Split3r</td><td>Desktop-Software</td><td>Einmalige Lizenz, etwa 60–95 €</td><td>Dauerlizenz, 3D-Beschriftungen</td></tr>
<tr><td>3D Splitter</td><td>Web-Tool</td><td>Kostenlos</td><td>Wellenförmige Fugen, Berechnung lokal im Browser</td></tr>
<tr><td>PartFit 3D</td><td>Web-Tool</td><td>Kostenlos</td><td>Kein Upload; Prüfung „passt / passt nicht“</td></tr>
<tr><td>PrusaSlicer, Bambu Studio, OrcaSlicer</td><td>Slicer</td><td>Kostenlos</td><td>Schnittwerkzeug mit Zapfen, Dübeln und Schwalbenschwanz, ein Schnitt nach dem anderen</td></tr>
<tr><td>3D AI Studio (Hitem3D)</td><td>Web, KI</td><td>Bezahlung in Credits</td><td>Semantische Teilung entlang natürlicher Teile, Steckverbindungen</td></tr>
<tr><td>Freelancer (z. B. Fiverr)</td><td>Dienstleistung</td><td>Preis pro Projekt</td><td>Jemand anderes erledigt die Arbeit</td></tr>
<tr><td>SplitSTL</td><td>Web-App</td><td>Vorschau und erster Export kostenlos</td><td>Automatisches Raster passend zum Drucker, neigbare Schnittebenen, runde, sechskantige oder D-förmige Passstifte, Zapfen, Schwalbenschwänze oder Magnete, gravierte Nummern, 3MF-Platten, Montageanleitung, GPU-Reparatur, Bild zu 3D, Modus für natürliche Gelenke (Pro)</td></tr>
</tbody></table>`,
        },
        {
          id: 'desktop',
          h2: `Desktop-Software: LuBan 3D und Split3r`,
          html: `<p>Beide werden auf dem Rechner installiert, funktionieren also offline, und die Dateien bleiben lokal. LuBan 3D ist der umfangreichste Werkzeugkasten der Liste, mit Modi über das reine Teilen hinaus, im Abo oder als Dauerlizenz. Split3r gibt es als einmalige Dauerlizenz; es versieht Teile mit 3D-Beschriftungen.</p>
<p><strong>Die bessere Wahl, wenn</strong> Sie jede Woche Modelle teilen, offline arbeiten oder lieber eine eigene Lizenz besitzen.</p>`,
        },
        {
          id: 'kostenlos',
          h2: `Kostenlose Web-Tools und Ihr Slicer`,
          html: `<p>3D Splitter und PartFit 3D verarbeiten Dateien lokal im Browser. 3D Splitter schneidet mit ineinandergreifenden Wellenfugen; PartFit 3D prüft, ob ein Modell auf Ihren Drucker passt.</p>
<p>Das Schnittwerkzeug Ihres Slicers (PrusaSlicer, Bambu Studio, OrcaSlicer) setzt Zapfen, Dübel oder Schwalbenschwänze, aber nur einen Schnitt nach dem anderen: gut für zwei, drei Teile, mühsam für zwanzig. Anleitungen gibt es für <a href="/guides/split-stl-bambu-studio.html">Bambu Studio</a>, <a href="/guides/split-stl-prusaslicer.html">PrusaSlicer</a> und <a href="/guides/split-stl-orcaslicer.html">OrcaSlicer</a>.</p>
<p><strong>Die bessere Wahl, wenn</strong> Sie nur einen Schnitt brauchen oder nur wissen wollen, ob ein Modell passt.</p>`,
        },
        {
          id: 'ki-mensch',
          h2: `KI-Teilung und menschliche Hilfe`,
          html: `<p>3D AI Studio (Hitem3D) teilt ein Modell semantisch, entlang natürlicher Teile wie Kopf oder Gliedmaßen, mit Steckverbindungen, bezahlt in Credits. Freelancer, etwa auf Fiverr, bereiten Dateien von Hand zum Projektpreis vor.</p>
<p><strong>Die bessere Wahl, wenn</strong> eine Figur entlang ihrer Anatomie geteilt werden soll (KI) oder Sie einen komplexen Einzelauftrag abgeben möchten (Freelancer).</p>`,
        },
        {
          id: 'splitstl',
          h2: `Wo SplitSTL hineinpasst`,
          html: `<p>Der <a href="/app.html">SplitSTL-Editor</a> läuft im Browser, ohne Installation. Er importiert STL, OBJ, 3MF und GLB, wählt das kleinste Schnittraster für Ihren Drucker und lässt Sie jede Schnittebene verschieben oder intelligente Schnitte nutzen, die zu dünneren Querschnitten wandern. Die Fugen erhalten separate Passstifte, angedruckte Zapfen oder Magnettaschen, und die Teilenummern werden graviert. Das ZIP enthält eine STL pro Teil, 3MF-Druckplatten, eine illustrierte Montageanleitung und eine Filamentschätzung. Die GPU-Reparatur baut beschädigte Netze neu auf (kostenloses Konto), und ein neuer Pro-Modus schneidet an natürlichen Gelenken wie Hals, Armen oder Sockel.</p>
<p>Die Vorschau wird in Ihrem Browser berechnet und der erste Export ist kostenlos: So können Sie die Ergebnisse an Ihrem eigenen Modell vergleichen.</p>`,
        },
        {
          id: 'auswahl',
          h2: `Was passt zu Ihnen`,
          html: `<ul>
<li><strong>Ein oder zwei Schnitte:</strong> Ihr Slicer.</li>
<li><strong>Offline arbeiten oder eine eigene Lizenz:</strong> Desktop-Software wie Split3r oder LuBan 3D.</li>
<li><strong>Nur die Passform prüfen oder kostenlose Wellenfugen:</strong> PartFit 3D oder 3D Splitter.</li>
<li><strong>Figuren entlang der Anatomie teilen:</strong> semantische KI-Teilung oder der Gelenk-Modus von SplitSTL.</li>
<li><strong>Viele Teile mit Verbindern, nichts zu installieren:</strong> SplitSTL.</li>
<li><strong>Komplexer Einzelauftrag zum Abgeben:</strong> ein Freelancer.</li>
</ul>`,
        },
      ],
      faq: [
        { q: `Kann ich eine STL kostenlos teilen?`, a: `Ja. Das Schnittwerkzeug Ihres Slicers, 3D Splitter und PartFit 3D sind kostenlos, ebenso Vorschau und erster Export bei SplitSTL.` },
        { q: `Muss ich mein Modell hochladen?`, a: `Nicht bei Slicern, Desktop-Software, 3D Splitter oder PartFit 3D. SplitSTL berechnet die Vorschau im Browser und sendet die Datei erst beim Export oder für die GPU-Reparatur.` },
        { q: `Sind die Preise aktuell?`, a: `Sie stammen von den Websites der Anbieter am 8. Oktober 2026. Preise und Funktionen ändern sich oft; prüfen Sie die Seite des jeweiligen Werkzeugs.` },
        { q: `Ist SplitSTL besser als das Schnittwerkzeug meines Slicers?`, a: `Für einen einzelnen Schnitt nicht: Der Slicer ist schneller. SplitSTL ist für viele Teile auf einmal gedacht, mit Verbindern, Nummern, Druckplatten und Montageanleitung in einem Durchgang.` },
      ],
    },
  },
];

// Index pages: /guides/ and /printers/ (FR, /en/…, /de/…).
export const GUIDES_HUB = {
  fr: {
    title: `Guides impression 3D : découper, assembler, finir · SplitSTL`,
    desc: `Guides pratiques pour imprimer plus grand que votre plateau : découpe dans le slicer, chevilles et aimants, collage des joints, réparation de maillage, cosplay.`,
    h1: `Guides : imprimer un grand modèle en plusieurs pièces`,
    lead: `Des guides pas à pas pour découper un modèle qui ne tient pas sur votre imprimante, assembler les pièces et faire disparaître les joints.`,
  },
  en: {
    title: `3D Printing Guides: Split, Join and Finish · SplitSTL`,
    desc: `Practical guides for printing models bigger than your build plate: splitting in your slicer, dowels and magnets, gluing seams, mesh repair and cosplay helmets.`,
    h1: `Guides: print big models in parts`,
    lead: `Step-by-step guides for splitting a model that does not fit your printer, joining the parts and making the seams disappear.`,
  },
  de: {
    title: `Anleitungen: große Modelle teilen und verbinden · SplitSTL`,
    desc: `Praxis-Anleitungen, um größer als das Druckbett zu drucken: STL im Slicer teilen, Passstifte und Magnete, Teile kleben, STL reparieren, Cosplay-Helme.`,
    h1: `Anleitungen: große Modelle in Teilen drucken`,
    lead: `Schritt-für-Schritt-Anleitungen, um ein Modell zu teilen, das nicht auf Ihren Drucker passt, die Teile zu verbinden und die Nähte verschwinden zu lassen.`,
  },
};

export const PRINTERS_HUB = {
  fr: {
    title: `Découper un STL pour votre imprimante 3D · SplitSTL`,
    desc: `Volumes d’impression et conseils de découpe pour Bambu Lab, Prusa, Creality, Elegoo, Anycubic, Sovol et Voron : en combien de pièces découper votre modèle.`,
    h1: `Découper un STL pour votre imprimante 3D : choisissez votre modèle`,
    lead: `Chaque page donne le volume d’impression de la machine et des conseils concrets pour découper les modèles trop grands pour elle.`,
  },
  en: {
    title: `Split STL for Your 3D Printer: Pick Your Model · SplitSTL`,
    desc: `Build volumes and splitting tips for Bambu Lab, Prusa, Creality, Elegoo, Anycubic, Sovol and Voron printers: see how many parts your model needs, then split it.`,
    h1: `Split STL for your 3D printer: pick your model`,
    lead: `Each page gives the printer’s build volume and practical tips for splitting models that are too big for it.`,
  },
  de: {
    title: `STL teilen für Ihren 3D-Drucker: Modell wählen · SplitSTL`,
    desc: `Bauraum und Tipps zum Teilen für Drucker von Bambu Lab, Prusa, Creality, Elegoo, Anycubic, Sovol und Voron: So viele Teile braucht Ihr Modell.`,
    h1: `STL teilen für Ihren 3D-Drucker: Wählen Sie Ihr Modell`,
    lead: `Jede Seite nennt den Bauraum des Druckers und gibt praktische Tipps, um Modelle zu teilen, die für ihn zu groß sind.`,
  },
};
