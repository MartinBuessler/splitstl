interface AboutText {
  title: string;
  desc: string;
  h1: string;
  lead: string;
  sections: { id: string; h2: string; html: string }[];
}
export const ABOUT: Record<'fr' | 'en' | 'de', AboutText>;
