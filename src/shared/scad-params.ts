// OpenSCAD Customizer parameters, read from a .scad source the way OpenSCAD itself reads them (its `-o x.param`
// export is the reference: scripts/test-openscad.ts compares the two on the samples and on tricky snippets).
//   - top-level assignments of a literal (number, boolean, string, vector of 1 to 4 numbers), until the first
//     `module` definition; a name assigned twice keeps its first place and its last value;
//   - groups: a block comment `/* [Group name] */`; `/* [Hidden] */` hides what follows; the default group is
//     "Parameters";
//   - caption: a `//` comment starting the line right above the assignment;
//   - widget: a `//` comment after the `;`, on a line that holds only this assignment: `[min:max]`, `[min:step:max]`,
//     `[max]` (slider), `[a, b, c]` or `[0:Label, 1:Label]` (drop-down), a number (step, or the maximum length of a
//     string).
// Also: the literal syntax used to pass values back to OpenSCAD with `-D`, and the include/use paths of a file.

export type ScadValue = number | boolean | string | number[];
export interface ScadOption {
  name: string;
  value: number | string;
}
export interface ScadParam {
  name: string;
  caption?: string;
  group: string;
  initial: ScadValue;
  type: 'number' | 'string' | 'boolean';
  min?: number;
  max?: number;
  step?: number;
  options?: ScadOption[];
  maxLength?: number;
  /** The step came from the file (else OpenSCAD's default of 1). */
  explicitStep?: boolean;
  /** 1-based line of the assignment. */
  line: number;
  /** Offsets of the value's text in the source (to write new defaults back, see bakeValues). */
  at: [number, number];
}

const NUM = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const isNum = (s: string) => NUM.test(s.trim());
const IDENT = /[$A-Za-z_][$A-Za-z0-9_]*/y;

/** Decodes an OpenSCAD string literal's body (escapes \n \t \r \" \\ \xHH \uHHHH \UHHHHHH). */
function unescape(body: string): string {
  return body.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{6}|.)/gs, (_, e: string) => {
    if (e.length > 1) return String.fromCodePoint(parseInt(e.slice(1), 16));
    return e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e;
  });
}

/** A literal value, or undefined for anything OpenSCAD's customizer would not show (expressions, long vectors…). */
export function parseLiteral(text: string): ScadValue | undefined {
  const s = text.trim();
  if (NUM.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  const str = /^"((?:[^"\\]|\\.)*)"$/s.exec(s);
  if (str) return unescape(str[1]);
  const vec = /^\[([^\[\]]*)\]$/s.exec(s);
  if (vec) {
    const items = vec[1].split(',').map((x) => x.trim());
    if (items.length >= 1 && items.length <= 4 && items.every((x) => NUM.test(x))) return items.map(Number);
  }
  return undefined;
}

/** Index after the statement starting at i: its `;` at depth 0, or the `}` closing its block. */
function skipStatement(src: string, i: number): number {
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e + 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (c === '}' && depth <= 0) return i + 1;
    } else if (c === ';' && depth <= 0) return i + 1;
    i++;
  }
  return i;
}

/** The widget comment: sliders, drop-downs, step or maximum length. */
function annotate(p: ScadParam, comment: string): void {
  if (p.type === 'boolean') return;
  const br = /^\[(.*)\]$/s.exec(comment);
  if (!br) {
    if (p.type === 'number' && isNum(comment)) {
      p.step = Number(comment);
      p.explicitStep = true;
    } else if (p.type === 'string' && /^\d+$/.test(comment)) p.maxLength = Number(comment);
    return;
  }
  const inner = br[1];
  if (!inner.includes(',')) {
    const parts = inner.split(':');
    if (parts.length <= 3 && parts.every(isNum)) {
      // A range: only for numbers and vectors (OpenSCAD ignores it on a string).
      if (p.type !== 'number') return;
      const n = parts.map(Number);
      if (n.length === 1) [p.min, p.max, p.step] = [0, n[0], 1];
      else if (n.length === 2) [p.min, p.max, p.step] = [n[0], n[1], 1];
      else [p.min, p.step, p.max] = n;
      p.explicitStep = n.length === 3;
      // Like OpenSCAD: the range grows to hold the initial value.
      const vals = Array.isArray(p.initial) ? p.initial : [p.initial as number];
      p.min = Math.min(p.min!, ...vals);
      p.max = Math.max(p.max!, ...vals);
      return;
    }
  }
  if (Array.isArray(p.initial)) return;
  const options: ScadOption[] = [];
  for (const raw of inner.split(',')) {
    const item = raw.trim();
    if (!item) continue;
    const parts = item.split(':');
    if (parts.length > 2) return;
    let value = parts[0].trim();
    let name = (parts[1] ?? parts[0]).trim();
    if (p.type === 'string') {
      const unq = (s: string) => (s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);
      value = unq(value);
      name = unq(name);
      options.push({ name, value });
    } else {
      if (!isNum(value)) return;
      options.push({ name, value: Number(value) });
    }
  }
  if (!options.length) return;
  // The initial value is always one of the choices.
  if (!options.some((o) => o.value === p.initial)) options.unshift({ name: String(p.initial), value: p.initial as number | string });
  p.options = options;
  delete p.step;
  delete p.explicitStep;
}

/** The Customizer parameters of a .scad source, in file order. */
export function parseScadParams(src: string): ScadParam[] {
  const lines = src.split(/\r?\n/);
  const lineStarts = [0];
  for (let k = 0; k < src.length; k++) if (src[k] === '\n') lineStarts.push(k + 1);
  const lineOf = (pos: number) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const out: ScadParam[] = [];
  let group = 'Parameters';
  let hidden = false;
  let i = 0;
  const ws = (k: number) => {
    while (k < src.length && /\s/.test(src[k])) k++;
    return k;
  };
  while ((i = ws(i)) < src.length) {
    if (src.startsWith('//', i)) {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e + 1;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const e = src.indexOf('*/', i + 2);
      const body = src.slice(i + 2, e < 0 ? src.length : e);
      const g = /^\s*\[([^\]]*)\]\s*$/.exec(body);
      if (g) {
        group = g[1].trim();
        hidden = group === 'Hidden';
      }
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    IDENT.lastIndex = i;
    const id = IDENT.exec(src)?.[0];
    if (!id) {
      i = skipStatement(src, i);
      continue;
    }
    const after = ws(i + id.length);
    if (id === 'module') break;
    if ((id === 'include' || id === 'use') && src[after] === '<') {
      const e = src.indexOf('>', after);
      i = e < 0 ? src.length : e + 1;
      continue;
    }
    if (src[after] !== '=' || src[after + 1] === '=') {
      i = skipStatement(src, i);
      continue;
    }
    const start = i;
    const end = skipStatement(src, after + 1);
    i = end;
    const valueEnd = src[end - 1] === ';' ? end - 1 : end;
    const value = parseLiteral(src.slice(after + 1, valueEnd));
    if (value === undefined) continue;
    const line = lineOf(start);
    const p: ScadParam = {
      name: id,
      group,
      initial: value,
      type: typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'number',
      line: line + 1,
      at: [after + 1, valueEnd],
    };
    if (p.type === 'number' && !Array.isArray(value)) p.step = 1;
    // Caption: a comment line right above (starting the line).
    const above = line > 0 ? lines[line - 1] : '';
    if (above.startsWith('//')) {
      const cap = above.slice(2).replace(/^\s+/, '');
      if (cap) p.caption = cap;
    }
    // Widget: the comment after the `;`, when the line holds only this assignment.
    const endLine = lineOf(end - 1);
    if (endLine === line && /^\s*$/.test(lines[line].slice(0, start - lineStarts[line]))) {
      const rest = lines[line].slice(end - lineStarts[line]).trim();
      if (rest.startsWith('//')) annotate(p, rest.slice(2).trim());
    }
    const k = out.findIndex((q) => q.name === id);
    if (hidden) {
      if (k >= 0) out.splice(k, 1);
    } else if (k >= 0) out[k] = p;
    else out.push(p);
  }
  return out;
}

/** OpenSCAD literal of a value, for `-D name=value`. */
export function scadLiteral(v: ScadValue): string {
  const n = (x: number) => (Number.isFinite(x) ? String(x) : '0');
  if (typeof v === 'number') return n(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `[${v.map(n).join(', ')}]`;
  return '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
}

/** The source with new default values written in place of the old literals (comments and layout kept). */
export function bakeValues(src: string, params: ScadParam[], values: Record<string, ScadValue>): string {
  let out = src;
  for (const p of [...params].sort((a, b) => b.at[0] - a.at[0])) {
    const v = values[p.name];
    if (v === undefined || scadLiteral(v) === scadLiteral(p.initial)) continue;
    const text = out.slice(p.at[0], p.at[1]);
    const lead = /^\s*/.exec(text)![0], trail = /\s*$/.exec(text)![0];
    out = out.slice(0, p.at[0]) + lead + scadLiteral(v) + trail + out.slice(p.at[1]);
  }
  return out;
}

/** Value as OpenSCAD writes it in a JSON parameter set file (always a string). */
export function paramSetValue(v: ScadValue): string {
  return typeof v === 'string' ? v : scadLiteral(v);
}

/** Reads a value of a JSON parameter set back, typed like the parameter; undefined when it doesn't fit. */
export function fromParamSet(p: ScadParam, raw: unknown): ScadValue | undefined {
  if (p.type === 'string') return typeof raw === 'string' ? raw : undefined;
  const s = String(raw).trim();
  if (p.type === 'boolean') return s === 'true' ? true : s === 'false' ? false : undefined;
  const v = parseLiteral(s);
  if (Array.isArray(p.initial)) return Array.isArray(v) && v.length === p.initial.length ? v : undefined;
  return typeof v === 'number' ? v : undefined;
}

/** Source without comments and string contents (for scanning statements). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\]|\\.)*"/g, (m) => (m.startsWith('"') ? '""' : ' '));
}

/** Paths of the `include <…>` and `use <…>` statements. */
export function scadIncludes(src: string): string[] {
  return [...code(src).matchAll(/\b(?:include|use)\s*<([^>]+)>/g)].map((m) => m[1].trim());
}

/** Source without its comments, strings kept (font names are strings; a list of fonts in a comment is not a use). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\]|\\.)*"/g, (m) => (m.startsWith('"') ? m : ' '));
}

/** Does the source call text() (then OpenSCAD needs fonts)? */
export function usesText(src: string): boolean {
  return /\btext\s*\(/.test(code(src));
}

/** Common OpenSCAD libraries that are not bundled here, by the first folder of their include path. */
export const LIBRARIES: Record<string, string> = {
  bosl2: 'BOSL2',
  bosl: 'BOSL',
  mcad: 'MCAD',
  nopscadlib: 'NopSCADlib',
  dotscad: 'dotSCAD',
  'round-anything': 'Round-Anything',
  threads: 'threads.scad',
  'threads.scad': 'threads.scad',
  ub: 'UB.scad',
  'ub.scad': 'UB.scad',
  'scad-utils': 'scad-utils',
  'gridfinity-rebuilt-openscad': 'gridfinity-rebuilt-openscad',
  yapp_box: 'YAPP_Box',
};

/** Name of a known library for an include path (e.g. "BOSL2" for "BOSL2/std.scad"), or null. */
export function libraryOf(path: string): string | null {
  const first = path.replace(/^\.\//, '').split('/')[0].toLowerCase();
  return LIBRARIES[first] ?? null;
}
