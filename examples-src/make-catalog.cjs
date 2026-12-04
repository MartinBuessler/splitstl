// Builds examples-src/catalog.json (gallery settings) from candidates.json (sources and licences).
const fs = require('fs');
const path = require('path');
process.chdir(path.join(__dirname, '..'));

const cands = JSON.parse(fs.readFileSync('examples-src/candidates.json', 'utf8'));
const pins = (d, depth) => ({ type: 'pins', diameter: d, depth, clearance: 0.15 });
const S = {
  'chair-toad-stool': { axis: 2, mm: 508, printer: 'bambu-a1', connector: pins(8, 12), name: { fr: 'Tabouret tripode (taille réelle)', en: 'Three-legged stool (full size)' } },
  'chair-ladderback-simple': { axis: 2, mm: 900, printer: 'bambu-p1s', connector: pins(8, 12), name: { fr: 'Chaise à barreaux', en: 'Ladder-back chair' } },
  'chair-dining-classic': { axis: 2, mm: 900, printer: 'prusa-mk4', connector: pins(8, 12), yUp: true, name: { fr: 'Chaise de salle à manger', en: 'Dining chair' } },
  'chair-windsor-spindle': { axis: 2, mm: 950, printer: 'bambu-a1', connector: pins(6, 10), yUp: true, name: { fr: 'Chaise à fuseaux', en: 'Spindle-back chair' } },
  'chair-footstool-flatpack': { axis: 0, mm: 500, printer: 'bambu-a1mini', connector: pins(6, 10), name: { fr: 'Marchepied (taille réelle)', en: 'Footstool (full size)' } },
  'furniture-bookshelf-arched': { axis: 2, mm: 860, printer: 'k1max', connector: pins(8, 12), name: { fr: 'Bibliothèque à arche (1:2)', en: 'Arched bookshelf (1:2)' } },
  'furniture-entry-bench': { axis: 0, mm: 610, printer: 'bambu-p1s', connector: pins(8, 12), name: { fr: 'Banc d’entrée avec paniers (1:2)', en: 'Entry bench with baskets (1:2)' } },
  'furniture-puzzle-table': { axis: 0, mm: 575, printer: 'ender3', connector: pins(8, 12), name: { fr: 'Table de puzzle (1:2)', en: 'Puzzle table (1:2)' } },
  'furniture-couch-wood': { axis: 0, mm: 840, printer: 'bambu-a1', connector: pins(6, 10), name: { fr: 'Structure de canapé (1:4)', en: 'Couch frame (1:4)' } },
  'furniture-storage-shelves': { axis: 0, mm: 975, printer: 'prusa-xl', connector: pins(6, 10), name: { fr: 'Étagère de garage (1:5)', en: 'Garage shelving (1:5)' } },
  'large-castle-haunted': { axis: 2, mm: 600, printer: 'bambu-a1mini', connector: pins(6, 10), name: { fr: 'Château hanté de 60 cm', en: '60 cm haunted castle' } },
  'large-vase-spline': { axis: 2, mm: 600, printer: 'bambu-p1s', connector: pins(6, 10), name: { fr: 'Grand vase de 60 cm', en: '60 cm floor vase' } },
  'large-chicken-coop': { axis: 0, mm: 780, printer: 'bambu-a1', connector: pins(6, 10), name: { fr: 'Poulailler (maquette 1:4)', en: 'Chicken coop (1:4 model)' } },
  'large-safari-truck': { axis: 1, mm: 800, printer: 'prusa-mk4', connector: pins(8, 12), yUp: true, name: { fr: 'Jeep de safari de 80 cm', en: '80 cm safari jeep' } },
  'large-sutro-tower': { axis: 2, mm: 1200, printer: 'k1max', connector: pins(6, 10), name: { fr: 'Tour Sutro de 1,2 m', en: '1.2 m Sutro Tower' } },
  'figurine-toy-soldier-officer': { axis: 2, mm: 500, printer: 'bambu-a1mini', connector: pins(6, 10), name: { fr: 'Soldat de plomb géant (50 cm)', en: 'Giant toy soldier (50 cm)' } },
  'figurine-robot-platformer': { axis: 2, mm: 450, printer: 'bambu-a1mini', connector: pins(6, 10), yUp: true, name: { fr: 'Petit robot (45 cm)', en: 'Little robot (45 cm)' } },
  'figurine-clay-elephant': { axis: 2, mm: 500, printer: 'bambu-p1s', connector: pins(8, 12), yUp: true, name: { fr: 'Éléphant (50 cm)', en: 'Elephant (50 cm)' } },
  'figurine-clay-giraffe': { axis: 2, mm: 800, printer: 'bambu-a1', connector: pins(6, 10), yUp: true, name: { fr: 'Girafe (80 cm)', en: 'Giraffe (80 cm)' } },
  'figurine-clay-explorer': { axis: 2, mm: 450, printer: 'bambu-a1mini', connector: pins(6, 10), yUp: true, name: { fr: 'Explorateur (45 cm)', en: 'Explorer (45 cm)' } },
};

const catalog = [];
for (const [id, s] of Object.entries(S)) {
  const c = cands.find((x) => x.id === id);
  if (!c) {
    console.error('missing candidate', id);
    continue;
  }
  const lic = 'licenses/' + path.basename(c.license_file.replace(/\\/g, '/'));
  if (!fs.existsSync(path.join('examples-src', lic))) console.error('missing licence file', lic);
  catalog.push({
    id,
    category: c.category,
    name: s.name,
    source: 'downloads/' + c.file.split(String.fromCharCode(92)).join('/').replace(/^downloads[/]/, ''),
    yUp: !!s.yUp,
    rotation: [0, 0, 0],
    target: { axis: s.axis, mm: s.mm },
    printer: s.printer,
    connector: s.connector,
    labels: true,
    orient: true,
    margin: 5,
    credit: { author: c.author, copyright: c.copyright, source: c.source_repo, sourceFile: c.source_file_url, licenseFile: lic },
  });
}
fs.writeFileSync('examples-src/catalog.json', JSON.stringify(catalog, null, 1));
for (const e of catalog) if (!fs.existsSync(path.join('examples-src', e.source))) console.error('missing source', e.source);
console.log(`${catalog.length} catalog entries written`);
