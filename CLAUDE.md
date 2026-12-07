# tocador

Shared music player platform — the same player hosts multiple independent archives (acervos). Point it at any compatible `.json.gz` and it plays, with no build step.

## Architecture

### Frontend
- **index.html** — Main web app; no build step, served from GitHub Pages or any static CDN
- **js/ui.js** — Shared state (`let`s), data build, filtering, and the `DOMContentLoaded` init/acervo load
- **js/url-meta.js**, **js/browse.js**, **js/album-view.js**, **js/playback.js** — the rest of the app, split by concern (URL/meta/share, browse panel + shortcuts, the decade select (`#decade-select` beside the search, `renderDecadeSelect(base)`, refilled by every `filterAlbums()`; options read "2010 (12)", counted over what the grid shows without the decade, so they follow the current artist/genre/search/Pegada filter, and decades with no album there are left out. The decade refines that filter instead of replacing it: only clear-all, a year link or a shared playlist drop it, see `resetFacets()`; a decade shows in the select, not in the filter chip) + album/track rendering, playback). Classic scripts loaded after `ui.js`; they share its global scope, so state stays declared at the top of `ui.js`
- **js/explorar.js**, **js/acervo-features.js** — "Pegada" panel (code name Explorar): the "Pegada" tab in `.browse-tabs` (shortcut `E`) swaps `.browse-panel` for `#explorar-panel` (a drawer on mobile) and filters albums by audio features (tempo, danceability, party, happy/sad/relaxed/aggressive, acoustic/electronic, voice): dual-handle sliders over a histogram of the acervo (dashed line = median), chips, a per-feature ✕, and a sticky top line with the live album/track count (follows the drag; the grid itself swaps after a 160 ms pause, and only then is the count announced through the `#explorar-anuncio` live region). When nothing passes, the panel lists which single filter to drop and how many albums that would bring back. Keyboard: arrows step 1, PageUp/PageDown and Shift+arrow step 10, Delete resets the feature; `aria-valuetext` reads "sem limite"/"120 bpm". Collapsed groups persist in `localStorage` (`tocador-explorar-fechados`); the panel search also matches synonyms (`busca` in `EX_GRUPOS`) and group names. On mobile the panel does not focus its search on open (the virtual keyboard would cover the controls) and the handles grow to 26 px (`--ex-thumb`). The features are per track: a track passes when every slider accepts it, an album stays on the grid when at least one of its tracks passes, and its other tracks are listed disabled (`.filtered-out`, `trackFilter` in `ui.js`; skipped by next/previous/shuffle, not clickable), under a `.track-filter-note` line ("N de M faixas passam…", with a "limpar filtro" button) drawn by `renderTrackFilterNote()` in `album-view.js` for both the desktop list and the mobile drawer. Values come from `<acervo>-features.json.gz` (`decodeFeatures()` in `js/acervo-features.js`, built by `script/build-features-web.js` from `data/features/<acervo>.jsonl`; the key fingerprint rejects a catalog that changed after the build). The result goes to the grid as `activeAlbumSet`, a sixth mutually exclusive facet (the grid side of the filter) in `resetFacets()` (picking an artist/search clears it via `explorarReset()`; a decade refines it). The features are fetched from `APP_ROOT/data/` with a `tocador.cc` fallback (mirrors don't copy `data/`); without them the panel says so. `data/resumo-acervo.json` (built by `script/build-resumo-acervo.py`) only feeds the header totals. Tests: `tests/explorar.spec.js` (`tests/fixtures/build-features-mistas.js` makes the mixed-tracks fixture; needs `serviceWorkers: 'block'` for `page.route` to apply)
- **Player extras** — clicking `#player-cover` or (desktop) `#player-title` brings the tracks panel back to the playing album without cutting the audio. `#play-artist` (▶ right of `#share-artist`, shown with an artist filter) plays the albums the grid shows for that artist in grid order, or mixed with shuffle on (`toggleArtistQueue()` in `js/playback.js`, `savedQueueKind = 'artista'` + `savedQueueArtist`; test "L74c"). The filter row wraps `.filter-actions` (chip, share, play) onto a second line as one block only when the search would drop under ~11 rem, and a search narrower than 15 rem hides its album count (container query). `#btn-play-saved` (heart + play in `.library-stats`, desktop only, as that bar is hidden on mobile) plays the active acervo's saved albums in a row, or mixed with shuffle on (`savedQueue`, `toggleSavedQueue()` in `js/playback.js`); playing a track outside the queue leaves the mode (`playTrack()` checks, `savedQueueActive()` looks at the playing album); only opening another album does not, since on a phone that is browsing while the music goes on (owner, 2026-12-07; L73 in `tests/uqt.spec.js`). `.album-generos` (under `#track-list` and `#drawer-track-list`) is a collapsed accordion with the unique genres the audio model saw on the album's tracks; it only fetches the ~1 MB features when opened. A tag opens the browse panel on that genre with its row selected (`abrirGeneroNoBrowse()`, the parent when the tree lacks the sub), and those of the current track turn golden (`syncAlbumGenresTrack()`). `.album-instrumentos` ("Instrumentos detectados", right after it, same features, loaded on open) lists up to 8 instruments the Jamendo model heard on the album's tracks (top-3 per track at ≥ 0.2, ranked by how many tracks have them, pt-BR names from `INSTRUMENTOS_PT`/`instrumentosPt()` in `js/acervo-features.js`, shared with the `/atlas` card), and those of the current track turn golden (`syncAlbumInstrumentosTrack()`). Each accordion's sync only touches its own tags (`.album-generos .album-genero`…), since all of them share the `.album-genero`/`.da-faixa` classes. With four accordions, `.album-header` shrinks (scrolling inside) down to `min(320px, 35vh)` and `#track-list` keeps `min-height: 6rem`, so short windows still show tracks. The header stats (`#stat-hours` as "N dias/horas/min de ♪", `#mobile-stat-albums`, `#mobile-stat-artists`) count what the grid shows: `updateLibraryStats()` in `js/browse.js` runs at the end of every `filterAlbums()` (and when the async genre track filter lands), sums only tracks that pass a per-track filter, titles them "No filtro atual"/"No acervo inteiro", and with no filter shows the whole acervo. `.album-visor` ("Visor do som", **js/player-visor.js**, the first accordion under the tracks, before `.album-generos`, `.album-instrumentos` and `.album-parecidos`, in both places) draws the playing track like the `/atlas` visor (40 log bars + waveform, accent colour, no caption: the track is already in the player), only while open and visible: it reads the `<audio>` through `captureStream()` into an `AnalyserNode`, so the sound still leaves through the element (background playback untouched); the first open switches `#audio` to `crossorigin="anonymous"` and reloads the current track at the same second (`window.__visorRecarregando` keeps the player's error handler out of it; a CORS refusal puts it back and hides the visor). Shown only with an unprefixed `captureStream` (not Safari, not Firefox, whose `mozCaptureStream` mutes the element) and a `BASE_URL` on tocador.cc or the page's origin (third-party acervos may lack CORS). The four accordions share `name` (one open at a time; a `toggle` listener does the same where `name` isn't supported). Test: `tests/player-visor.spec.js`. `.album-parecidos` ("Soa parecido com", under `.album-generos` in both places) lists up to 10 sound neighbours of the album's artists (album artist first, then the track artists) from `data/atlas-artistas.json.gz`; an album none of whose artists is a graph node (fewer than 3 analysed tracks, or no artist) uses its own neighbours from the payload's `albuns` block (`A.vizAlbum(acervo, albumShareId(path))`) (the `/atlas` graph's `viz.som`, decoded by `js/atlas-data.js`, which `index.html` now loads), fetched only when opened: an artist in this acervo filters the grid (`abrirArtistaNoBrowse()`), one only in the other acervo opens `?acervo=<other>&artista=` in a new tab. Its tags light up with the track too (`syncAlbumParecidosTrack()`): the payload's `por_faixa` block holds, per track, a bit mask over the album's candidate pool (the neighbour rows of the graph nodes credited on the album, stored in `p`, or its `albuns` row) marking the 3 whose centroid is closest to that track's embedding; `A.vizFaixa(acervo, albumShareId, n, pos)` returns their node ids and a tag (`data-no`) lights when it is one of them. Aligned to the catalog's own track order (`album.srcTracks`, kept by `buildAlbums()` because the player dedupes tracks), and `n` must equal the catalog's track count or nothing lights. Tests: "header stats and album neighbours" in `tests/uqt.spec.js` (K46f lights per track). The Salvos tab also lists saved albums of the other acervo; their covers come from that acervo's `base_url`, remembered per acervo in `localStorage` `tocador-acervo-bases` whenever a catalog loads (`lembrarBaseDoAcervo()`/`capaSalvoFora()` in `js/browse.js`; a save stores `capa: 0` when the album has none), so an acervo never opened in this browser still shows the placeholder. `#share-saved`, at the bottom of the Salvos tab, shares the active acervo's saved albums as `https://tocador.cc/share-playlist?acervo=<alias>&lista=<ids>`: `share-playlist.html` is a static, `noindex` page holding the fixed link preview (no `og:url` or canonical, which would lose the query) that forwards the query to the player. An id is `albumShareId()` in `js/acervo-format.js`, 5 base62 characters hashed from the NFC path, concatenated without a separator; never use catalog indexes, the catalog gets reordered. `?lista=` is a seventh exclusive facet (`sharedAlbums`, not `activeAlbumSet`, which Pegada clears on its own): the grid shows those albums in link order, the chip reads "Playlist (N)", and `tocador-salvos` is never touched. Opening an album keeps `lista` in the URL, any other facet drops it. While a list is on the grid, `#playlist-bar` ("Playlist compartilhada · N álbuns", ▶ Tocar in link order, ⤮ Aleatório turning shuffle on) is a compact row under the search and hides `#decade-select` (`syncPlaylistBar()` at the end of `filterAlbums()`, `playSharedPlaylist()` in `js/ui.js`), and the continue-listening offer stays away; both play the whole list through `savedQueue` with `savedQueueKind = 'lista'`, which leaves `#btn-play-saved` unpressed. Tests: "shared playlist link" in `tests/uqt.spec.js`, `tests/album-share-id.test.js` (no id collisions in the real catalogs)
- **js/reporter.js** — error reporting for every page (`index.html`, `radio.html`, `atlas.html`, `3d.html`, loaded first, not deferred; `data-pagina` sets the `[tocador]`/`[radio]`/`[atlas]`/`[3d]` title prefix). Catches uncaught errors and rejections and exposes `reportar(categoria, titulo, detalhe, { markdown })`, `descreverErro()` and `trackedFetch()`. Code that catches an error and degrades (catalog, genres index, features rejected by the fingerprint, `atlas-artistas`, the atlas payload/catalogs/WebGL/music features, the 3D boot, a track that won't play, 3 failures in a row pausing playback) calls `reportar()` so it becomes a GitHub issue via `POST /report-error`. Categories (`js`, `catalogo`, `features`, `reproducao`, `atlas`) become labels in `proxy.js` (`REPORT_CATEGORIAS`). Titles must stay stable (no ids or timestamps): the proxy comments on the open issue with the same title. At most 3 reports per category per page load; silent for automation (`navigator.webdriver`, headless/bot UAs), so tests mask both (`tests/reporter.spec.js`). `reproducao` reports carry an `**Audio src:**` line that the proxy HEADs, and it drops the report when the file is fine or isn't on cdn.tocador.cc. Server side, `script/check-data-integrity.js` (daily, `.github/workflows/data-integrity.yml`) checks features/genres/atlas against the published catalogs and opens or updates a `[dados]` issue (label `dados`)
- **Background playback**: `safePlay()` (`js/playback.js`) retries on `visibilitychange` when a hidden page's `play()` was refused (iOS with the screen locked), then asks for a tap. Tests: `tests/retomar.spec.js`
- **Cold S3 reads**: Hetzner's S3 holds ~5% of first reads of a cold object for 3-27 s, both buckets (probed 2026-11-23, #669); later reads are fast, and parallel or repeated reads of a stalled object all wait together. So the next track is touched before it is needed: the radio preloads it in a second `<audio>` (`reserva`, `PROXIMA_S` = 45 s before the end) and swaps on `ended` (gapless; listeners go through `ouvir()`, which ignores the idle element; an iOS `NotAllowedError` on the swap falls back to the old element), and the player does the same: `audio`/`audioReserva` are globals in `ui.js`, `aquecerProxima()` loads `proximaPrevista()` into the spare (shuffle draws ahead into `_shufflePronto`, which `playNext()` plays if still valid), and `playTrack()` swaps through `trocarAudio()` only while the page is visible (hidden, iOS refuses `play()` on the never-started spare after the old one was paused, so the track loads in the playing element inside `ended`) (copies volume/muted/loop/rate, replays `loadedmetadata`/`canplay` for the UI, empties the old one; a non-matching track empties the spare). `id="audio"` moves to the playing element, so `getElementById('audio')` (playback, url-meta, tests) always finds it; `ui.js` listeners go through `ouvirAudio()`, and the visor listens on `document` in the capture phase and re-captures when the element changes (`estado().captaOQueToca`). The spare copies the playing one's `crossOrigin`, so a swap keeps the visor's CORS mode. The radio's `#offline-msg` says why music stopped (server slow vs. no internet; offline it waits for `online`), and the proxy files no issue for a report whose HEAD answers 504 (counted in `today.s3Slow`). "Next"/"previous"/the warm-up follow the album the track belongs to (`albumTocando()`), never `selectedAlbum`: on a phone, tapping another album opens its drawer while the music goes on, and "next" used to jump to the first track of the album on screen (bug since the first commit); with another album on screen `playTrack()` leaves the address alone. Tests: R20-R22 in `tests/radio.spec.js`, "gapless next track" and "next track on a phone" in `tests/ux.spec.js`, the swap in `tests/player-visor.spec.js`
- **Tests in parallel**: `PW_PORT=3457 npx playwright test` gives a run its own static server (default 3456, reused when already up)
- **Tests never touch production**: `playwright.config.js` blocks service workers by default (`page.route()` can't see what sw.js fetches, so a reloaded page loaded the real catalogs; `tests/sw.spec.js` opts back in with `test.use({ serviceWorkers: 'allow' })`), and the webkit project goes through a dead proxy for every non-local host, because WebKit's media loader fetches `<audio>` past `page.route()` (each run used to send ~70 hotlink-refused requests to cdn.tocador.cc). Route any CDN asset a test needs (covers included). Player specs share `gotoWithFixture()` from `tests/helpers.js`
- **Player conveniences** (`tests/ux.spec.js`): a ▶ over each grid cover (`.card-play`, an `aria-hidden` span since nothing interactive may sit inside the card's `<a>`; `playAlbumFromCard()` in `js/ui.js`, pause/play on the playing album, marked `.playing-album`). Playback errors are classified by `classifyAudioError()` (a `fetch` HEAD: offline / 404 / 429 / 403 / server, and HEAD 200 with MediaError 3/4 = a file that won't play); a missing (row gets `.unavailable`) or unplayable file skips, the rest show `showToast(msg, ms, { action: { label, onClick } })` with "Tentar de novo", and `online` resumes. The position is saved per acervo (`tocador-position:<acervo>` = `{file, albumPath, time, updatedAt, dismissed?}`, the old `tocador-position` is migrated) and a visit with no album in the URL offers `.continue-listening` (`offerContinueListening()`; left alone it fades out after 5 s, held while hovered or focused, and is offered again next visit). Shuffle draws from `filteredAlbums` (or the saved queue), album first, skipping the last 50 tracks, and "previous" pops `shuffleHistory` (`pickShuffleTrack()` in `js/playback.js`); turning it on with nothing playing starts a track (it doubles as "surprise me", so there is no separate button). A sort select and a sleep timer/speed menu were tried and removed on 2026-11-02. Sharing past 5 s into a track links the moment: `#tN@s` on album pages, `&seg=s` elsewhere, read by `getSegFromUrl()` and never autoplayed. Left for later: `tasks/plans/ux-proximos.md`
- **First load** (`tests/carregamento.spec.js`, measured 2026-12-07 under simulated slow 4G + 4× CPU): `ui.js` asks for the catalog and genre index the page most likely needs (`sessionStorage` acervo, else `DEFAULT_ACERVO`) before `config.json` answers, and aborts and refetches only if it names others (the mirrors: hominiscanidae pins `acervo`, uqt a `dataUrl`). `index.html` preconnects (`crossorigin`, fetch's pool) to `rafapolo.github.io`, where both catalogs live. Inter and Playfair Display are self-hosted (`assets/{inter,playfair}-latin{,-ext}.woff2`, OFL in `assets/fontes-OFL.txt`, `@font-face` at the top of `player.css`, `font-display: optional` per L53), with no `<link rel=preload>`: at high priority they held `player.css` back ~400 ms of FCP. latin-ext only downloads for characters outside latin, so it is not precached. The genre index (`<acervo>-album-genres.json.gz`, 250 KB for homi) is only asked for once the catalog is in, unless the URL names a genre (`?genero=`, genre pages), which needs it for the first render: sharing the line with the catalog held the grid back ~1.36 s. `aplicarGeneros()` fills `album.genres`/`genreParents` in place when it lands, drops the genre caches, shows the Gêneros tab (`mostrarAbaGeneros()`) and re-filters a genre picked meanwhile. What still costs most is the catalog itself (homi 1.3 MB)
- **js/util.js** — Pure helpers (`fold`, `parseArtists`, `escapeHtml`, `formatTime`, `PT_COLLATOR`). Classic script, loaded before `ui.js`
- **js/virtual-lists.js** — `VirtualGrid` (albums) and `VirtualList` (browse panel). Artist and saved rows carry a mini-cover (`capa-micro.jpg`, 96 px, ~3 KB against ~25 KB, falling back on `capa-min.jpg`), which makes them taller than genre rows. Genre rows are `<a>` instead of `<button>` (`item.href`, from `genreShareUrl()` in `js/url-meta.js`: `?acervo=&genero=`), so each can be copied or opened in a new tab; a plain click still filters, in place. Classic script; calls `ui.js` globals only at run time
- **js/radio.js**, **js/3d.js**, **assets/radio.css**, **assets/3d.css** — the code and styles of `radio.html` / `3d.html`, kept out of the HTML so the service worker can cache them
- **atlas.html**, **js/atlas.js**, **js/atlas-data.js**, **assets/atlas.css**, **assets/atlas-og.jpg** — `/atlas` (GitHub Pages serves `atlas.html` there, like `/3d`): a WebGL 2D map of every uqt + homi track, with zoom/pan (pinch on mobile). Each point is a track placed by UMAP of its audio embedding (map "som") or of its genre labels (map "rotulos"); clicking one opens a card linking to the player. Loads `acervo-format.js`, `util.js`, `atlas-data.js`, `atlas-grafo.js`, `acervo-features.js`, `som-abas.js`, `atlas-receitas.js`, `atlas-som.js`, `atlas.js`, in that order. The payload is `data/atlas-faixas.json.gz` (committed, ~1.4 MB; `decodeAtlas()`/`atlasKeyHash()` in `js/atlas-data.js`), fetched from `APP_ROOT/data/` with a `https://tocador.cc/data/` fallback; the catalogs are the `KNOWN_ACERVOS` URLs. **Points are matched to the catalog by a hash of the track key, never by order**: an ETL that appends or reorders albums (the v2 conversion sorts by artist) keeps the old points, and new tracks have no point until the payload is regenerated. 75 uqt tracks have no point: 74 are 0-byte MP3s already empty in the source backup (four sambas-de-enredo / 1964 albums), one is ~1 s long — see `tasks/uqt-faixas-vazias.md`. They stay in the catalog, listed disabled: **js/faixas-indisponiveis.js** (classic script before `ui.js`/`radio.js`) maps `"<album path>/<file>"` (NFC) → `'vazio'|'truncado'` per acervo; `buildAlbums()` sets `track.indisponivel`, and every "what plays next" decision uses `trackPlayable()` (not a broken file and `trackAllowed()`), so they are never played, clicked, shuffled or counted; the radio never draws them. Remove a line when a good copy is uploaded. `generate-albums` keeps 0-byte MP3s (warns on stderr). Test: "known-broken tracks…" in `tests/ux.spec.js` The service worker caches the page best-effort (`EXTRAS`); deploy minifies `atlas-data.js`/`atlas.js` as classic scripts. Both maps are 3D (`c.somz`/`c.rotulosz` in the payload → `A.posZ[mapa]`; `__atlas.estado()` has `yaw`, `pitch`, `tem3d` for the current map): on desktop, right-drag or Shift + drag rotates the view; on any device the ⟳ toggle (`#zoom-girar`, hidden for a map without z) makes one-finger/left drag orbit instead of pan (pinch still zooms, a still tap still picks), ⌂ (`#zoom-reset`) animates the rotation back to 0, and picking while rotated is a linear projected search (the grid only serves the flat view). A map without z in the payload stays 2D. Zoomed in ≥10× the fit, the dots nearest the screen center get their track titles (`desenharFaixas()`, as many as fit without overlapping; the subgenre labels step aside). A missing `DecompressionStream` or WebGL is reported in `#carregando-status`. On desktop `#zoom` sits top-right just under the bar (`--topo-baixo`, set in `medir()`); on phones it stays bottom-right. The player has an `#btn-atlas` link next to `#btn-shortcuts`
- **js/atlas-grafo.js** — the "Grafo" view of `/atlas` (`#btn-grafo` next to Som/Gêneros, shortcut `G`, `?grafo=1&artista=<nome>`): an SVG of artists linked to their nearest neighbours, by sound on the "som" map and by genre labels on "rotulos". Centered on an artist it shows the 8 neighbours plus 3 of each; with no center, the overview shows every artist in the payload (those with 3+ tracks) on the `#grafo-tudo` canvas, at the UMAP positions precomputed in the payload (`pos`, optional, `filtrarTudo()`/`montarTudo()`/`pintarTudo()`): SVG can't hold thousands of nodes rewritten per frame and the force layout is quadratic. Names are drawn by priority (most tracks first) on a collision grid, so zooming (up to 16×, `ZOOM_TUDO`) reveals more of them; hovering lights a dot's neighbours and clicking one walks to it, with each node of the neighbourhood rising from its own dot. A payload without `pos` falls back to the old SVG overview: top artists per macro-genre widened through their neighbours, sized to the screen. Clicking a node walks to it: one `requestAnimationFrame` loop eases nodes, links, fades and the pan/zoom together (`DURACAO`, none under reduced motion), the clicked dot ends exactly mid-area, nodes on screen seed the next layout so the scene keeps its shape, newcomers grow out of the clicked dot and a click mid-walk starts from where things are. Opacity falls with distance from the center (`OPACIDADE_NO`/`OPACIDADE_ARESTA`; labels fade less, `TEXTO_MIN`), passed to CSS as `--o`/`--t`. With nothing on screen the layout is deterministic. Every click in `/atlas` (track, close, Som/Gêneros, acervo, legend, Grafo, node, Enter in the search) is a history entry through `salvarUrl(true)`; typing only rewrites the current one, and `popstate` runs `aplicarUrl()`. The URL carries everything needed to rebuild the view (`mapa`, `acervo`, `q`, `off`, `grafo`, `artista`, `faixa=<acervo>.<hash>`), and on the map (not the graph) the camera too: `x`, `y` (world center), `z` (zoom over the whole-map fit) and, when rotated, `giro=yaw°,pitch°,pivot x,y,z`, rewritten with `replaceState` once the view settles (`camAtual()`/`cameraDaUrl()`; the whole-map view writes none). At load the URL camera wins over the selection's own framing. A loaded link with both `q` and `faixa` (the track among the hits) frames every hit with the track selected (`enquadrarBuscaCom()`), and any loaded `faixa` arms its preview (`armarPrevia()`): it plays at once if the page already has a user activation, else on the first tap or key that isn't Esc, a shortcut (G/M/T//), typing, or a press on a control or the card. The layout is 3D: dragging rotates the scene around the middle of the graph area (arrow keys too), Shift + drag pans, and the front view is the plain layout, with the perspective fading in over the first degrees of rotation (`projetar()`). A playing preview survives the graph: `abrirGrafo()` keeps `#cartao` open over it (panel bottom-left on desktop, stacked on the card on phones, `reservaBaixo()` keeps nodes clear of both), `irParaFaixas()` flies without selecting, and `recalcular()` won't close the card of a playing track. Leaving a centered graph flies the map to the artist's most central dot and selects it (`irParaArtista()` in `js/atlas.js`). The payload is `data/atlas-artistas.json.gz` (committed, ~500 KB; `decodeArtistas()`/`chaveArtista()` in `js/atlas-data.js`), loaded on first use. Artists match by `chaveArtista()` (no case, accents, punctuation or "part/feat" credit), which must stay in step with `chave()` in `script/build-artistas-parecidos.py`. The `#grafo-painel` reads like `#cartao` (covers load `capa-micro.jpg` first, then `capa-min.jpg`, fading into a held slot; `#grafo-fechar` does what Esc does; `#grafo-parecidos` lists up to 6 on-screen neighbours as buttons, lighting their dot on hover and walking on click, a sliding row on phones; hovering a cover names the album in `#grafo-detalhe`), with every cover of the artist linking to its album in a new tab (`capasDe()` in `js/atlas.js`, from the album artist and the track credits) and `#grafo-ouvir` ("♪ no tocador") opening `?acervo=&artista=` (`urlArtista()`, which keeps the catalog's spelling when `fold()` would otherwise miss it). `#btn-grafo` off goes back to the whole map, Esc to the artist's dot. `#btn-zigue` ("ZigZag", in the Sonificar group, between Sonificar and Simulação) walks by itself, slowly and never jumping far, with a countdown in `#zigue-tempo`: in the graph every 15 s to a random not-yet-visited neighbour of the current artist (its "Soa parecido com", `grafo.vizinhos()`, `passoNoGrafo()`); when every neighbour was seen it steps back through a seen one (not the one it just came from, preferably one with unseen neighbours), so it drifts away slowly (`localStorage` `tocador-atlas-zigue-vistos`). On the map there are no steps and no countdown: it zooms to 8× and drifts continuously in the draw loop (`derivaZigue()`, `ZIGUE_VEL` = 3% of the screen per second, turning at most `ZIGUE_GIRO` rad/s), every 1.2 s re-aiming (`rumoNoMapa()`) at the sector of a ring ahead with the most lit points, minus how much its landing spot overlaps the trail already walked (`zigue.rastro`) and how sharp the turn is; near-empty sectors never count, and a start in the void (a drag, a filter) flies back to the nearest lit point. It pauses while the camera flies or a finger is down and resumes from there; under reduced motion it jumps half a screen every 10 s instead (`saltoNoMapa()`). Switching between map and graph, or the tour, turns it off (`grafo.artistas()`, `__atlas.zigue()`/`zigueAgora()`). `#cartao` shows the estimated instruments above the neighbours (`#cartao-instrumentos`, "Instrumentos · estimativa": the Jamendo model's top-3 from the features' `iw` weights, ≥ 0.2, names in pt-BR via `INSTRUMENTOS`; the features now load on the first card too, `garantirFeatures()`; no Brazilian instruments, see `tasks/plans/instrumentos.md`), lists 4 neighbours ("Soa parecido com") and has the golden `#cartao-progresso` line for the preview; `#cartao-ouvir` ("♪ no tocador") clicked during that track's preview adds `&seg=<s>`, and the player starts the track there (`getSegFromUrl()`/`startPlaybackAt()`, dropped from the URL after load); the player's `.album-atlas` link, right of the heart, opens the map in a new tab (so the audio keeps playing) centered on the album's most central dot (`?de=<acervo>&album=<path>`, 3× the fit, `ZOOM_PONTO`)
- **js/atlas-som.js**, **js/atlas-receitas.js** — the music of `/atlas`, synthesised with Web Audio, no audio file (decisions in `tasks/generative-music-nav.md`). `atlas-receitas.js` is data: 57 genre families with their beat, bass, comp, harmony and scale, and the label → family map. `atlas-som.js` has `criarMotorSom(ac)`, which also runs on an `OfflineAudioContext`, and `criarSomAtlas()`, which decides when it sounds. The engine plays recipes like a band: per-genre microtiming (`GROOVES`), 8-bar A A B A form with fills (`forma`), voice-led chords (`vozear()`), 4-bar motif phrases (`planoFrase()`), Karplus-Strong strings baked into buffers on first use, separate drier/brighter percussion path (`camP`), short and long rooms, tape echo and kick pumping (`EFEITOS`). Tune it by measurement: `script/render-som-atlas.js` + `script/avaliar-som-atlas.py` score each family against its real tracks, and the story is at the end of `docs/ATLAS.md` `regiaoSom()` in `js/atlas.js` feeds it what the camera sees (moving or zooming makes no sound of its own: no wind, no notes at the crosshair, the melody's density ignores speed; only the visible mix and the zoom layers change), through the picking grid; only lit points count, so filters change the music. The visible dots are the score: `leitura` is a 4×16 piano roll of them and `planoFrase()` re-reads it every beat (in the graph, the artists on screen through `grafo.pontosVisiveis()`). Up to 6 families merge into one band in `fundir()`: weighted tempo, one averaged pocket, harmony and bass taking turns by weight, each kit role with one owner, one line sung by all. One clock and one key, changing at phrase starts. `#btn-musica` (labelled "Sonificar", key M) is on by default but stays unpressed and amber (`.espera`) until the `AudioContext` has really run, and also whenever it is on but silent (`pausadoPor()`: asleep after a minute without input, or the context suspended by the system), with the reason in its title; a click then resumes instead of turning it off, because the browser allows no sound before a click or key (the wheel doesn't count); any of them starts it, the button and M included, and it is `disabled` without Web Audio. It stops a preview; a preview starting turns it off (button unpressed, not amber, the stored choice untouched) and pausing or ending the preview turns it back on if it was on; and waits while another tocador tab plays; clicking it then pauses that tab (`calarOutrasAbas()`), and a track starting in another tab silences it again, even one turned on over it. `js/atlas-visor.js` draws `#visor-som` at the bottom middle while it sounds: the engine's own `AnalyserNode` (`som.analisador()`) as 40 log-spaced bars coloured by the families' weights (each family takes the macro colour of the first label it plays), the waveform over them (off under reduced motion), and "family · family — N bpm" underneath; hidden on phones while the card is open. It drags (mouse and touch) and stays where it was dropped (`localStorage` `tocador-atlas-visor`, kept inside the window, double-click puts it back; not in the tour)
- **js/atlas-tour.js**, **docs/TOUR.md** — the 120-second guided tour of `/atlas` (a full minute of it crossing the map, e.g. Batucada → Punk, so the band's changes can be heard): `#btn-tour` ("▶ Tour", key `T`), `?tour=1` or the shareable `/atlas/tour` (`atlas/tour/index.html`, a static page with its own link preview that `location.replace()`s to `/atlas?tour=1`, passing its query along) (`&t=<s>` starts at the scene holding that second; both leave the URL at once). Eight scenes (`cenas()`): opening, Sonificar, mainstream (biggest label), rarities (smallest labels), fusions (labels whose 3×3 neighbourhood on a 40×40 grid of the "som" map is split between two macro-genres), Som ↔ Gêneros plus a 3D turn, the artist graph (overview → most frequent artist near the mainstream label → three clicks through "Soa parecido com" along the walk that crosses the most music families, `grafo.caminho()` via `__atlas.grafoCaminho`, the start picked among the 15 artists most frequent near that label, so the band audibly follows it), close (back on the map, then the view rotates back to the flat front view the tour opened with). The camera never holds still: after 1.5 s without moving it drifts slowly sideways and in until the next flight (`derivar()`, not in the graph or under reduced motion). The camera never pulls back mid-tour (that would drop the bass, beat and melody of `camadasSom()`): the opening dives to the first stop at 8× after 1.2 s on the whole map, the crossing stays at 8× and glides from stop to stop, every other stop is at least 8×, the Som ↔ Gêneros scene flies right after each map click to the biggest label's landmark of that map at 8× (`trocarMapa()` would frame the whole map), and the close leaves the graph through `__atlas.fecharGrafo(8)` (Esc-like, onto the artist's dots). `?tour=1` waits behind `#tour-convite` ("▶ Começar com som") so the click gives the browser the gesture that lets the sonification sound; Esc there dismisses it without starting. In the tour the graph panel is pinned top right, so `reservaBaixo()`/`areaLivre()` in `js/atlas-grafo.js` ignore a top-pinned panel and reserve the caption instead. Places and numbers are counted in the browser from the payload (`calcular()`), never hard-coded. A drawn pointer clicks the real controls (wide screens only; narrow ones wait the same time), a transparent `#tour` layer blocks map input, the soundtrack is the sonification itself (turned on inside the ▶ click if it was off, put back with `querSom(false)` after). The tour writes no history (`__atlas.prenderUrl(true)`) and starts from a clean map (applies an empty URL); Esc / `#tour-sair` re-apply the saved URL through `__atlas.aplicarUrl()` and restore the camera. Uses the `window.__atlas` hooks `dados`, `camera`, `grafoCaminho`, `voar(cx, cy, k, ms, rot)`, `girarVista`, `enquadrarTudo`, `fecharCartao`, `artistaDe`, `abrirGrafo`, `prenderUrl`, `querSom`, `aplicarUrl`, `fecharGrafo`; exposes `window.__atlasTour` (`iniciar`, `parar`, `estado`, `dados`). Tests: `tests/atlas-tour.spec.js`
- **js/atlas-sim.js**, **atlas/sim/index.html**, **docs/musicians-scenarios.md** — "a banda": the sonification played by 3D musicians in a card on the left of the map (`#sim`, 340 px like `#grafo-painel`, under the top bar; full width on phones), with the map still usable behind it, so moving around the map changes the band. three.js 0.186.1 comes from jsdelivr through a dynamic `import()` on first open, so the rest of the atlas stays classic scripts. Opened by `#btn-sim` ("Simulação", last in the Sonificar `.seg` group: Sonificar · ZigZag · Simulação), `?sim=1` or the shareable `/atlas/sim` (a static page that `location.replace()`s to `/atlas?sim=1`); `?sim=1` waits behind `#sim-convite` for the click that lets audio play, like the tour. Each musician is one real voice of the engine: `criarMotorSom()` emits `{ papel, familia, t, vel, timbre }` for every hit/note it schedules (`ouvir()`, a no-op with no listener; `criarSomAtlas().ouvir()`/`agora()`, reached through `__atlas.ouvirBanda`/`agoraSom`/`familia`), and the sim queues them until the speaker plays `t` (`ouvido()`: `getOutputTimestamp()`, else `currentTime − outputLatency`; ~77 ms on Mac speakers, 150+ ms on Bluetooth). An arm rises in the 140 ms before its next note (`preparo`) and strikes on it, and the dancing follows the engine's own beat (`batidaEm(T)`, `__atlas.batidaSom`), not a separate clock. One musician per family × group × instrument (percussion, bass, harmony, melody; at most 8 on stage: when a voice changes instrument the old player walks off and the new one walks on, and on a full stage a new voice replaces whoever has been silent longest, if silent for 1 s, otherwise it waits). Each wears the family's macro colour with a per-family hue shift, holds the instrument of its timbre and sways on the band's bpm. A voice silent for 5 s walks off. The scenery follows the genres (`CENARIOS`: bossa/MPB/reggae → Rio beach, samba → samba circle on the hill, forró → sertão festival, rock → garage, electronic → club, ambient → space, jazz → club, tango/fado/flamenco → tavern, hip hop → street, folk → countryside, classical → theatre; all 57 families mapped). Each scenery weighs by its families' musicians on stage (`pesarCenarios()`): its props rise and fade with that weight, interleaved on one ring, and sky, ground, fog and light are the weighted mix. Arms have shoulder (with twist)/elbow/wrist joints (`junta()`); drummers hold sticks and snap the wrist on the note, get a drum kit (snare, hi-hat, cymbal, kick) once they play kit pieces and hold a pandeiro in hand when they play one. Flute, wind and violin hang from the head and strings from the torso, and the flute/wind/violin/voice arm poses come from inverse kinematics so the hands land on the instrument. String players hold the neck with the left hand and strum over the sound hole (IK per instrument size, `MAOS_CORDA`). Hand percussion is 3D too (`montarMao()`: pandeiro, tamborim, ganzá, agogô, triângulo, cuíca, repique, clave, cowbell, conga, bongô), showing the piece the voice plays most; the surdo leaves when the voice plays no floor drum. Hairstyles follow the genre (`pentear()`: black power, long, dreads, braids, mohawk, bun, fringe, waves, slick; short under a hat). A singer is the star: the camera picks them about half the time and then circles them all the way round (`plano.estrela`). The camera works in 5–8 s shots that glide into each other (`novoPlano()`/`ESTILOS`: orbit, dolly in, pull back, crane, low angle, two-shot, wide, a full circle for the singer), each on a musician not seen in the last two shots, with speed-capped springs (`segue()`). The card drags by its top strip on touch too (vertically, since it is full width there). The card: a collapsible "Instrumentos e gêneros · ao vivo" panel under the stage (`#sim-instrumentos`: live share of each instrument, computed only while open, open state in `localStorage`; then `#sim-legenda`, each family on stage with its % of the last seconds' notes, and the bpm), `#sim-ampliar` beside the ✕ (key F) filling the window with a 12 px margin, not the browser's fullscreen (F, the button or Esc go back; a portrait stage widens the vertical field of view up to 68° and pulls the camera back, `medir()`), and on desktop it drags by its top strip and resizes from the bottom-right corner (position/size in `localStorage` `tocador-atlas-sim-cartao`, double-click the strip to reset). The camera never cuts and never stops: it orbits in an arc in front of the band and glides between musicians (`dirigir()`), giving a newly entered instrument a close look. The camera only frames musicians: the wide shot aims at the middle of who is playing and needs two of them, and an empty stage holds the camera still. Clothes never light up on a note (dark punk/club outfits used to flash). The look aims at false realism: ACES tone mapping with a small exposure flash on a strong cymbal (at most one a second), backlight, an additive light cone over each musician (faded near the camera), dust in the haze (shader-animated), a blob shadow plus a real sun shadow (one 1024 PCF map over the stage, redrawn every other frame; parts under ~9 cm and basic materials cast none), one neutral studio environment map (`ambienteNeutro()`, a 64 px PMREM built once at open, before `compileAsync`: each build costs 5–15 ms of GPU, so it is never rebuilt mid-music; the scenery colour comes from the lights), a shared 128² noise texture as roughness + faint bump on every `material()` (the plastic look), a worn, dirty stage floor (`texturaChao()`, canvas-generated), fake AO darkening indirect light near the ground (`oclusaoPelaAltura()`, no screen pass), and vignette + film grain in CSS. A finish level is decided once at open (`medirAbertura()`: a few synced frames of the empty stage; over `NIVEL_LENTO_MS` = 9 ms the stage drops the environment map and the sun shadow before anything is shown, since removing them later recompiles every shader, a 200–350 ms freeze in software GL; `estado().nivel`, headless tests land on `baixo`). At runtime the ladder first turns the sun shadow off for good without touching the light (casters cleared, map emptied once, never redrawn), then lowers the resolution; it counts real elapsed time, not the 50 ms-capped frame dt. Measured on an M4 with `script/bench-atlas-sim.js` (`__atlasSim.medir()`, GPU timer query; its `--swiftshader` numbers proved unreliable): GPU 2.2 → 2.3–3.3 ms/frame, CPU 3.0 → 3.3–3.5 ms. Performance: shared geometries (`GEO`), materials opaque except while fading (`opacidade()`), no per-frame allocation, and a pixel ratio that adapts to the frame time (2 → 1). The music drives the video, never the reverse: the band never moves the map or changes what plays. While it is open the engine schedules 350 ms ahead instead of 140 (`folga()`, `__atlas.folgaSom`) so a heavy frame can't open a gap in the audio, shaders compile before the first frame (`compileAsync`), rendering is capped at 60 fps, and a visible band keeps the music from sleeping (`__atlas.acordarSom`). Reduced motion: fixed wide shot, no dancing, no prop animation. Esc closes it when focus is inside the card, also while three.js is still loading; outside the card Esc stays the map's. T is blocked while it's open. Closing puts Sonificar back off if it was off. Tests: `tests/atlas-sim.spec.js` (three.js served from `node_modules`, a dev dependency, never the CDN)
- **js/som-abas.js** — `BroadcastChannel('tocador-som')`: `anunciarSom(audio, aoCalar)` (player, radio, atlas preview), `ouvirSomDasAbas()` (atlas) and `calarOutrasAbas()` (the Sonificar click: a `calar` message every `anunciarSom()` obeys and `ouvirSomDasAbas()` ignores). One sound at a time: a tab that starts playing pauses every other tab's `<audio>` (the atlas preview pauses the player and vice versa; `aoCalar` resets the preview's card). Same origin only: other apps and sites can't be detected. Tests: `tests/som-abas.spec.js`
- **js/acervo-format.js** — `decodeAcervo()`: accepts the v1 or v2 payload, always returns the v1 shape. Loaded before `ui.js`, and also by `radio.html` / `3d.html` / `atlas.html`. Also `gunzipText(responseOrBytes)`, the only `.json.gz` decompressor in the app (player, Pegada, radio, 3D, atlas): without `DecompressionStream` (iOS < 16.4, Firefox < 113) it loads **js/fflate-gunzip.js** (fflate's `gunzipSync` only, MIT, ~5 KB, rebuild recipe in its header) once from next to itself; bytes that aren't gzip pass through as text. Never call `DecompressionStream` directly. Tests: `tests/compat.spec.js`. Browser-compat notes: `tasks/done/compat-navegadores-2026-11-02.md`; open items (real devices, `/metrics` reading) in `tasks/plans/compat-aparelhos.md`
- **sw.js** / **manifest.json** — PWA: service worker (network-first for pages, so a page is never older than its scripts; stale-while-revalidate for same-origin assets, keyed with their `?v=<sha>`, and `.json.gz` catalogs; never intercepts cdn.tocador.cc audio/covers so Range requests pass through) + installable app manifest
- **assets/player.css** — Styling
- **assets/capa.jpg** — SVG placeholder cover (data-URI embedded in `ui.js`)

The app fetches the acervo `.json.gz` asynchronously on load, decompresses via native `DecompressionStream`, then renders into a virtual scrolling grid (~30 DOM nodes regardless of library size).

**Untrusted catalog text.** Any `?acervo=<url>` catalog is third-party input. Everything from a
catalog that goes into `innerHTML` must pass through `escapeHtml()` (`js/util.js`); `tests/security.spec.js`
covers it. Prefer `textContent` where no markup is needed.

**Adding a script or stylesheet.** `index.html`, `sw.js` (`SHELL`/`EXTRAS`) and the deploy minify step
(`deploy.yml`) all list files. The uqt/hominiscanidae Pages workflows copy `tocador/js/*.js` and
`tocador/assets/*` by glob, so new files there need no workflow change.

**tocador.cc deploy extras** (`deploy.yml`): JS/CSS are minified in place with esbuild, and `sw.js`'s
`CACHE` literal is rewritten to the commit SHA so each deploy installs a fresh worker and purges old
caches. Neither happens in the uqt/hominiscanidae mirrors, which serve the source as-is.

**Search-facing pages** (home, album pages, sitemaps; written 2026-11-11 from a Search Console review, plan done in `tasks/done/geo-seo-2026-11-11.md`). The home's crawlable text is not in the committed `index.html`: it holds empty `<!--HOME-SEO:TEXTO-->` / `<!--HOME-SEO:LD-->` markers, so album pages (`playerTemplate()` reads `index.html`) and the uqt/hominiscanidae mirrors inherit nothing. `deploy.yml` runs `script/build-home-seo.js` after `build-album-pages.js`, which fills them in the runner's checkout with the "O Tocador é…" text (an `sr-only` `<section id="sobre-tocador">`, links to `/uqt/` and `/homi/`) and the WebSite / Organization / DataCatalog JSON-LD, and writes `llms.txt`. The numbers come from the catalogs the deploy just downloaded (`--catalog alias=file`, `contarCatalogo()`), falling back to `data/resumo-acervo.json`, which goes stale (it said 2,159 uqt albums when the catalog had 2,160). `assets/og.jpg` (1200×630, `script/build-og.py`) is the home's `og:image`; WhatsApp/Facebook/Telegram don't render SVG. `build-album-pages.js`: meta description `Ouça Álbum, de Artista (ano): N faixas, no Acervo X.` (the `<title>` stays `♪ Tocador - …`, and the tab title the player sets stays `♪ Artista · Álbum`: a retitle was tried and dropped on 2026-11-11 by the owner), the album title as the page's single `<h1>` (the app title becomes a `<div>` there), `MusicAlbum` (with `genre`, `duration`, `inLanguage`) + `BreadcrumbList` JSON-LD. A factual "Sobre" paragraph per album and genre page was built and removed the same day (owner decision): no extra visible text on those pages. `--lastmod alias=YYYY-MM-DD` adds `<lastmod>` to the sitemaps; `deploy.yml` passes the date of the last commit that changed each catalog (`gh api`, no lastmod if the call fails; never the build date) and `sitemap-paginas.xml` lists `/`, `/atlas`, `/3d`, `/radio`. **The player must not undo any of this on a static page**: `updateMetaTags()` (`js/url-meta.js`) sets the tab title and then returns early when `<html data-album-pages>` and the canonical already is the album's page (description, og and JSON-LD stay as generated), and `renderAlbumHeader()` (`js/album-view.js`) keeps the `<h1>` there (an `<h2>` elsewhere). An `?acervo=&album=` URL ends up canonical to `/<alias>/<slug>/` once the album opens. Tests: `tests/home-seo.spec.js`, `tests/album-page-head.spec.js`.

### Backend / Infrastructure
- **proxy.js** + **lib/** — Bun reverse proxy on port 9002 (behind nginx on 9001). `lib/s3.js` (SigV4 signing, key handling, bucket routing), `lib/access.js` (client-IP trust, hotlink allowlist, bot policy), `lib/limits.js` (token buckets, concurrency caps, device fingerprint) and `lib/metrics.js` (request counters, upstream health, radio presence, day stats; the old top-level `let` counters live on its exported `state` object) hold the logic; `proxy.js` is routing, the request handler and startup. The Dockerfile copies both, and `deploy-proxy.yml` watches `lib/**`. Uses `Bun.S3Client` (native, no npm deps). CORS, MIME, Range, security hardening (path traversal, hotlink, rate limit, graceful shutdown). Zero production npm dependencies.
- **haloy.yaml** — Deployment config; deploys proxy to `cdn.tocador.cc`. The volume `tocador-capas` holds nginx's image cache (`/var/cache/nginx/images`, `inactive=365d`), so deploys keep it
- **Dockerfile** — Packages proxy.js for haloy deployment on the official `nginx:<version>-alpine` image (Bun's binary copied from `oven/bun`). Not Alpine's nginx package: Alpine 3.22 shipped 1.28.3, open to 25 advisories fixed in 1.30.7 (2026-11-21). Bump the tag when https://nginx.org/en/security_advisories.html lists a fix past it (`tests/nginx-conf.test.js` holds the minimum). `access_log off` in `nginx.conf`, since that image sends it to stdout
- **aquecer-capas.js** — runs in the container 60 s after start and then daily: reads both published catalogs and GETs every `capa-min.jpg`/`capa-micro.jpg` (~20k files, ~440 MB) through nginx on localhost, so covers are served from disk and never wait on the Hetzner S3, where a random cold read took over 4 s ~4% of the time (probe on 2026-11-21; half that day's `[s3-lento]` timeouts were covers). Logs one `[capas] N capas em S s: HIT=… MISS=…` line per pass. `AQUECER_LIMITE`/`AQUECER_ATRASO_MS` for a local test

### Scripts (`script/`)
- **generate-albums.js** — JS version (uses ffprobe); generates `.json.gz` from MP3s in `unzips/`
- **generate-albums/** — Rust version (uses id3 crate, parallel via rayon); preferred for large archives
- **sync-to-bucket.js** — Syncs local audio files to S3 bucket
- **resize-cover-images.js** — Resizes covers to 200px and uploads to S3 (`--acervo uqt|homi`, `--dry-run`)
- **filter-albums-by-s3.js** — Removes albums from the JSON that have no matching S3 folder
- **build-micro-covers.js** — Makes the 96 px `capa-micro.jpg` from each `capa-min.jpg` already in the bucket and uploads the missing ones (`--acervo uqt|homi`, `--dry-run` first). Run after `resize-cover-images.js` on every ETL
- **find-untagged.js** — Lists MP3s missing ID3 tags
- **dedup-albums.js** — Detects duplicate albums by track fingerprint
- **merge-acervo.js** — Appends a partial catalog (generate-albums run on a staging dir holding only new albums) to a published `.json.gz`, rejecting albums whose path, (artist, title, year) or artist + tracklist already exist; keeps the published format and refuses to write unless every old album decodes unchanged and keeps its album-page slug. How albums get added now that homi's audio lives only in S3 (see *Adding albums without the music volume*)
- **fix-track-titles.js** — Renames tracks in a published `.json.gz` from an edits file (`[{path, titles, fonte}]`, one title per track, `null` keeps it), without the music volume; refuses to write if anything but those titles changes (files, numbers, artists, other albums, slugs, format). Used on 2026-11-12 for placeholder titles ("Faixa N"/"Track N") in homi and uqt
- **fix-album-meta.js** — Same idea for an album's `title`, `year` or `has_cover` (`[{path, title?, year?, has_cover?, fonte}]`): the path (S3 prefix, slug) stays even where v2 would derive it from year/artist/title, and nothing else may change. Set `has_cover: true` only with the cover uploaded: `resize-cover-images.js` skips albums the catalog says have none, so run it against the edited catalog before pushing it. Used on 2026-12-07 for underscore titles and the "Gringos de Novembro" year/cover
- **build-slugs-antigos.js** — Album slugs published since 2026-09-17 that no longer exist, each mapped to the album with the same tracklist in today's catalog (`data/album-slugs-antigos.json`, committed, only ever added to), read from the git history of `../uqt` and `../hominiscanidae` (`--dry-run` prints). `build-album-pages.js` writes a redirect page at each old slug (canonical + `meta refresh` 0 + `location.replace` keeping query and `#tN`, `redirectPage()`), following renames of renames and skipping a slug in use again; albums removed on purpose have no successor and stay 404. Search Console showed 65 404s on 2026-12-07 from the 2026-09-27 homi rename of slug folders. Run it after any ETL that renames albums (`fix-album-meta.js`, a regenerated catalog, a dedup), and commit the map. Test: `tests/slugs-antigos.spec.js`
- **convert-acervo-v2.js** — Rewrites a published `.json.gz` from the v1 to the v2 columnar payload, verifying the round-trip before writing
- **build-album-pages.js** — Builds static per-album pages, per-acervo indexes and sitemaps at deploy (see *Generating an acervo*)
- **build-3d-atlas.js** — Packs every album cover into 4096² WebP atlases + `atlas-map.json.gz` for `3d.html` and uploads them (`--acervo uqt|homi`, `--check` to compare the live atlas with the catalog, `--no-upload`). Re-run after every ETL: an album added later has no tile until then (the 3D view falls back to loading its cover individually). Aborts without uploading if any album with a cover ends up without a tile
- **build-atlas-coords.py** — UMAP over `data/features/{uqt,homi}.json.gz` + `.emb.f16` (`analyze-tracks.py --compact`): the 1280-d embedding gives the "som" map, the genre labels the "rotulos" map → `data/features/atlas-coords.json.gz` (gitignored). ~5 min; not incremental, the whole map is redrawn on every run. Each map is a 3D UMAP initialised from its 2D one, so seen from the front it looks like the 2D map; the third coordinate becomes `somz`/`rotulosz` in the payload (`--reuse-som3`/`--reuse-rotulos3` take the cached `data/features/atlas-{som,rotulos}3.npz`)
- **build-atlas-web.js** — Coords + the published catalogs → `data/atlas-faixas.json.gz` (committed), the payload `/atlas` loads; points are keyed by track-key hash
- **build-artistas-parecidos.py** — Per-artist centroid of the audio embedding and of the genre labels, minus the global mean, then the 8 nearest by cosine, plus a 3D UMAP of those vectors per map for the graph's overview (`pos`, only for drawing) → `data/atlas-artistas.json.gz`. Artists with 3+ tracks; compilation labels (`FORA`, `COLETANEA`) are out. Albums no node covers get the neighbours of their tracks' mean in `albuns` (per acervo, `albumShareId()` ids; not drawn). `HOMI_CATALOG`/`UQT_CATALOG` (relative to the repo root) point the build at another catalog copy. Reads the published catalogs through `export-faixas-artistas.js`, so artists are what `parseArtists()` gives the player. `--amostra "Nome" …` prints neighbours and writes nothing. ~1 min. The neighbours don't come from the UMAP, which distorts distances
- **build-atlas-og.py** — Renders the map to `assets/atlas-og.jpg`, the `/atlas` link-preview image
- **build-3d-og.js** — Screenshots the live `/3d` galaxy (Playwright's Chromium, SwiftShader WebGL) with the title overlaid → `assets/3d-og.jpg`, the `/3d` link-preview image (`node script/build-3d-og.js [url]`; counts albums from `../uqt` and `../hominiscanidae`)
- **amostrar-som-real.js**, **perfil-som-real.py**, **ajustar-som-atlas.py** — Per-family profiles from real tracks (read-only S3 Range GETs) and the coordinate search that writes the `AJUSTES` block of `js/atlas-receitas.js`, tuning on one take and validating on another. About an hour for all families
- **render-som-atlas.js**, **avaliar-som-atlas.py** — Render every `/atlas` music family to WAV with the real engine (~7 min, Playwright's Chromium) and score them with the Essentia models against the real tracks' centroids (`--antes` compares with an earlier `nota.json`). Needs `~/.essentia/models` and `data/features/{uqt,homi}.{json.gz,emb.f16}`
- **analyze-tracks.py** — *Removed 2026-11-18 with the branch it lived on; not in this repo.* Was a slim, resumable audio analysis (Essentia + TF, multiprocess). One JSONL line per track in `data/features/<acervo>.jsonl` (gitignored): BPM, key, loudness, genre/instrument/mood top-k, voice/dance/acoustic/happy/sad/relaxed… probabilities, and the 1280-d EffNet embedding, all from a 45 s centre clip. The JSONL *is* the checkpoint: Ctrl-C pauses, rerunning resumes, and rerunning after an ETL only does the new MP3s (key = `<album path>/<file>`, NFC). One progress bar for the whole acervo with ETA. `--acervo homi|uqt`, `--dry-run`, `--limit N`, `--retry-errors`, `--compact` → `.json.gz` + `.emb.f16` for the MCP. ~3 tracks/s on 9 workers (≈5 h homi, ≈2.5 h uqt)
- **build-genre-index.js** — `--acervo homi|uqt` (default homi). For uqt it reads only `data/features/uqt.jsonl` → `data/uqt-genres.json.gz` (committed, served at `https://tocador.cc/data/uqt-genres.json.gz`; without it the player hides the Gêneros tab for uqt). For homi it reads `data/genres/genres.json` (raw Essentia predictions, gitignored, 30 MB; `extract-genres.py` writes it), majority-votes top-3 genre predictions per track → outputs `data/homi-genres.json.gz` (~147 KB, committed here and served at `https://tocador.cc/data/homi-genres.json.gz`; the hominiscanidae repo holds no genre data). It also writes `data/<acervo>-album-genres.json.gz` (`{v: 2, g: [names], a: {path: [index…]}}`, every genre any track has in its top 3, most voted first), which is what the player loads (`KNOWN_ACERVOS[].genres`, `normalizarIndiceGeneros()` in `js/ui.js`, which also reads the old path → winner shape): an album is on the grid of every genre one of its tracks has, the Gêneros tab counts it under each, and the tracks outside the genre are listed disabled (`syncGenreTrackFilter()`). The winner-only `<acervo>-genres.json.gz` is still written for players running an older cached `ui.js`. Test: "um gênero que não venceu no álbum…" in `tests/explorar.spec.js`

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

Then `node script/build-slugs-antigos.js` (an album renamed by the merge keeps its old address as a redirect; commit `data/album-slugs-antigos.json`). Then the audio analysis (unavailable since 2026-11-18: `analyze-tracks.py` and the feature-integrity
scripts were on a branch purged that day, so new tracks get no features, genre or `/atlas` point), `build-genre-index.js`,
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

### Deploying

Automatic: pushing to `main` with changes to `proxy.js`, `package*.json`, `Dockerfile`,
or `haloy.yaml` triggers `.github/workflows/deploy-proxy.yml`, which runs `haloy deploy`
using GitHub-stored secrets and then gates on a real audio fetch through the proxy
(`/health` alone can't be trusted — see Troubleshooting) before calling the run green.
A separate scheduled workflow, `.github/workflows/cdn-health-monitor.yml`, re-checks
every 30 minutes and auto-triggers one redeploy plus a tracking GitHub issue if the CDN
is failing real fetches.

Manual (break-glass fallback only — normal deploys should go through the push above):

```bash
set -a; . .env; set +a; haloy deploy   # requires HALOY_API_TOKEN + AWS creds in .env
```

## Key Technical Notes

- **`base_url` in JSON**: If missing, the player falls back to the `uqt` default — wrong for any other acervo. Always pass `--base-url` when generating.
- **CORS / CORB**: Proxy adds `Access-Control-Allow-Origin: *` to all responses including errors. S3 direct URLs must not be used — always route through the proxy.
- **URL encoding**: Paths and filenames encoded with `encodeURIComponent()` in `ui.js` — not `encodeURI()`, which leaves `#` and `?` alone and cuts "Hominis Canidae #NNN" paths short (a `curl` check built with `encodeURI` reports those covers as 404 when they're fine). Proxy forwards as-is. S3 stores with literal spaces.
- **Cover images**: `capa-min.jpg` at 200px wide (~10 KB). Generated by `resize-cover-images.js`. Missing covers show SVG placeholder (data-URI, zero network requests).
  The generator's `has_cover` and the uploader's `findCover()` share one rule — a cover-named
  image wins, else the largest image, JPEG/PNG/WebP alike (the uploader re-encodes to JPEG); a
  part folder with no image uses its parent's. Keep them in step: when they disagreed, albums
  with `Capa.png` were promised a cover that was never uploaded. The uploader writes each
  acervo to the bucket `S3_BUCKET_MAP` in `haloy.yaml` names (uqt → `sambaraiz`, homi →
  `indie`), not `S3_BUCKET`, and checks both NFC and NFD keys before uploading — see the
  Troubleshooting note on normalization. Always `--dry-run` first; expect tens of uploads.
- **Link-preview bots and covers**: `proxy.js` 403s bot user agents, except Google
  (`goodBotRegex`) and link-preview crawlers (`previewBotRegex`: WhatsApp, Facebook, Telegram,
  Twitter, Slack, Discord…), which may fetch *images only*. The album pages' `og:image` is a
  cover on cdn.tocador.cc; before the exception, shared links showed a picture only when nginx
  happened to hold the cover cached. nginx caches only 200/404 (`proxy_cache_valid`), never
  per-requester 403/429s.
- **Album naming for odd folders** (`generate-albums`): a folder inside another folder
  ("Extras", a disc, uqt's `UQT2011_Artist-Title` wrappers) is named after its parent —
  "<parent title> (<folder>)", or just the parent title when the folder name only repeats it —
  and inherits the parent's year and cover. A URL-slug folder (`lizard-cult-lotico-split-2026`)
  takes title and artist from ID3 (album-artist tag first), year from the slug. With real names,
  the (artist, title, year) duplicate check drops nested copies of top-level albums; a second
  check drops nested copies with the same artist and tracklist. Same-depth albums with equal
  tracklists are kept (reissues, separate posts).
- **Virtual grid**: ~30 DOM nodes always in the grid regardless of library size. `VirtualGrid` uses absolute positioning + `ResizeObserver`.
- **Stream slots**: the 5-per-device / 50-per-IP concurrency caps hold a slot until the response body is sent or the client goes away (`releaseOnEnd()` in `proxy.js`), not just until the headers are out, so a downloader can't open unlimited parallel transfers; a slot that never closes is swept after 5 min by `lib/limits.js`. Pinned in `tests/proxy-contract.test.js` with raw sockets that don't read.
- **Range requests**: Proxy forwards `Range` headers to S3; returns 206 for partial content — required for seek without full download. A range past the end gets 416 with `Content-Range: bytes */<total>` (Hetzner's S3 omits it, so the proxy asks `bytes=0-0`). What each browser's media stack asks for (Safari's `bytes=0-1` probe, `bytes=0-`, `bytes=N-`, HEAD, 416) is pinned in `tests/proxy-contract.test.js`, which, like `tests/proxy-s3-normalization.test.js`, runs the real proxy against the fake S3 in `tests/fixtures/proxy-harness.js`.
- **S3 bucket policy**: Both buckets (`sambaraiz`, `indie`) are private since 2026-09-27 — the proxy signs
  every request, so nothing needs anonymous access. The policy is a single `Deny` on `s3:GetObject` +
  `s3:ListBucket` for `Principal: "*"` with `Condition: {"StringNotEquals": {"aws:username": "p2100630"}}`
  (the owner account). A plain delete of the old public-read policy is *not* enough: objects were
  uploaded with an `AllUsers` READ ACL, which the explicit Deny overrides. Hetzner's Ceph ignores
  `NotPrincipal` (the anonymous read still went through), and `{"Null": {"aws:userid": "true"}}` locks out the owner too —
  don't use either. After a policy change, one RGW node can serve the old policy for a while; check
  with repeated anonymous `curl`s against `hel1.your-objectstorage.com/<bucket>/<key>`, not just one.
  The live policies are versioned in `infra/bucket-policy-{sambaraiz,indie}.json`; re-apply with
  `infra/apply-bucket-policies.sh`.
- **Client IP and nginx limits**: haloy's proxy reaches the container over the Docker bridge, so
  `nginx.conf` takes the client from `X-Forwarded-For` (`set_real_ip_from 172.16.0.0/12` + loopback,
  `real_ip_recursive on`). Before 2026-11-02 every request looked like `172.18.0.1`, which made the
  per-IP limits one limit for everyone. nginx's own audio limits (`limit_req`/`limit_conn`) answer
  429 with CORS and `Retry-After` from `location @limitado`, never a bare 503; the radio backs off on it.
- **Audio hotlink check**: `refererAllowed()` in `proxy.js` serves audio only when Referer (or Origin)
  is one of `ALLOWED_ORIGINS`. A request with *neither* header is refused — browsers always send at
  least the origin for a cross-origin `<audio>`, so a bare request is curl or a scraper. Anything
  fetching audio server-side must set a Referer itself: the deploy/monitor smoke tests pass
  `-e https://tocador.cc/`, and the `/report-error` playability HEAD sets one too — drop it and every
  radio report gets filed as an issue. Covers are exempt. There is no radio bypass (a `?ctx=radio`
  one existed and let anyone skip the check); the radio's hosts are simply on the allowlist.
- **Radio "listening now"**: `radio.html` POSTs `{id}` to `/radio-heartbeat` every ~15s while its `<audio>`
  is actually playing (id is per page-load, generated client-side; `{id, stop:true}` fires once on
  pause/tab-close via `sendBeacon`; `{id, track:true}` is added once per distinct track, deduped
  client-side), and proxy.js ages a listener out after 40s of silence either way. `GET /metrics` is public
  JSON, gated by HTTP Basic Auth where the password is `md5("tocador.cc/metrics")` (username ignored):
  `listeners.now` is the live count (same as the old top-level `radioListeners`), `listeners.peakToday`
  the day's high-water mark. `today.*` resets at local midnight in America/Sao_Paulo (fixed UTC-3, no
  DST since 2019) rather than rolling 24h: `uniqueListeners` (keyed by the same per-load id — a stop
  beacon still counts as "was here" and isn't removed early like it is from `listeners.now`),
  `listeningHours` (estimated from heartbeat tick count × 15s, not an exact watch-time log),
  `tracksPlayed` (from `track:true` beacons), `requests` (every HTTP request the proxy served today,
  all endpoints), `sent_MB` (response bytes sent today, audio + covers), `plays` and `topTracks` (the 15 most started tracks today, `[{path, plays}]`, from player, radio and atlas alike: an audio GET whose range starts at byte 0, counted once per device per track per 30 min so Safari's `bytes=0-1` probe and seeks back to 0 don't inflate it; paths only, NFC, `markPlay()` in `lib/metrics.js`, tests in `tests/metrics-top.test.js`). (nginx caches only `.gz` and images, never audio, so every audio request reaches the proxy.) `today.refused` counts audio the proxy refused, per browser family (`uaFamily()`, `markRefused()`): `rateLimit` (its 429s) and `hotlink` (403s for a missing/foreign Referer, e.g. `chromecast`, `airplay`); nginx's own `limit_req`/`limit_conn` on audio are per raw IP and answer 503 before the proxy, so they aren't in it. Both
  endpoints are reachable at `cdn.tocador.cc` because nginx's catch-all `location /` forwards everything
  to the app; there's no separate internal-only port for them despite `proxy.js`'s comments about port
  9002 not being exposed — that's true of the raw port, not of what nginx proxies through it.

## Troubleshooting

**404 on audio/covers**: Check S3 path — `{prefix}/{album.path}/{file}`. Sync may be incomplete.

**Accented filenames 404 (and only accented ones)**: Unicode normalization mismatch.
macOS writes decomposed names (NFD) and most other sources compose them (NFC); those
are different byte sequences, so S3 sees two different keys. The buckets are *not*
uniform — `sambaraiz/uqt` is mostly NFD, `indie/indie` is mostly NFC, and each holds a
handful of keys in the other form. `proxy.js` therefore must not normalize the incoming
path to any single form: `signedPassthrough()` tries the key exactly as requested, then
falls back to NFC and NFD only on a 404 (see `keyCandidates()`). A blanket
`.normalize('NFC')` at the door was live from 2026-05-28 to 2026-08-21 and silently
404'd **50.9% of the uqt catalog** (14,676 of 28,817 tracks, touching 2,199 of 2,306
albums) while leaving homi untouched — which is why it went unnoticed for months. Tell
this apart from a missing sync by listing the prefix: if the key is *in* the bucket but
the CDN 404s it, it's normalization, not a gap. Do **not** "fix" it by re-uploading.

**One track "not playable" (MediaError 4), file fine when checked later**: S3 stalled on that object. The
signed fetch only waits `S3_HEADERS_TIMEOUT_MS` (4 s) for headers, retries once, then answers 504 with CORS
(`[s3-lento]` in the logs, `today.s3Slow` in `/metrics`; it doesn't touch the `/health` fail streak). Before
2026-11-20 it waited forever, Bun's 10 s `idleTimeout` dropped the socket and nginx sent its own bare 502
(#646–#657). Only the headers are timed: an abort after them would cut long tracks on slow connections
(`tests/proxy-s3-lento.test.js`). Right after an ETL the service worker can serve the old catalog with the new
features; the Pegada panel then checks the catalog on the network and asks for a reload instead of reporting.

**CORB errors in browser**: Proxy must be running and `base_url` must point to the proxy, not directly to S3.

**Wrong `base_url`**: Regenerate the `.json.gz` with `--base-url`. Do not set it in `KNOWN_ACERVOS`.

**App shows no albums**: Check browser console for fetch errors on the `.json.gz` URL. Verify the file is valid gzip.

**Proxy not routing via haloy**: Verify `HALOY_API_TOKEN` with `haloy status`.

**Nothing plays / covers don't load (cdn.tocador.cc 502 or 503)**: `haloy status` showing
`Running` does not mean the proxy can reach S3 — `/health` only flips unhealthy after 5
consecutive upstream failures (`UPSTREAM_FAIL_THRESHOLD` in `proxy.js`), and a fresh
deploy starts that counter at zero, so a bad credential can pass CI's health check and
only surface once real traffic hits it. Verify with a real fetch, not `/health`:

```bash
curl -sI -H "Range: bytes=0-1000" -e https://tocador.cc/ "https://cdn.tocador.cc/indie/<album>/<track>.mp3"
```

If that 502s/503s: redeploy (`git push` touching `proxy.js`, or the manual fallback
above) to pick up current secrets. If it still fails after a redeploy, suspect the
secrets themselves — check `gh secret list` timestamps against `.env`'s, and note that
`gh secret set` does **not** strip quotes the way shell-sourcing `.env` does: a value
copied as `S3_ENDPOINT="https://..."` (or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`,
`S3_BUCKET` — any of the four) literally includes the quote characters as a GitHub
secret. A quoted `S3_ENDPOINT`/`S3_BUCKET` crashes `Bun.S3Client` at startup; a quoted
AWS key/secret is subtler — `Bun.S3Client`'s own signing tolerates the extra quote
characters, so ranged audio *seeking* (`file.slice().stream()`) keeps working, but the
hand-rolled `signedPassthrough()` signer in `proxy.js` does not, so first-play audio,
HEAD checks, and covers all 403 while playback-after-seek looks fine — easy to
mininterpret as a code regression rather than a credential problem (happened
2026-08-20). `deploy-proxy.yml` now fails fast on any quote-wrapped secret before
deploying, so this should surface as a red CI run instead of a live outage — but if you
still need to fix one by hand: `gh secret set S3_ENDPOINT --body "$(grep '^S3_ENDPOINT=' .env | cut -d= -f2- | tr -d '"')"`.
