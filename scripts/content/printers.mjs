// Printer pages: build volumes from the makers' specifications (mm, X × Y × Z). `preset` is the editor's printer id
// (src/shared/plan.ts PRINTERS), so "Split for this printer" opens the editor with the right volume.
export const PRINTER_PAGES = [
  { slug: 'bambu-lab-a1-mini', preset: 'bambu-a1mini', brand: 'Bambu Lab', name: 'Bambu Lab A1 mini', short: 'A1 mini', bed: [180, 180, 180], type: 'fdm' },
  { slug: 'bambu-lab-a1', preset: 'bambu-a1', brand: 'Bambu Lab', name: 'Bambu Lab A1', short: 'A1', bed: [256, 256, 256], type: 'fdm' },
  { slug: 'bambu-lab-p1s', preset: 'bambu-p1s', brand: 'Bambu Lab', name: 'Bambu Lab P1S', short: 'P1S', bed: [256, 256, 256], type: 'fdm' },
  { slug: 'bambu-lab-x1-carbon', preset: 'bambu-p1s', brand: 'Bambu Lab', name: 'Bambu Lab X1 Carbon', short: 'X1C', bed: [256, 256, 256], type: 'fdm' },
  { slug: 'bambu-lab-h2d', preset: 'bambu-h2d', brand: 'Bambu Lab', name: 'Bambu Lab H2D', short: 'H2D', bed: [325, 320, 325], type: 'fdm' },
  { slug: 'prusa-mk4s', preset: 'prusa-mk4', brand: 'Prusa', name: 'Original Prusa MK4S', short: 'MK4S', bed: [250, 210, 220], type: 'fdm' },
  { slug: 'prusa-mini', preset: 'prusa-mini', brand: 'Prusa', name: 'Original Prusa MINI+', short: 'MINI+', bed: [180, 180, 180], type: 'fdm' },
  { slug: 'prusa-core-one', preset: 'prusa-core1', brand: 'Prusa', name: 'Prusa CORE One', short: 'CORE One', bed: [250, 220, 270], type: 'fdm' },
  { slug: 'prusa-xl', preset: 'prusa-xl', brand: 'Prusa', name: 'Original Prusa XL', short: 'XL', bed: [360, 360, 360], type: 'fdm' },
  { slug: 'creality-ender-3-v3-se', preset: 'ender3', brand: 'Creality', name: 'Creality Ender-3 V3 SE', short: 'Ender-3 V3 SE', bed: [220, 220, 250], type: 'fdm' },
  { slug: 'creality-k1c', preset: 'k1', brand: 'Creality', name: 'Creality K1C', short: 'K1C', bed: [220, 220, 250], type: 'fdm' },
  { slug: 'creality-k1-max', preset: 'k1max', brand: 'Creality', name: 'Creality K1 Max', short: 'K1 Max', bed: [300, 300, 300], type: 'fdm' },
  { slug: 'creality-k2-plus', preset: 'k2plus', brand: 'Creality', name: 'Creality K2 Plus', short: 'K2 Plus', bed: [350, 350, 350], type: 'fdm' },
  { slug: 'elegoo-neptune-4-pro', preset: 'neptune4', brand: 'Elegoo', name: 'Elegoo Neptune 4 Pro', short: 'Neptune 4 Pro', bed: [225, 225, 265], type: 'fdm' },
  { slug: 'elegoo-centauri-carbon', preset: 'centauri', brand: 'Elegoo', name: 'Elegoo Centauri Carbon', short: 'Centauri Carbon', bed: [256, 256, 256], type: 'fdm' },
  { slug: 'elegoo-saturn-4-ultra', preset: 'saturn4', brand: 'Elegoo', name: 'Elegoo Saturn 4 Ultra', short: 'Saturn 4 Ultra', bed: [218, 123, 220], type: 'resin' },
  { slug: 'elegoo-mars-5-ultra', preset: 'mars5', brand: 'Elegoo', name: 'Elegoo Mars 5 Ultra', short: 'Mars 5 Ultra', bed: [153, 77, 165], type: 'resin' },
  { slug: 'anycubic-kobra-3', preset: 'kobra3', brand: 'Anycubic', name: 'Anycubic Kobra 3', short: 'Kobra 3', bed: [250, 250, 260], type: 'fdm' },
  { slug: 'anycubic-photon-mono-m7-pro', preset: 'photon-m7pro', brand: 'Anycubic', name: 'Anycubic Photon Mono M7 Pro', short: 'Photon Mono M7 Pro', bed: [223, 126, 230], type: 'resin' },
  { slug: 'sovol-sv06', preset: 'sv06', brand: 'Sovol', name: 'Sovol SV06', short: 'SV06', bed: [220, 220, 250], type: 'fdm' },
  { slug: 'voron-2-4-350', preset: 'voron350', brand: 'Voron', name: 'Voron 2.4 (350)', short: 'Voron 2.4', bed: [350, 350, 340], type: 'fdm' },
  { slug: 'flashforge-adventurer-5m', preset: 'ad5m', brand: 'Flashforge', name: 'Flashforge Adventurer 5M', short: 'Adventurer 5M', bed: [220, 220, 220], type: 'fdm' },
];

/** Typical big prints, X × Y × Z in mm, used to show how many parts each printer needs. */
export const EXAMPLES = [
  { key: 'helmet', size: [240, 280, 300] },
  { key: 'vase', size: [250, 250, 500] },
  { key: 'bust', size: [450, 300, 600] },
  { key: 'statue', size: [400, 350, 1000] },
  { key: 'sword', size: [1000, 220, 40] },
  { key: 'sign', size: [800, 500, 15] },
];
