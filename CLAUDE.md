# tocador

Shared music player platform — the same player hosts multiple independent archives (acervos). Point it at any compatible `.json.gz` and it plays, with no build step.

The detailed notes live in `docs/claude/`, read on demand (this file is loaded on every turn, so keep it short: add details there, not here).

## Before touching an area, read its doc

| Area | Doc |
|---|---|
| Any file in `js/`, `assets/`, any `.html`, `sw.js`: file map, shared scripts, error reporting, PWA, tests | `docs/claude/frontend.md` (short, start here) |
| Player: queue, gapless, retries, Pegada panel, cover/track conveniences, background playback, sound between tabs | `docs/claude/player.md` |
| `/atlas`: the map, the Grafo view, the guided tour | `docs/claude/atlas.md` |
| `/atlas` generated music and the band (sim) | `docs/claude/atlas-som.md` |
| First load performance; search-facing pages, SEO meta, JSON-LD, `llms.txt` | `docs/claude/seo-carregamento.md` |
| `proxy.js`, `lib/`, nginx, haloy, metrics, anything under `script/` | `docs/claude/backend-scripts.md` |
| Acervo list (`KNOWN_ACERVOS`), `.json.gz` format, **v2 (columnar) payload**, **data flow** | `docs/claude/acervos.md` |
| Generating an acervo (Rust/JS), **adding albums**, migrating to v2, syncing audio to S3, running the proxy, sitemaps | `docs/claude/tarefas.md` |
| Deploying | `docs/claude/deploy.md` |
| Key technical notes (`base_url`, CORS, URL encoding, covers, **S3 bucket policy**, limits, metrics) and **troubleshooting** (404s, NFC/NFD, CORB, 502/503) | `docs/claude/notas-tecnicas.md` |

Code comments that say "see CLAUDE.md, <section>" refer to the section of that name in these docs.

## Rules that apply everywhere

- **Untrusted catalog text**: any `?acervo=<url>` catalog is third-party input. Catalog text going into `innerHTML` must pass through `escapeHtml()` (`js/util.js`, covered by `tests/security.spec.js`); prefer `textContent`.
- **Adding a script or stylesheet**: `index.html`, `sw.js` (`SHELL`/`EXTRAS`) and the minify step in `deploy.yml` all list files; the uqt/hominiscanidae mirrors copy `js/*.js` and `assets/*` by glob.
- **`base_url`** is baked into the `.json.gz` with `--base-url` at generation time, never set in `KNOWN_ACERVOS`.
- **Audio and covers always go through the proxy**, never direct S3 URLs.
- **Never use catalog indexes as identifiers** (the catalog gets reordered): match by path/key hash, slugify only in `js/acervo-format.js`, and decompress only through `gunzipText()`/`decodeAcervo()`, never `DecompressionStream` directly.
- **Tests never touch production**: service workers are blocked by default in `playwright.config.js`. Run a parallel suite on its own port: `PW_PORT=3457 npx playwright test`.
- **Uploads**: always `--dry-run` first.
