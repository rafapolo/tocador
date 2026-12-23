# Common tasks: generating acervos, adding albums, migrating to v2, syncing, proxy (moved from CLAUDE.md)

## Common Tasks

### Generating an acervo (Rust — preferred for large archives)

Title, subtitle, hours are read from `acervo.json` in the music dir; `base_url` from `.env` there. No flags needed.
The generator lists each recording once: folders with the same artist, track titles and per-track
durations collapse into the best-named one (a real release over a "Hominis Canidae #NNN" post, a
`YYYY - Artist - Title` folder over a slug or separator-less one). When no naming rule can tell two
copies apart, list the wrong folder's path in `acervo.json` → `"exclude": [...]`. Each acervo outputs directly into its own repo:

```bash
# uqt → ../uqt repo
./script/generate-albums/target/release/generate-albums \
  /Volumes/EXTRA/bkps/UQT/sambaderaiz \
  ../uqt/data/uqt-albums.json.gz

# hominiscanidae → ../hominiscanidae repo
./script/generate-albums/target/release/generate-albums \
  /Volumes/EXTRA/hominiscanidae/unzips \
  ../hominiscanidae/data/homi-albums.json.gz

# then regenerate the genre index (homi only)
bun script/build-genre-index.js
```

Then commit and push in each repo, and in tocador for `data/homi-genres.json.gz`. CLI flags (`--title`, `--subtitle`, `--base-url`, `--hours`, `--s3-prefix`, `--v2`) override config when passed.
The generator writes no sitemaps: `--sitemap-url`/`--sitemap-out` were removed and now exit with an
error (a leftover `sitemap_url` key in a music dir's `acervo.json` is ignored).

**Sitemaps are built at deploy, never in the archive repos.**
`deploy.yml` downloads both catalogs and runs `script/build-album-pages.js`, which writes a page
per album at `/<alias>/<slug>/`, an `/<alias>/` index linking every album, and `sitemap.xml` →
`sitemap-albums-{uqt,homi}.xml` listing those pages. It runs on push and on a daily cron, so an
archive-only push shows up within a day. This exists because the player renders albums with JS:
Google never indexed any `?acervo=&album=` URL, and link previews (which don't run JS) showed no
cover.

**Artist links.** `?acervo=<alias>&artista=<nome>` is the filter. `#share-artist`, beside the filter chip, copies
`/<alias>/artista/<slug>/` instead: a ~4 KB static page per artist (`artistPage()`, 45 MB for ~11k artists) with the name
and a cover for link previews, `noindex`, that `location.replace()`s to the filter. Not the whole player, which would
double the Pages site. Slugs come from `artistSlugs()` in `js/acervo-format.js`, fed the player's own
`parseArtists()`/`fold()`.

**Genre links.** Each genre has a page at `/<alias>/genero/<slug>/` (`genrePage()`, `genreSlug()` in `js/acervo-format.js`): the player again, with `<html data-genero>` as the filter, its own title/canonical/JSON-LD and up to 120 album links pre-rendered, built from the committed `data/<alias>-album-genres.json.gz`. Indexable and in the sitemap with 3+ albums (`noindex` below that), listed on `/<alias>/`. Genre rows and `#share-artist` link to it; `genrePageFromPath()` reads it, and any state change leaves for `?acervo=&genero=` (`urlWithParams()`). Mirrors keep the query form. Opening any genre link lands on the Gêneros tab with the row selected.

**Album pages are the player.** Each is `index.html` with the album's title, description, cover
`og:image` and JSON-LD swapped into `<head>`, its header and tracklist pre-rendered into
`#album-header`/`#track-list`, root-absolute asset paths, and `<html data-album-pages>`
(`playerTemplate()` checks every cut, so an `index.html` reshuffle fails the build). On tocador.cc
the player keeps `/<alias>/<slug>/` in the address bar with the track as `#tN` — a fragment, so
crawlers never see track changes as redirects — which means any copied URL unfurls with the cover.
The uqt/hominiscanidae Pages mirrors and `?acervo=<url>` catalogs have no album pages and keep
`?album=&t=`; `ui.js` still reads those everywhere, so old links keep working. `index.html` itself
must keep *relative* asset paths because the mirrors serve it from a subdirectory; `ui.js` finds
the app root from its own script URL (`APP_ROOT`). Slugs come from `albumSlugs()` in
`js/acervo-format.js`, shared by the builder and the player, so never slugify anywhere else.

The generated `uqt/`, `homi/` and `sitemap*.xml` are gitignored here.

Add `--v2` to emit the columnar payload instead of v1. Publish the player first — see
the deploy-order note under *v2 (columnar) payload*.

Build first: `cd script/generate-albums && cargo build --release`

### Adding albums without the music volume

`/Volumes/EXTRA/hominiscanidae` is gone: homi's audio exists only in the `indie` bucket. New
posts are staged on the internal disk, pushed to S3 and merged into the published catalog, which
is now the source of truth — a full `generate-albums` run over the whole archive is no longer
possible, so generator naming fixes only reach albums added after them, and `acervo.json`'s
`exclude` list went with the drive (reject duplicates at merge time instead). Run on 2026-10-15
for 28 albums (6679 → 6707).

```bash
export HOMI_DEST=~/homi-staging            # download_all.py, unzip.py, flac_to_mp3.py read it
cd ~/Projetos/hominiscanidae
python3 scripts/scrape/scrape_posts.py --sitemap
python3 -u scripts/download/download_all.py   # only posts not yet "downloaded" in posts.json
python3 scripts/utils/unzip.py --dry-run && python3 scripts/utils/unzip.py

cd ~/Projetos/tocador
./script/generate-albums/target/release/generate-albums ~/homi-staging/unzips /tmp/homi-novos.json.gz \
  --title "Hominis Canidae" --subtitle "HOMINISCANIDAEVERSO DESDE 2009" \
  --base-url https://cdn.tocador.cc/indie --s3-prefix indie/
bun script/merge-acervo.js ../hominiscanidae/data/homi-albums.json.gz /tmp/homi-novos.json.gz --dry-run
# move any rejected folder out of ~/homi-staging/unzips before syncing, or its S3 keys get overwritten
S3_PREFIX=indie/ ARCHIVE_DIR=~/homi-staging/unzips node script/sync-to-bucket.js --dry-run  # only the new files
S3_PREFIX=indie/ ARCHIVE_DIR=~/homi-staging/unzips node script/sync-to-bucket.js
bun script/merge-acervo.js ../hominiscanidae/data/homi-albums.json.gz /tmp/homi-novos.json.gz
ARCHIVE_DIR=~/homi-staging/unzips bun script/resize-cover-images.js --acervo homi --dry-run   # ≈ one per new album
ARCHIVE_DIR=~/homi-staging/unzips bun script/resize-cover-images.js --acervo homi
bun script/build-micro-covers.js --acervo homi --dry-run   # ≈ one per new album
bun script/build-micro-covers.js --acervo homi
```

Then `node script/build-slugs-antigos.js` (an album renamed by the merge keeps its old address as a redirect; commit `data/album-slugs-antigos.json`). Then the audio analysis: `analyze-tracks.py` left the repository on 2026-11-18 and survives only in this clone, `git show 3a551a1:script/analyze-tracks.py`
(branch `worktree-agent-a6690861ecb0bdf08`; don't delete it without saving the script). Run a copy with `--acervo homi --dir ~/homi-staging/unzips --out <repo>/data/features/homi.jsonl`,
then again with `--compact` instead of `--dir` (452 tracks in 3 min on 2026-12-23, same numbers as the old runs). Without it new tracks get no features, genre or `/atlas` point (#672). Then `build-genre-index.js`,
and `bun script/build-features-web.js --acervo homi --out data` — the merged catalog changes the
features fingerprint, so without this the Pegada panel rejects `homi-features.json.gz`.
Then refresh the `/atlas` map: `uv run -q --with umap-learn --with scikit-learn --with scipy --with numpy python script/build-atlas-coords.py` (UMAP, ~5 min, not incremental, the map is redrawn),
`bun script/build-atlas-web.js`, `uv run -q --with umap-learn --with numpy python script/build-artistas-parecidos.py`, then `uv run -q --with matplotlib --with numpy --with pillow python script/build-atlas-og.py`, and commit `data/atlas-faixas.json.gz`, `data/atlas-artistas.json.gz` and `assets/atlas-og.jpg`.
Until then the new tracks have no point on the map.
Publish hominiscanidae first and wait until GitHub Pages serves the new catalog (`deploy.yml` builds
the album pages from it), then push tocador, then run `build-3d-atlas.js --acervo homi`.

Gotchas from the first run: aria2 can leave a `.rar.aria2` next to a truncated archive that still
reports "OK" — `unrar t` every archive before extracting, and re-download a failing one directly.
Homebrew disabled the `rar` cask on 2026-09-01; `unrar` comes from the RARLAB tarball in
`~/.local/bin`. Checking every new track through cdn.tocador.cc trips the proxy's rate limit (429);
verify keys with authenticated S3 `HeadObject` calls instead.

### Migrating an existing acervo to v2

Converts a published `.json.gz` in place, without needing the music volume mounted.
Refuses to write unless the payload decodes back to exactly what went in:

```bash
bun script/convert-acervo-v2.js ../uqt/data/uqt-albums.json.gz
bun script/convert-acervo-v2.js ../hominiscanidae/data/homi-albums.json.gz
```

### Generating an acervo (JS — requires ffprobe)

```bash
brew install ffmpeg   # once
bun script/generate-albums.js
```

### Syncing audio to S3

```bash
bun script/sync-to-bucket.js      # uploads diff (size-based) with 20 workers
bun script/resize-cover-images.js --acervo homi --dry-run  # list what would upload, write nothing
bun script/resize-cover-images.js --acervo homi            # resizes covers to 200px and uploads
bun script/filter-albums-by-s3.js # trims JSON to albums confirmed in S3
```

Requires `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET` in `.env`.

### Running the proxy locally

```bash
bun proxy.js   # listens on :9001
curl -I http://localhost:9001/health
```
