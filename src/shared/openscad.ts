// OpenSCAD customizer: where the self-hosted OpenSCAD WebAssembly build and its fonts live, the sample models, and
// which fonts a model needs. scripts/fetch-openscad-wasm.mjs downloads the files (keep the folders in step with it;
// scripts/test-openscad.ts checks they match).

export const OPENSCAD_VERSION = '2026.12.05';
/** Folder of openscad.js + openscad.wasm (immutable cache: a new build gets a new folder). */
export const OPENSCAD_BASE = `/openscad/${OPENSCAD_VERSION}/`;
export const OPENSCAD_WASM_BYTES = 11065083;
/** Source code of this exact build (GPL: the page links to it). */
export const OPENSCAD_SOURCE = 'https://github.com/openscad/openscad/tree/da3cfdd2f5acc8d66ffa942cfe06aa7e97c811f7';
export const OPENSCAD_FONTS_BASE = '/openscad/liberation-2.1.5/';

/** Our original sample models in public/scad-samples/ (AGPL-3.0-or-later, like the site). */
export const SCAD_SAMPLES = [
  { id: 'box', file: 'storage-box.scad' },
  { id: 'hook', file: 'wall-hook.scad' },
  { id: 'clip', file: 'cable-clip.scad' },
  { id: 'pot', file: 'plant-pot.scad' },
  { id: 'tag', file: 'name-tag.scad' },
  { id: 'bits', file: 'hex-bit-holder.scad' },
] as const;
export type SampleId = (typeof SCAD_SAMPLES)[number]['id'];

const LIB = (f: string) => OPENSCAD_FONTS_BASE + f;
/** Fonts text() can use: the Liberation families (OpenSCAD's defaults) and the display fonts the site already hosts. */
const FONTS: { match: RegExp; files: string[] }[] = [
  { match: /^/, files: [LIB('LiberationSans-Regular.ttf'), LIB('LiberationSans-Bold.ttf')] },
  { match: /Liberation Sans[^"]*(Italic|Oblique)/i, files: [LIB('LiberationSans-Italic.ttf'), LIB('LiberationSans-BoldItalic.ttf')] },
  { match: /Liberation Serif/i, files: [LIB('LiberationSerif-Regular.ttf'), LIB('LiberationSerif-Bold.ttf')] },
  { match: /Liberation Mono/i, files: [LIB('LiberationMono-Regular.ttf'), LIB('LiberationMono-Bold.ttf')] },
  { match: /Archivo Black/i, files: ['/fonts/ArchivoBlack-Regular.ttf'] },
  { match: /Bebas Neue/i, files: ['/fonts/BebasNeue-Regular.ttf'] },
  { match: /Black Ops One/i, files: ['/fonts/BlackOpsOne-Regular.ttf'] },
  { match: /Lobster/i, files: ['/fonts/Lobster-Regular.ttf'] },
  { match: /Pacifico/i, files: ['/fonts/Pacifico-Regular.ttf'] },
];
/** Font families a visitor can name in text(font = "…"). */
export const FONT_FAMILIES = ['Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'Archivo Black', 'Bebas Neue', 'Black Ops One', 'Lobster', 'Pacifico'];

/** URLs of the font files a model needs, from its sources and parameter values (only loaded when it calls text()). */
export function fontFiles(text: string): string[] {
  return FONTS.filter((f) => f.match.test(text)).flatMap((f) => f.files);
}

/** fontconfig set-up: our folder only, a writable cache (avoids fontconfig's "no default config" errors). */
export const FONTS_CONF = '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>/fonts</dir><cachedir>/tmp/fontconfig</cachedir></fontconfig>';
