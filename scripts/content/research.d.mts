export interface Ref { id: string; sec: string; peer: boolean; authors: string; title: string; venue: string; year: number; url: string; code: string | null; licence: string | null; tool: string | null }
export const REFS: Ref[];
export const SOFTWARE: { name: string; what: string; url: string; licence: string }[];
export const PEER_COUNT: number;
export const SEC_IDS: string[];
type Texts = { title: string; desc: string; h1: string; lead: string; secs: Record<string, { h: string; p: string }>; refsH: string; swH: string; swP: string; dataH: string; dataP: string; licH: string; licP: string; col: Record<string, string>; preprint: string; citeH: string; cite: string; availH: string; avail: string };
export const RESEARCH: Record<'fr' | 'en' | 'de', Texts>;
