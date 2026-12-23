# Frontend: file map, shared scripts, service worker, tests

By area: [player.md](player.md), [atlas.md](atlas.md), [atlas-som.md](atlas-som.md), [seo-carregamento.md](seo-carregamento.md).

- **index.html** — Main web app; no build step, served from GitHub Pages or any static CDN
- **js/ui.js** — Shared state (`let`s), data build, filtering, and the `DOMContentLoaded` init/acervo load
- **js/falha-audio.js** — why a track failed (`classifyAudioError()`), the silent retries, the toast, the skip and the report; `ligarFalhasDeAudio(setLoading)` wires it from the init in `ui.js`. Its state stays at the top of `ui.js`
- **js/url-meta.js**, **js/browse.js**, **js/album-view.js**, **js/playback.js** — the rest of the app, split by concern (URL/meta/share, browse panel + shortcuts, the decade select (`#decade-select` beside the search, `renderDecadeSelect(base)`, refilled by every `filterAlbums()`; options read "2010 (12)", counted over what the grid shows without the decade, so they follow the current artist/genre/search/Pegada filter, and decades with no album there are left out. The decade refines that filter instead of replacing it: only clear-all, a year link or a shared playlist drop it, see `resetFacets()`; a decade shows in the select, not in the filter chip) + album/track rendering, playback). Classic scripts loaded after `ui.js`; they share its global scope, so state stays declared at the top of `ui.js`
- **js/util.js** — Pure helpers (`fold`, `parseArtists`, `escapeHtml`, `formatTime`, `PT_COLLATOR`). Classic script, loaded before `ui.js`
- **js/virtual-lists.js** — `VirtualGrid` (albums) and `VirtualList` (browse panel). Artist and saved rows carry a mini-cover (`capa-micro.jpg`, 96 px, ~3 KB against ~25 KB, falling back on `capa-min.jpg`), which makes them taller than genre rows. Genre rows are `<a>` instead of `<button>` (`item.href`, from `genreShareUrl()` in `js/url-meta.js`: `?acervo=&genero=`), so each can be copied or opened in a new tab; a plain click still filters, in place. Classic script; calls `ui.js` globals only at run time
- **js/reporter.js** — error reporting for every page (`index.html`, `radio.html`, `atlas.html`, `3d.html`, loaded first, not deferred; `data-pagina` sets the `[tocador]`/`[radio]`/`[atlas]`/`[3d]` title prefix).
  Catches uncaught errors and rejections and exposes `reportar(categoria, titulo, detalhe, { markdown })`, `descreverErro()` and `trackedFetch()`.
  Code that catches an error and degrades (catalog, genres index, features rejected by the fingerprint, `atlas-artistas`, the atlas payload/catalogs/WebGL/music features, the 3D boot, a track that won't play, 3 failures in a row pausing playback) calls `reportar()` so it becomes a GitHub issue via `POST /report-error`.
  Categories (`js`, `catalogo`, `features`, `reproducao`, `atlas`) become labels in `proxy.js` (`REPORT_CATEGORIAS`).
  Titles must stay stable (no ids or timestamps): the proxy comments on the open issue with the same title. At most 3 reports per category per page load;
  silent for automation (`navigator.webdriver`, headless/bot UAs, an iPhone UA on a non-WebKit engine), so tests mask both (`tests/reporter.spec.js`), and for errors thrown by browser extensions.
  A catalog or genre index that fails on a network error is reported only if the site itself still answers (`relatarSeForNosso()` in `ui.js`).
  It also swaps a `localStorage`/`sessionStorage` that throws (private window, blocked cookies) for an in-memory one, before any other script runs.
  `reproducao` reports carry an `**Audio src:**` line that the proxy HEADs, and it drops the report when the file is fine, isn't on cdn.tocador.cc, or the answer is a 5xx/429/timeout (`veredictoDaFaixa()` in `lib/relato.js`).
  Server side, `script/check-data-integrity.js` (daily, `.github/workflows/data-integrity.yml`) checks features/genres/atlas against the published catalogs and opens or updates a `[dados]` issue (label `dados`)
- **js/radio.js**, **js/3d.js**, **assets/radio.css**, **assets/3d.css** — the code and styles of `radio.html` / `3d.html`, kept out of the HTML so the service worker can cache them
- **js/acervo-format.js** — `decodeAcervo()`: accepts the v1 or v2 payload, always returns the v1 shape. Loaded before `ui.js`, and also by `radio.html` / `3d.html` / `atlas.html`. Also `gunzipText(responseOrBytes)`, the only `.json.gz` decompressor in the app (player, Pegada, radio, 3D, atlas): without `DecompressionStream` (iOS < 16.4, Firefox < 113) it loads **js/fflate-gunzip.js** (fflate's `gunzipSync` only, MIT, ~5 KB, rebuild recipe in its header) once from next to itself; bytes that aren't gzip pass through as text. Never call `DecompressionStream` directly. Tests: `tests/compat.spec.js`. Browser-compat notes: `tasks/done/compat-navegadores-2026-11-02.md`; open items (real devices, `/metrics` reading) in `tasks/plans/compat-aparelhos.md`
- **sw.js** / **manifest.json** — PWA: service worker (network-first for pages, so a page is never older than its scripts; stale-while-revalidate for same-origin assets, keyed with their `?v=<sha>`, and `.json.gz` catalogs; never intercepts cdn.tocador.cc audio/covers so Range requests pass through) + installable app manifest
- **assets/player.css** — Styling
- **assets/capa.jpg** — SVG placeholder cover (data-URI embedded in `ui.js`)
- **Tests in parallel**: `PW_PORT=3457 npx playwright test` gives a run its own static server (default 3456, reused when already up)
- **Tests never touch production**: `playwright.config.js` blocks service workers by default (`page.route()` can't see what sw.js fetches, so a reloaded page loaded the real catalogs; `tests/sw.spec.js` opts back in with `test.use({ serviceWorkers: 'allow' })`), and the webkit project goes through a dead proxy for every non-local host, because WebKit's media loader fetches `<audio>` past `page.route()` (each run used to send ~70 hotlink-refused requests to cdn.tocador.cc). Route any CDN asset a test needs (covers included). Player specs share `gotoWithFixture()` from `tests/helpers.js`

The app fetches the acervo `.json.gz` asynchronously on load, decompresses via native `DecompressionStream`, then renders into a virtual scrolling grid (~30 DOM nodes regardless of library size).

**Untrusted catalog text.** Any `?acervo=<url>` catalog is third-party input. Everything from a
catalog that goes into `innerHTML` must pass through `escapeHtml()` (`js/util.js`); `tests/security.spec.js`
covers it. Prefer `textContent` where no markup is needed.

**Adding a script or stylesheet.** `index.html`, `sw.js` (`SHELL`/`EXTRAS`) and the deploy minify step
(`deploy.yml`) all list files. The uqt/hominiscanidae Pages workflows copy `tocador/js/*.js` and
`tocador/assets/*` by glob, so new files there need no workflow change.

A script added to `index.html` also goes in `SCRIPTS_DO_PLAYER` (`js/ui.js`): a page cached before the deploy lacks its tag, and `garantirScripts()` fetches it (`tests/toca.spec.js` fails if it is missing there, in `sw.js` or in the minify step, and plays a track with each tag removed).

**tocador.cc deploy extras** (`deploy.yml`): JS/CSS are minified in place with esbuild, and `sw.js`'s
`CACHE` literal is rewritten to the commit SHA so each deploy installs a fresh worker and purges old
caches. Neither happens in the uqt/hominiscanidae mirrors, which serve the source as-is.
