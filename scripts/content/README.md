# Content pages (guides, printer pages)

`scripts/content-pages.mjs` turns the data modules in this folder into static pages in three languages:
FR at `/guides/<slug>.html`, EN at `/en/guides/<slug>.html`, DE at `/de/guides/<slug>.html`
(same for `/printers/`). Edit the data here, then run `npm run content:pages` (the site build runs it too).

## Guide module format (`guides-*.mjs`)

```js
export const GUIDES = [
  {
    slug: 'split-stl-bambu-studio',          // English, kebab-case, same in every language
    updated: '2026-10-08',
    cta: 'split',                            // split | repair | image3d | tools : which call-to-action box to show
    related: ['split-stl-orcaslicer'],       // other guide slugs
    printers: ['bambu-lab-a1-mini'],         // printer page slugs worth linking (optional)
    fr: {
      title: '…',                            // <title>, 50-65 characters, ends with " · SplitSTL"
      desc: '…',                             // meta description, 140-160 characters
      h1: '…',
      lead: '…',                             // 1-2 sentences under the H1 (plain text)
      sections: [{ id: 'kebab-id', h2: '…', html: '<p>…</p>' }],
      faq: [{ q: '…', a: '…' }],             // 3-5 items, plain text answers (they also become FAQPage JSON-LD)
    },
    en: { … same keys … },
    de: { … same keys … },
  },
];
```

Section `html` may use: `<p> <ul> <ol> <li> <strong> <em> <kbd> <table> <thead> <tbody> <tr> <th> <td> <a href="…"> <code>`.
Internal links are written language-neutral (`/app.html`, `/tools/…`, `/guides/<slug>.html`, `/printers/<slug>.html`, `/#pricing`);
the generator rewrites them to `/en/…` and `/de/…`.
