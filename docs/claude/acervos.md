# Acervos, the JSON format (v1 and v2 payload) and data flow (moved from CLAUDE.md)

## Acervos

Registered in `js/ui.js` → `KNOWN_ACERVOS`. Each entry has only `data` (URL to the `.json.gz`). **`base_url` is never set here** — it must be baked into the `.json.gz` via `--base-url` at generation time and is read from `db.meta.base_url` at load.

| alias | data URL | S3 prefix |
|---|---|---|
| `uqt` | `data/uqt-albums.json.gz` (GitHub raw) | `https://cdn.tocador.cc/uqt` |
| `homi` | `data/homi-albums.json.gz` (GitHub raw) | `https://cdn.tocador.cc/indie` |

Player priority for `base_url`: `db.meta.base_url` → `sessionStorage` → `''`.

External acervos work too: `?acervo=https://example.com/my-archive.json.gz`

## Acervo JSON format

```json
{
  "meta": {
    "title": "Nome do Acervo",
    "subtitle": "Subtítulo opcional",
    "hours": "705",
    "base_url": "https://cdn.tocador.cc/uqt"
  },
  "albums": [
    {
      "title": "Nome do Álbum",
      "artist": "Artista",
      "year": 1975,
      "path": "1975 - Artista - Nome do Álbum",
      "has_cover": true,
      "tracks": [
        { "title": "Faixa", "num": 1, "file": "01 Faixa.mp3", "artists": "Artista", "duration": 214 }
      ]
    }
  ]
}
```

`base_url + "/" + path + "/" + file` → audio URL  
`base_url + "/" + path + "/capa-min.jpg"` → cover URL

### v2 (columnar) payload

Marked by a top-level `"v": 2`. Same data transposed into one array per field, with
every album's tracks flattened into shared arrays and sliced apart via `a.n`:

```json
{
  "meta": { "...": "unchanged" },
  "v": 2,
  "a": { "t": ["título"], "r": ["artista"], "y": [1975], "p": [""], "c": [1], "n": [12] },
  "t": { "t": ["faixa"], "f": [""], "k": [1], "d": [214], "r": [""], "n": [0] }
}
```

Three things are elided and rebuilt on decode:

- `a.p` (path) — empty means it equals `"<year> - <artist> - <title>"`
- `t.f` (file) — empty unless `t.k` is `0`; `1` means `"NN - <title>.mp3"`, `2` means `"NN <title>.mp3"`
- `t.r` (track artist) — empty means "same as the album artist"

**`t.n` = 0 means the source had no track number — not "sequential".** The player
numbers un-numbered tracks by their position *after* deduplicating repeated titles,
so materialising a number at decode time shifts every track that follows a
duplicate (it hit 22 of 2306 uqt albums). `decodeAcervo()` leaves `num` absent for 0.

Measured: **−37% raw bytes** to `JSON.parse` on both acervos; transfer −24% on uqt,
−3% on homi (gzip already collapses repeated keys, so this is mostly a parse win —
the transfer gain comes from artist-sorted album order, which pays off only when an
archive has several albums per artist).

`decodeAcervo()` in `js/acervo-format.js` reads both versions, so v1 files and
third-party acervos keep working with no migration.

**Deploy order matters**: publish the player before publishing a v2 catalog. A
cached older `ui.js` cannot read v2 and will render an empty grid. From this version on the
player fails loudly instead: `decodeAcervo()` throws `UNSUPPORTED_ACERVO_VERSION` for a
payload newer than it knows, and `ui.js` then drops the service-worker caches and reloads once
(`sessionStorage` `tocador-stale-reload`), falling back to a "reload to update" message.

## Data Flow

1. Browser loads `index.html` (or an album page, `/<alias>/<slug>/`, which is the same player) from GitHub Pages
2. `ui.js` reads the acervo from the album-page path or `?acervo=` (alias or direct URL), fetches the `.json.gz`, decompresses, sets `BASE_URL = db.meta.base_url`
3. User clicks album → primes first track (`audio.src`, `audio.load()`) without auto-playing, and the address bar becomes `/<alias>/<slug>/` (track as `#tN`)
4. User presses play → constructs `{BASE_URL}/{encodeURIComponent(path)}/{encodeURIComponent(file)}`
5. Proxy receives request, forwards to S3 with CORS + MIME headers
