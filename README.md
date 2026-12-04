# SplitSTL

Split 3D models that are too big for your printer into parts that fit the bed, with dowel holes or magnet pockets,
numbered faces, print plates and an assembly guide. Plus a toolbox for 3D printing: lithophanes, photo relief,
Gridfinity bins, logo and text to 3D, STL converter (STEP both ways), split STL by colour, print cost, resin hollowing,
mesh repair, photo scan (photogrammetry) and image to 3D.

The reference instance runs at **https://splitstl.com** (French, English, German). On it, the browser tools are free
and you pay only for what runs on our machine (exports, GPU and server tools); this repository is the code it runs.

This repository is published from the operator's working copy, one commit per release. Issues and pull requests are
welcome: accepted changes are applied there and come back with the next release.

## How it works
- **Privacy first.** Every tool that can run in the browser runs in the browser: the file never leaves the computer.
  Fonts and the relief model are served by the site itself; pages load nothing from third-party hosts.
- **Server tools** (GPU mesh repair, photo scan, image to 3D, HD depth, STEP conversion, upscaling, hollowing) run on the
  operator's own machine, through one GPU queue and one CPU queue (`server/tasks.ts`). On the reference instance this is
  the paid part: the browser tools are free.
- **One split engine** (`src/shared/engine.ts`, manifold-3d WASM) runs both in a browser worker and in Node worker
  threads; grid split or natural-joint split (`natural.ts`), packaging to ZIP + 3MF (`package.ts`).

```
index.html, app.html, tools/*.html   pages (Vite multi-page, prerendered in FR/EN/DE by vite.config.ts)
src/shared/                          split engine, geometry, pricing, formats (shared by browser and server)
src/client/                          editor, viewer (three.js), toolbox scripts, i18n strings
server/                              API (Express 5, bundled to dist-server/ by esbuild)
gpu/, py/                            Python tools (PROGRESS lines + one final JSON line, see runTool in server/tasks.ts)
scripts/                             page generators (tools, guides, printers), tests, launcher
docs/LICENSES.md                     licences of every model and library of the AI chain (check before adding one)
```

## Running your own instance
Requirements: Node 20+, npm. Python 3.11 + CUDA only for the server tools.

```sh
npm install
cp .env.example .env          # then edit it (see below)
npm run build                 # pages + site (dist/) + API (dist-server/)
npm start                     # API on http://localhost:8787, also serves dist/ when it exists
npm run dev                   # development: Vite on :5173 + API with watch
```

Minimal `.env` for a local, free instance: `PAYMENT_MODE=free`, `AUTH_ENABLED=false`, `ADMIN_EMAILS=you@example.com`,
`SELLER_LINE=` (your business line, shown on invoices). Every price, limit and path is an environment variable: see
`server/config.ts` and `.env.example`.

Things that point at the reference instance and that you should change:
- Accounts: `AUTH_ENABLED=false` runs without them. To turn them on, create your own Firebase project and fill the
  `VITE_FIREBASE_*` variables of `.env.example` (read by `src/client/firebase.ts` at build time).
- `firebase.json` (hosting headers and redirects) and `SITE_URL` in `vite.config.ts` (canonical URLs, sitemap).
- `legal.html`, the about pages (`scripts/content/about.mjs`) and the structured data in `scripts/content-pages.ts`
  describe the operator of splitstl.com: replace them with your own legal notice and contact.
- Default paths of the Python tools and models (`E:\SplitSTL\…` in `server/config.ts` and `gpu/*.py`) match the
  reference machine; override them with the environment variables next to each default.

### Server tools
- `gpu/.venv` (PyTorch CUDA): mesh repair, upscaling, HD depth; weights through `gpu/download_models.py`.
- `py/cad` (build123d) and `py/hollow` venvs: parametric parts, STEP conversion, hollowing.
- Photo scan: AliceVision / Meshroom (`SCAN_*` variables).
- Image to 3D (`gpu/image3d.py`) drives ComfyUI with the workflows in `gpu/workflows/` (node allowlist, see
  `docs/LICENSES.md`) and imports a separate engine package that is **not part of this repository**
  (`IMAGE3D_ENGINE_DIR`). Without it the image-to-3D tools report the engine as offline; everything else works.
- `scripts/launch.mjs` (`npm run backend`) runs the API behind a Cloudflare quick tunnel and republishes the tunnel URL.

### Plugins
Other sites can share the API and its GPU queue: `PLUGINS` in `.env` lists ESM bundles that export
`mount(router, host)` (`server/plugins.ts`).

## Tests
```sh
npx tsc --noEmit -p .
npm run test:engine        # split engine, magnets, plates
npm run test:tools         # toolbox geometry: closed solids
node dist-server/scripts/test-natural.mjs     # natural-joint split (after node scripts/build-server.mjs)
```

## Licence
SplitSTL is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public
License, version 3 or (at your option) any later version (full text in `LICENSE`, copyright notice in `NOTICE`). If you run a modified version as a network
service, the AGPL asks you to offer its source to its users.

Third-party models and libraries keep their own licences (`docs/LICENSES.md`); some model licences (for example the
OpenRAIL++ terms of SDXL) carry use restrictions that a public instance must pass on to its users.
