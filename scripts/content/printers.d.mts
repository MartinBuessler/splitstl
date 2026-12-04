export interface PrinterPage {
  slug: string;
  preset: string;
  brand: string;
  name: string;
  short: string;
  bed: [number, number, number];
  type: 'fdm' | 'resin';
}
export const PRINTER_PAGES: PrinterPage[];
export const EXAMPLES: { key: string; size: [number, number, number] }[];
