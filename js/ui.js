// Error reporting (uncaught errors, reportar(), trackedFetch) lives in js/reporter.js, loaded first.

// Defends against acervo-format.js failing to load before this script runs
// (e.g. a flaky fetch, or a stale service-worker cache serving an old shell
// that doesn't reference it) — both are loaded `defer`, so order alone isn't
// enough if one of the two never arrives.
function ensureDecodeAcervo() {
  if (typeof decodeAcervo === 'function') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${APP_ROOT}js/acervo-format.js`;
    s.onload = resolve;
    s.onerror = () => reject(new Error('failed to load js/acervo-format.js'));
    document.head.appendChild(s);
  });
}

// State
let db;
// URL the catalog in `db` came from: js/explorar.js asks the network for it again when the features reject it.
let dbUrl = null;
let albums = [];
let filteredAlbums = [];
// No pinch zoom (owner's call, 2026-12-06): iOS Safari ignores user-scalable=no and touch-action for pinch, so its
// own gesture events are cancelled, and a two-finger touchmove too (scale ≠ 1).
(function bloquearZoom() {
  const parar = e => e.preventDefault();
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, parar, { passive: false });
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
})();

let selectedAlbum = null;
let currentTrack = null;
let activeDecade = null;
let activeYear = 0;
let activeAlbumSet = null;      // Set of album objects chosen by the Explorar panel (audio features)
let activeAlbumSetLabel = '';
let sharedAlbums = null;        // Map album → position of a shared playlist link (?lista=); never touches the saved albums
let activeLista = '';           // the ?lista= value sharedAlbums came from
let trackFilter = null;        // (track) => bool while Explorar is filtering: tracks it rejects are shown disabled and skipped
let trackFilterInfo = null;     // { frase, titulo, limpar } — como a lista do álbum explica e desfaz o trackFilter ativo
const trackAllowed = t => !trackFilter || trackFilter(t);
// Playable = not a known-broken file (js/faixas-indisponiveis.js) and inside the active filter.
// Every "what plays next" decision goes through this; trackAllowed alone is the filter's own verdict.
const trackPlayable = t => !t.indisponivel && trackAllowed(t);
let searchQuery = '';
let shuffleOn = false;
let savedQueue = null;          // albums of the "play saved" mode, or null when it's off
let savedQueueKind = 'salvos';  // what filled savedQueue: 'salvos' (the heart-play button), 'lista' (a shared playlist) or 'artista' (#play-artist)
let savedQueueArtist = null;    // with 'artista': the artist whose albums are queued
let repeatMode = 'off'; // 'off' | 'one' | 'all'
// Gapless: `audio` plays, `audioReserva` loads the next track AQUECER_S before the end (js/playback.js), and a track
// change to that track swaps them instead of loading. id="audio" moves to the playing one, so
// getElementById('audio') always finds it; listeners go through ouvirAudio(), which ignores the idle element.
let audio = null;
let audioReserva = null;
function ouvirAudio(ev, fn) {
  for (const el of [audio, audioReserva]) el.addEventListener(ev, e => { if (e.target === audio) fn(e); });
}
let renderedAlbum = null;
let _consecutiveErrors = 0;
// Where the playing track last was, so a retry (automatic, the toast's button, the network coming back) resumes there
// instead of from 0:00. Read from timeupdate: after a MediaError audio.currentTime may already be reset.
let _ultimaPosicao = { track: null, t: 0 };
// Silent retries of the current track before it is classified as broken, skipped and reported. S3 stalled on single
// objects for seconds at a time on 2026-11-20: the file was fine a moment later, but the player had already skipped
// it and filed an issue (#657). `_retentativa.n` counts them per track; 10 s of playback past the retry clears it.
const RETENTATIVAS_MS = [1500, 5000];
let _retentativa = { track: null, n: 0, em: 0 };
// The status the last classifyAudioError() HEAD got (null: network error), for the report.
let _ultimoHead = null;
// True from a play request until the next pause. A track that was only primed
// (album opened or ?t= loaded, nothing pressed) must not auto-skip on a load error:
// Googlebot's renderer can't fetch audio, and skipping rewrote ?t=4 to ?t=5, which
// Search Console reports as a redirect on every track URL it crawls.
let _playRequested = false;
const durationCache = new Map();
let _toastEl = null, _countEl = null, _clearBtn = null, _emptyState = null, _clearAllBtn = null;
// Cached DOM references for hot-path elements (set once after DOMContentLoaded)
let _btnPlay = null, _mobileDrawer = null, _drawerCover = null, _overlayTrackTitle = null;
let _playerTitleEl = null, _volumeWave = null, _searchInput = null, _overlayCover = null;
let _overlayTrackArtist = null;
let _progressFillEl = null, _mainProgressBarEl = null, _overlayProgressFillEl = null;
let _timeCurrentLbl = null, _timeDurationLbl = null, _overlayTimeCurrentLbl = null, _overlayTimeDurationLbl = null;

// Browse panel state
let genreData = null;   // { "<album path NFC>": ["Latin---Samba", "Jazz---Jazz-Funk", …] }

// <acervo>-album-genres.json.gz is { v: 2, g: [names], a: { path: [index, …] } }: every genre any track of the album
// has in its top 3, most voted first. The older <acervo>-genres.json.gz (and a third-party index) maps a path to its
// single winning genre; both become path → [names].
function normalizarIndiceGeneros(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (raw.v === 2 && Array.isArray(raw.g) && raw.a && typeof raw.a === 'object') {
    for (const [path, idx] of Object.entries(raw.a)) {
      const names = Array.isArray(idx) ? idx.map(i => raw.g[i]).filter(g => typeof g === 'string') : [];
      if (names.length) out[path] = names;
    }
  } else {
    for (const [path, g] of Object.entries(raw)) if (typeof g === 'string' && g) out[path] = [g];
  }
  return out;
}
let genreLoading = false;
let activeGenre = null;
let activeArtist = null;
let browseTab = 'artists';
// Chave dos álbuns salvos: o alias (uqt/homi) ou, num ?acervo=<url>, a própria URL.
let activeAcervoId = null;
let browsePanelQuery = '';
let expandedGenres = new Set();
let _cachedGenreTree = null;

// Browse panel DOM refs (set once after DOMContentLoaded)
let _browsePanelEl = null, _browseListEl = null, _browseEmptyEl = null;
let _browseSearchEl = null, _clearAllLabel = null;
let _browseCountEl = null, _browseClearBtn = null;
let _tracksPanelEl = null;

const KNOWN_ACERVOS = {
  uqt: {
    label: 'UmQueTenha',
    data: 'https://rafapolo.github.io/uqt/data/uqt-albums.json.gz',
    base_url: 'https://cdn.tocador.cc/uqt',
    genres: 'https://tocador.cc/data/uqt-album-genres.json.gz',
  },
  homi: {
    label: 'Hominis Canidae',
    data: 'https://rafapolo.github.io/hominiscanidae/data/homi-albums.json.gz',
    base_url: 'https://cdn.tocador.cc/indie',
    genres: 'https://tocador.cc/data/homi-album-genres.json.gz',
  },
};
const DEFAULT_ACERVO = 'homi';

let BASE_URL = '';
const failedCovers = new Set();
const PLACEHOLDER_COVER = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"%3E%3Cdefs%3E%3ClinearGradient id="grad" x1="0%25" y1="0%25" x2="100%25" y2="100%25"%3E%3Cstop offset="0%25" style="stop-color:%232a2620;stop-opacity:1" /%3E%3Cstop offset="100%25" style="stop-color:%231a1814;stop-opacity:1" /%3E%3C/linearGradient%3E%3C/defs%3E%3Crect fill="url(%23grad)" width="200" height="200"/%3E%3Ccircle cx="100" cy="100" r="40" fill="none" stroke="%23d4a574" stroke-width="8"/%3E%3Ccircle cx="100" cy="100" r="15" fill="none" stroke="%23d4a574" stroke-width="2"/%3E%3Cpath d="M 100 60 Q 120 80 120 100 Q 120 125 100 140 Q 80 125 80 100 Q 80 80 100 60" fill="none" stroke="%23d4a574" stroke-width="3" stroke-linecap="round"/%3E%3C/svg%3E';

// ── Helpers ────────────────────────────────────────────────────────────────


// A real link, so ⌘/Ctrl + click and the middle button open the artist in a new tab.
function artistUrl(name) {
  const acervo = activeAcervoKey ?? new URLSearchParams(location.search).get('acervo');
  return `${APP_ROOT}?${new URLSearchParams({ ...(acervo && { acervo }), q: name })}`;
}

function artistLinksHTML(str) {
  return parseArtists(str).map(p => {
    const e = escapeHtml(p);
    return `<a class="artist-link" href="${escapeHtml(artistUrl(p))}" data-artist="${e}" aria-label="Buscar por ${e}">${e}</a>`;
  }).join(', ');
}

function attachArtistHandlers(container) {
  container.querySelectorAll('.artist-link[data-artist]').forEach(el => {
    const handleArtistClick = e => {
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;   // the browser opens the href
      e.preventDefault();
      const name = el.dataset.artist;
      resetFacets('search');
      if (_searchInput) { _searchInput.value = name; }
      searchQuery = name;
      filterAlbums();
      updateQueryInUrl(name, true);
      closeMobileDrawer();
      document.getElementById('now-playing-overlay')?.classList.remove('open');
      _searchInput?.focus();
    };
    el.addEventListener('click', handleArtistClick);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleArtistClick(e); }
    });
  });
}

function checkMarquee(el) {
  if (!el) return;
  const existing = el.querySelector('.marquee-inner');
  if (existing) el.textContent = existing.textContent;
  el.classList.remove('marquee-active');
  el.style.removeProperty('--marquee-distance');
  el.style.removeProperty('--marquee-duration');

  requestAnimationFrame(() => {
    if (el.scrollWidth <= el.offsetWidth) return;
    const distance = el.offsetWidth - el.scrollWidth;
    const totalSeconds = Math.max(6, Math.abs(distance) / 50 / 0.75);
    el.style.setProperty('--marquee-distance', `${distance}px`);
    el.style.setProperty('--marquee-duration', `${totalSeconds.toFixed(1)}s`);
    const inner = document.createElement('span');
    inner.className = 'marquee-inner';
    inner.textContent = el.textContent;
    el.textContent = '';
    el.appendChild(inner);
    el.classList.add('marquee-active');
  });
}

// Album URLs. On tocador.cc every album of a KNOWN_ACERVOS catalog has a real page
// at /<alias>/<slug>/ (script/build-album-pages.js) that is this same player with
// the album's own title, description and cover og:image in its <head>. The address
// bar shows that URL, so copying it from anywhere unfurls with the cover — a
// ?album= URL never can, since every query string serves the same index.html and
// link-preview crawlers don't run this script. The track rides in the fragment
// (#t5): crawlers never see it, so changing tracks never reads as a redirect.
// The uqt/hominiscanidae Pages mirrors and ?acervo=<url> catalogs have no such
// pages and keep ?album=&t=, which is also still read everywhere for old links.
//
// APP_ROOT is where index.html lives ('/' on tocador.cc, '/uqt/' on a mirror),
// taken from this script's own URL so it holds on any album page too.
const APP_ROOT = new URL('..', document.currentScript?.src || location.href).pathname;
// index.html's head links are relative (the mirrors serve it from a subdirectory), and a relative href is
// re-resolved against the address bar: once an album opens and pushState moves it to /<alias>/<slug>/, Chrome
// re-fetches the manifest from /<alias>/<slug>/manifest.json (404). Pin them to where they resolve now (not the
// stylesheet, which is loaded already and would be fetched again on an href change).
for (const l of document.querySelectorAll('link[rel~="manifest"], link[rel~="icon"], link[rel="apple-touch-icon"]')) {
  const h = l.getAttribute('href');
  if (!/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(h)) l.setAttribute('href', l.href);
}
const ALBUM_PAGES = location.origin === 'https://tocador.cc' ||
  document.documentElement.hasAttribute('data-album-pages');

// Resume-playback-position persistence: remembers only the most recently
// playing track, so a reload/restored session can continue where it left off
// instead of always restarting a restored track at 0:00.
// Where the listener stopped, one entry per acervo: { file, albumPath, time, updatedAt }.
// `dismissed` hides the "Continuar" strip until the next save. The old single key
// ('tocador-position', { file, time }) is read once and moved under the acervo that has the file.
const PLAYBACK_POSITION_KEY = 'tocador-position';
const positionKey = () => `${PLAYBACK_POSITION_KEY}:${activeAcervoId || ''}`;

function readSavedPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey()) || 'null');
    if (saved) return saved;
    const old = JSON.parse(localStorage.getItem(PLAYBACK_POSITION_KEY) || 'null');
    if (!old?.file) return null;
    const album = albums.find(a => a.tracks.some(t => t.file === old.file));
    if (!album) return null;
    const moved = { file: old.file, albumPath: album.path, time: old.time, updatedAt: Date.now() };
    localStorage.setItem(positionKey(), JSON.stringify(moved));
    localStorage.removeItem(PLAYBACK_POSITION_KEY);
    return moved;
  } catch { return null; }
}

function savePlaybackPosition(track, audio) {
  if (!track) return;
  const album = selectedAlbum?.tracks.includes(track) ? selectedAlbum : albums.find(a => a.tracks.includes(track));
  try {
    localStorage.setItem(positionKey(), JSON.stringify({
      file: track.file, albumPath: album?.path, time: audio.currentTime, updatedAt: Date.now(),
    }));
  } catch {}
}

function restorePlaybackPosition(track, audio) {
  const saved = readSavedPosition();
  if (!saved || saved.file !== track.file || !(saved.time > 3)) return;
  const apply = () => {
    if (isFinite(audio.duration) && saved.time < audio.duration) audio.currentTime = saved.time;
    audio.removeEventListener('loadedmetadata', apply);
  };
  audio.addEventListener('loadedmetadata', apply);
}

// A visit with no album in the URL: offer to pick up where the listener stopped (never autoplays).
const CONTINUE_MAX_AGE = 30 * 24 * 3600 * 1000;
const CONTINUE_FADE_MS = 5000;
function offerContinueListening() {
  const saved = readSavedPosition();
  if (!saved || saved.dismissed || !(saved.time > 3) || !(Date.now() - (saved.updatedAt || 0) < CONTINUE_MAX_AGE)) return;
  const album = albums.find(a => a.path === saved.albumPath) ?? albums.find(a => a.tracks.some(t => t.file === saved.file));
  const track = album?.tracks.find(t => t.file === saved.file);
  if (!track) return;
  const bar = document.createElement('div');
  bar.className = 'continue-listening';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Continuar ouvindo');
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'continue-go';
  const label = document.createElement('span');
  label.textContent = `Continuar de ${formatTime(saved.time)}: ${track.title} — ${album.name}`;
  go.append(label);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'continue-close';
  close.setAttribute('aria-label', 'Dispensar');
  close.textContent = '✕';
  bar.append(go, close);
  const fechar = () => bar.remove();
  go.addEventListener('click', () => {
    fechar();
    openAlbum(album);
    playTrack(track);
    startPlaybackAt(document.getElementById('audio'), saved.time);
    virtualGrid?.scrollToSelected();
  });
  close.addEventListener('click', () => {
    fechar();
    try { localStorage.setItem(positionKey(), JSON.stringify({ ...saved, dismissed: true })); } catch {}
  });
  document.body.append(bar);
  // Unanswered, it fades out after 5 s, hovered or focused or not (not dismissed: the next visit offers it again).
  setTimeout(() => {
    if (!bar.isConnected) return;
    bar.classList.add('saindo');
    bar.addEventListener('transitionend', fechar, { once: true });
    setTimeout(fechar, 600);   // reduced motion has no transition
  }, CONTINUE_FADE_MS);
}

// A shared playlist link (?lista=): a compact row of play buttons under the search while the list is on the grid.
// Both play the whole list through the saved-albums queue: in link order, or mixed with shuffle on.
function syncPlaylistBar() {
  const bar = document.getElementById('playlist-bar');
  if (!bar) return;
  const on = !!sharedAlbums;
  bar.hidden = !on;
  document.getElementById('decade-select')?.toggleAttribute('hidden', on);   // a decade would only drop the list
  if (!on) return;
  const n = filteredAlbums.length;
  const label = document.getElementById('playlist-bar-label');
  const extra = document.createElement('span');
  extra.className = 'playlist-bar-extra';
  extra.textContent = ' compartilhada';
  label.replaceChildren('Playlist', extra, ` · ${n} ${n === 1 ? 'álbum' : 'álbuns'}`);
}

function playSharedPlaylist(mixed, setShuffle) {
  const queue = filteredAlbums.filter(a => a.tracks.some(trackPlayable));
  if (!sharedAlbums || !queue.length) return;
  setShuffle(mixed);
  setSavedQueue(queue, 'lista');
  const pick = mixed ? pickShuffleTrack(queue) : [queue[0], queue[0].tracks.find(trackPlayable)];
  if (!pick) return;
  switchToAlbum(pick[0]);
  playTrack(pick[1]);
  virtualGrid?.scrollToSelected();
}

// Seeks to `time` once the duration is known (the ?seg= handover from the /atlas preview).
// Plays `track` again from where it last was (see _ultimaPosicao), with a fresh load().
function retomarFaixa(track) {
  const t = _ultimaPosicao.track === track ? _ultimaPosicao.t : 0;
  playTrack(track);
  if (t > 1) startPlaybackAt(document.getElementById('audio'), t);
}

function startPlaybackAt(audio, time) {
  const apply = () => {
    if (isFinite(audio.duration) && time < audio.duration) audio.currentTime = time;
  };
  if (audio.readyState >= 1) apply(); else audio.addEventListener('loadedmetadata', apply, { once: true });
}

let _toastTimer = null;
// `action: { label, onClick }` adds a button; the toast stays up while it has focus or the
// pointer, and clicking it closes the toast.
function showToast(msg, duration = 3500, { ok = false, action = null } = {}) {
  _toastEl ??= document.getElementById('toast');
  if (!_toastEl) return;
  clearTimeout(_toastTimer);
  _toastEl.textContent = msg;
  _toastEl.classList.toggle('ok', ok);
  _toastEl.classList.toggle('has-action', !!action);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { hideToast(); action.onClick(); });
    _toastEl.append(' ', btn);
  }
  // Same line as the header stats badges (the header isn't fixed, but the page doesn't scroll).
  const stats = document.querySelector('.header-stats')?.getBoundingClientRect();
  if (stats?.height) _toastEl.style.setProperty('--toast-meio', `${Math.round(stats.top + stats.height / 2)}px`);
  _toastEl.classList.add('show');
  const armar = () => { clearTimeout(_toastTimer); _toastTimer = setTimeout(hideToast, duration); };
  _toastEl.onfocusin = _toastEl.onpointerenter = () => clearTimeout(_toastTimer);
  _toastEl.onfocusout = _toastEl.onpointerleave = () => { if (!_toastEl.contains(document.activeElement)) armar(); };
  armar();
}
function hideToast() {
  if (!_toastEl) return;
  clearTimeout(_toastTimer);
  _toastEl.classList.remove('show', 'has-action');
}

// Tracks whose file the CDN answered 404 this session: shown as unavailable in the lists.
const unavailableTracks = new Set();

// Why did the audio fail? 'offline', 'missing' (404), 'limited' (429), 'blocked' (403),
// 'server' (5xx, an unreachable server, or a network error on a file that exists), or
// 'unplayable' (the file is there, MediaError 3/4: corrupt or a format this browser won't
// decode). A HEAD through fetch() carries Origin, so it passes the hotlink check even when
// <audio> sent no Referer — that case also lands in 'unplayable', it can't be told apart here.
async function classifyAudioError(src, mediaCode) {
  _ultimoHead = null;
  if (!navigator.onLine) return 'offline';
  try {
    const r = await fetch(src, { method: 'HEAD', cache: 'no-store' });
    _ultimoHead = r.status;
    if (r.status === 404) return 'missing';
    if (r.status === 429) return 'limited';
    if (r.status === 403) return 'blocked';
    // 200 com corpo de 0 bytes: o arquivo está vazio no bucket, o CDN está de pé.
    if (r.ok && r.headers.get('content-length') === '0') return 'empty';
    if (r.ok) return mediaCode === 2 ? 'server' : 'unplayable';   // 2 = MEDIA_ERR_NETWORK
    return 'server';
  } catch {
    return navigator.onLine ? 'server' : 'offline';
  }
}

// `reserva`: where to go when the first URL fails, instead of the placeholder.
function loadCoverImage(imgElement, primaryUrl, reserva = null) {
  if (!primaryUrl) {
    imgElement.src = PLACEHOLDER_COVER;
    imgElement.classList.add('placeholder');
    return;
  }
  if (failedCovers.has(primaryUrl)) {
    if (reserva) return loadCoverImage(imgElement, reserva);
    imgElement.src = PLACEHOLDER_COVER;
    imgElement.classList.add('placeholder');
    return;
  }
  imgElement.classList.remove('placeholder');
  imgElement.src = primaryUrl;
  imgElement.onerror = () => {
    // Virtual grid recycles <img> nodes: guard against a stale error for a
    // previously-assigned URL firing after this node was reused for another
    // album, which would blacklist the wrong (valid) cover permanently.
    if (imgElement.src !== primaryUrl) return;
    failedCovers.add(primaryUrl);
    if (reserva) return loadCoverImage(imgElement, reserva);
    imgElement.src = PLACEHOLDER_COVER;
    imgElement.classList.add('placeholder');
  };
}

function isMobile() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function openMobileDrawer() {
  (_mobileDrawer ??= document.getElementById('mobile-track-drawer'))?.classList.add('open');
  document.getElementById('btn-tracklist')?.setAttribute('aria-expanded', 'true');
}
function closeMobileDrawer() {
  (_mobileDrawer ??= document.getElementById('mobile-track-drawer'))?.classList.remove('open');
  document.getElementById('btn-tracklist')?.setAttribute('aria-expanded', 'false');
}
function toggleMobileDrawer() {
  const drawer = (_mobileDrawer ??= document.getElementById('mobile-track-drawer'));
  if (!drawer) return;
  const isOpen = drawer.classList.toggle('open');
  document.getElementById('btn-tracklist')?.setAttribute('aria-expanded', String(isOpen));
}

// ── Data ──────────────────────────────────────────────────────────────────

// Genres of one album from the index: every genre its tracks have, most voted first; the parents for the tree.
function generosDoAlbum(path) {
  const genres = genreData?.[path.normalize('NFC')] ?? null;
  return { genres, genreParents: genres ? new Set(genres.map(g => g.split('---')[0])) : null };
}

function mostrarAbaGeneros() {
  const btn = document.querySelector('.browse-tab[data-tab="genres"]');
  if (btn && genreData) { btn.hidden = false; btn.disabled = false; }
}

// The genre index arriving after the grid (see the catalog load in the init): fills every album in place, drops the
// cached genre lists and shows the Gêneros tab. A genre picked meanwhile (an album's genre tag) is filtered again.
function aplicarGeneros(raw) {
  genreLoading = false;
  genreData = normalizarIndiceGeneros(raw);
  if (!genreData) return;
  for (const a of albums) Object.assign(a, generosDoAlbum(a.path));
  _cachedGenres = null;
  _cachedGenreTree = null;
  mostrarAbaGeneros();
  if (activeGenre) filterAlbums();
  else if (virtualBrowseList && browseTab === 'genres') renderBrowsePanel();
}

function buildAlbums() {
  // Perf opt 2: pre-lowercase strings once here so filterAlbums() avoids repeated .toLowerCase() calls.
  // Before: filterAlbums with search query = ~4 .toLowerCase() calls × N albums per filter.
  // After: 0 .toLowerCase() calls per filter (done once at load time).
  albums = db.albums.map(album => {
    const nameLower    = fold(album.title);
    const artistsLower = fold(album.artist);
    const pathLower    = fold(album.path);
    // Dedup: generator sometimes finds same track at two paths (direct + subfolder).
    // Prefer the direct-path variant (no '/' in file field).
    const seenTitles = new Map();
    const dedupedTracks = [];
    for (const t of album.tracks) {
      const key = (t.title || '').toLowerCase();
      const isSubfolder = t.file?.includes('/');
      if (!seenTitles.has(key)) {
        seenTitles.set(key, dedupedTracks.length);
        dedupedTracks.push(t);
      } else if (!isSubfolder && dedupedTracks[seenTitles.get(key)].file?.includes('/')) {
        dedupedTracks[seenTitles.get(key)] = t;
      }
    }
    const encodedPath = encodeURIComponent(album.path);
    const nums = playerTrackNums(dedupedTracks);
    const tracks = dedupedTracks.map((track, i) => {
      const file = `${encodedPath}/${encodeURIComponent(track.file)}`;
      if (track.duration) durationCache.set(file, track.duration);
      const rawTrackArtist = track.artists ? track.artists.replace(/\x00/g, '; ') : null;
      const trackArtist = rawTrackArtist || album.artist;
      return {
        title: track.title, num: nums[i], file,
        album: album.title, artists: trackArtist, year: album.year,
        titleLower: fold(track.title),
        artistsLower: fold(trackArtist),
        src: track,              // catalog track (carries `_row` once the audio features load)
        // 'vazio' | 'truncado' for a file known not to play: listed disabled, never played or counted
        indisponivel: typeof faixaIndisponivel === 'function' ? faixaIndisponivel(BASE_URL, album.path, track.file) : undefined,
      };
    });
    // Folded keys of every artist on the album (album-level + per-track), so the
    // activeArtist filter is a Set lookup instead of re-running parseArtists()
    // over every album and track on each filter pass.
    const artistKeys = new Set(parseArtists(album.artist).map(fold));
    // Most tracks repeat the album artist (or each other): parse each distinct string once.
    let lastArtists = album.artist;
    for (const t of tracks) {
      if (t.artists === lastArtists) continue;
      lastArtists = t.artists;
      for (const a of parseArtists(t.artists)) artistKeys.add(fold(a));
    }
    return {
      name: album.title, artists: album.artist, year: album.year, path: album.path,
      cover: album.has_cover !== false ? `${BASE_URL}/${encodeURIComponent(album.path)}/capa-min.jpg` : null,
      tracks, nameLower, artistsLower, pathLower, artistKeys,
      srcTracks: album.tracks,   // the catalog's own order: per-track data built offline is aligned to it
      // Every genre any of its tracks has in its top 3, most voted first (see normalizarIndiceGeneros()).
      ...generosDoAlbum(album.path),
    };
  });
  albums.sort((a, b) => b.year - a.year);
  _cachedDecades = null;
  _cachedArtists = null;
  _cachedGenres  = null;
  _cachedGenreTree = null;
  return albums;
}

// ── Filtering ─────────────────────────────────────────────────────────────

// Perf opt 1: memoized decades — computed once after buildAlbums(), O(1) thereafter.
// Before: ~0.8ms per call × N filter invocations. After: 0ms after first call.
let _cachedDecades = null;
let _cachedArtists = null;
let _cachedGenres  = null;

function getDecades() {
  if (_cachedDecades) return _cachedDecades;
  const decades = new Set(albums.map(a => Math.floor(a.year / 10) * 10).filter(d => d >= 1950));
  _cachedDecades = Array.from(decades).sort((a, b) => a - b);
  return _cachedDecades;
}

function filterAlbums(quiet = false) {
  const q = fold(searchQuery);
  const ak = activeArtist ? fold(activeArtist) : null;
  const inDecade = album => activeDecade === null ||
    (activeDecade === 'noyear' ? !album.year :
    activeDecade === 'pre1940' ? (album.year > 0 && album.year < 1950) : Math.floor(album.year / 10) * 10 === activeDecade);
  // Everything but the decade first: the decade select counts its options over this.
  const base = albums.filter(album => {
    if (sharedAlbums && !sharedAlbums.has(album)) return false;
    if (activeAlbumSet && !activeAlbumSet.has(album)) return false;
    if (ak && !album.artistKeys.has(ak)) return false;
    // An album is in a genre when at least one of its tracks is (the rule syncGenreTrackFilter() applies per track).
    if (activeGenre) {
      if (activeGenre.includes('---')) { if (!album.genres?.includes(activeGenre)) return false; }
      else { if (!album.genreParents?.has(activeGenre)) return false; }
    }
    const matchesYear = !activeYear || album.year === activeYear;
    if (!matchesYear) return false;
    if (!searchQuery) return true;
    return album.nameLower.includes(q) ||
      album.artistsLower.includes(q) ||
      album.pathLower.includes(q) ||
      album.tracks.some(t => t.titleLower.includes(q) || t.artistsLower.includes(q));
  });
  filteredAlbums = activeDecade === null ? base : base.filter(inDecade);
  if (sharedAlbums) filteredAlbums.sort((a, b) => sharedAlbums.get(a) - sharedAlbums.get(b));

  const inner = virtualGrid?.inner;
  if (inner && !quiet) {
    inner.classList.add('swapping');
    requestAnimationFrame(() => requestAnimationFrame(() => inner.classList.remove('swapping')));
  }
  virtualGrid.setItems(filteredAlbums, quiet);

  _countEl ??= document.getElementById('search-count');
  _clearBtn ??= document.getElementById('search-clear');
  _emptyState ??= document.getElementById('empty-state');
  const isFiltered = !!sharedAlbums || !!activeAlbumSet || !!searchQuery || activeDecade !== null || !!activeYear || !!activeGenre || !!activeArtist;
  if (_countEl) {
    _countEl.textContent = `${filteredAlbums.length} ${filteredAlbums.length === 1 ? 'álbum' : 'álbuns'}`;
    _countEl.classList.toggle('visible', isFiltered);
  }
  if (_clearBtn) _clearBtn.classList.toggle('visible', !!searchQuery);
  if (_emptyState) _emptyState.hidden = filteredAlbums.length > 0;

  refreshBrowseCounts();
  renderDecadeSelect(base);
  renderActiveFilterChip();
  if (typeof syncGenreTrackFilter === 'function') syncGenreTrackFilter();
  updateLibraryStats();
  syncPlaylistBar();
}

// ── Init ──────────────────────────────────────────────────────────────────

// Abre um álbum (grid ou lista de salvos): cabeçalho, faixas, gaveta no celular,
// primeira faixa preparada sem tocar e o endereço do álbum na barra.
function openAlbum(album) {
  if (!album || (selectedAlbum === album && currentTrack != null)) return;
  selectedAlbum = album;
  renderedAlbum = null;
  virtualGrid?.refresh();
  renderAlbumHeader();
  renderTrackList();
  renderMobileDrawer(album);
  if (isMobile()) openMobileDrawer();

  if (album.tracks.length > 0) {
    const audio = document.getElementById('audio');
    if (audio.paused) {
      // An album whose every file is broken primes nothing: the player keeps what it had.
      const primed = album.tracks.find(trackPlayable) ?? album.tracks.find(t => !t.indisponivel);
      if (primed) {
        currentTrack = primed;
        updateNowPlaying();
        const newSrc = `${BASE_URL}/${currentTrack.file}`;
        if (audio.src !== newSrc) { audio.src = newSrc; audio.load(); }
      }
    }
  }

  updateMetaTags(album);
  if (browseTab === 'saved') updateBrowseSelection();
  const primedNum = currentTrack?.num || 1;
  window.history.pushState({ album: album.path, t: primedNum }, '', generateAlbumUrl(album, primedNum));
}

// The ▶ over a grid cover: the album that's already playing toggles pause/play; any other
// album opens (as a plain click would) and starts its first playable track.
function playAlbumFromCard(album, item) {
  const audio = document.getElementById('audio');
  if (selectedAlbum === album && currentTrack && album.tracks.includes(currentTrack)) {
    // playTrack, not a bare play(): opening the album only primed track 1, unmarked in the list and the drawer
    if (audio.paused) playTrack(currentTrack); else audio.pause();
    return;
  }
  document.querySelector('#albums-list .album-item.active')?.classList.remove('active');
  item.classList.add('active');
  openAlbum(album);
  const first = album.tracks.find(trackPlayable) ?? album.tracks.find(t => !t.indisponivel);
  if (first) playTrack(first);
  else showToast('Nenhuma faixa deste álbum está disponível');
}

document.addEventListener('DOMContentLoaded', async function () {
  const albumsList = document.querySelector('#albums-list');

  // Delegated click: album grid
  albumsList.addEventListener('click', e => {
    const item = e.target.closest('[data-album-idx]');
    if (!item) return;
    e.preventDefault();
    const album = filteredAlbums[parseInt(item.dataset.albumIdx)];
    if (album && e.target.closest('.card-play')) { playAlbumFromCard(album, item); return; }
    if (!album || (selectedAlbum === album && currentTrack != null)) return;

    albumsList.querySelector('.album-item.active')?.classList.remove('active');
    item.classList.add('active');
    openAlbum(album);
  });

  // Browser back/forward: restore album selection and search query from history state
  window.addEventListener('popstate', (e) => {
    const q = new URLSearchParams(window.location.search).get('q') ?? '';
    const yr = getYearFromUrl();
    const newGenero  = getGeneroFromUrl();
    const newArtista = getArtistaFromUrl();
    const browseChanged = newGenero !== activeGenre || newArtista !== activeArtist;
    const listaMudou = getListaFromUrl() !== activeLista;
    if (listaMudou) aplicarListaDaUrl();
    if (q !== searchQuery || yr !== activeYear || browseChanged || listaMudou) {
      searchQuery = q;
      activeYear = yr;
      activeGenre  = newGenero;
      activeArtist = newArtista;
      if (_searchInput) _searchInput.value = q;
      filterAlbums();
      updateBrowseSelection();
    }
    const path = e.state?.album ?? getAlbumFromUrl();
    if (!path) return;
    const album = albums.find(a => a.path.normalize('NFC') === path.normalize('NFC'));
    if (!album || album === selectedAlbum) return;
    albumsList.querySelector('.album-item.active')?.classList.remove('active');
    selectedAlbum = album;
    renderedAlbum = null;
    virtualGrid.refresh();
    virtualGrid.scrollToSelected();
    renderAlbumHeader();
    const restoredTrackNum = e.state?.t ?? getTrackNumFromUrl();
    if (restoredTrackNum) {
      const t = album.tracks.find(t => t.num === restoredTrackNum);
      if (t) { currentTrack = t; updateNowPlaying(); }
    }
    renderTrackList();
    renderMobileDrawer(album);
    updateMetaTags(album);
  });

  // Delegated click: desktop track list
  document.querySelector('#track-list').addEventListener('click', e => {
    const item = e.target.closest('[data-track-idx]');
    const tr = item && selectedAlbum?.tracks[parseInt(item.dataset.trackIdx)];
    if (tr && trackPlayable(tr)) playTrack(tr);
  });

  // Delegated click: mobile drawer track list
  document.querySelector('#drawer-track-list')?.addEventListener('click', e => {
    const item = e.target.closest('[data-track-idx]');
    const tr = item && selectedAlbum?.tracks[parseInt(item.dataset.trackIdx)];
    if (tr && trackPlayable(tr)) playTrack(tr);
  });


// A cached, older player meeting a newer catalog payload is the one deploy-order
// hazard (see CLAUDE.md, "v2 payload"). Drop the service-worker caches and reload
// once to fetch the current player; if that doesn't help, say so instead of
// leaving an empty grid.
// ?acervo= takes an alias or a catalog URL. A bare word that isn't an alias used to be
// fetched as a relative URL ("homis" → /homis → 404, empty grid, #640): match it
// case-insensitively and by prefix ("homis", "Hominis" → homi), otherwise drop it so
// the default acervo loads. The address bar is rewritten to the canonical alias.
function normalizeAcervoParam(raw) {
  const param = raw?.trim();
  if (!param) return null;
  if (KNOWN_ACERVOS[param]) return param;
  if (/[/.:]/.test(param)) return param; // a URL or path: pass through untouched
  const word = param.toLowerCase();
  const key = Object.keys(KNOWN_ACERVOS).find(k => k === word || word.startsWith(k) || (word.length >= 3 && k.startsWith(word)))
    ?? Object.entries(KNOWN_ACERVOS).find(([, e]) => fold(e.label).replace(/\s+/g, '').startsWith(fold(word)))?.[0]
    ?? null;
  const qs = new URLSearchParams(location.search);
  if (key) qs.set('acervo', key); else qs.delete('acervo');
  const q = qs.toString();
  history.replaceState(history.state, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
  return key;
}

// A track that errored while the listener wanted it playing. The proxy HEADs the
// **Audio src:** line and drops the report when the file is fine (a flaky phone network,
// a headless browser without a decoder), and drops anything outside cdn.tocador.cc.
// Three in a row pause playback: that gets its own title, the CDN-down signal.
function reportPlaybackError(track, pausou) {
  if (!window.reportar || !navigator.onLine) return;
  const album = selectedAlbum?.tracks?.includes(track) ? selectedAlbum : albums.find(a => a.tracks.includes(track));
  const audio = document.getElementById('audio');
  const err = audio.error;
  const detalhe = [
    `- **Acervo:** ${activeAcervoKey || activeAcervoId}`,
    `- **Album:** ${album?.name || '?'}`,
    `- **Path:** \`${album?.path || '?'}\``,
    `- **Track:** ${track.title} (\`${track.src?.file || track.file || ''}\`)`,
    `- **Audio src:** \`${audio.currentSrc || audio.src}\``,
    `- **Media error:** ${err ? `MediaError ${err.code}: ${err.message}` : 'none'}`,
    `- **Erros seguidos:** ${_consecutiveErrors}`,
    `- **Tentativas:** ${_retentativa.track === track ? _retentativa.n + 1 : 1}`,
    `- **HEAD:** ${_ultimoHead ?? 'sem resposta'}`,
  ].join('\n');
  const titulo = pausou ? `reprodução pausada: ${_consecutiveErrors} faixas seguidas falharam`
    : `not playable: ${album?.path || track.title}`;
  window.reportar('reproducao', titulo, detalhe, { markdown: true });
}

async function handleCatalogDecodeError(err, container, reportCatalogo) {
  const RELOAD_KEY = 'tocador-stale-reload';
  if (err?.code === 'UNSUPPORTED_ACERVO_VERSION' && !sessionStorage.getItem(RELOAD_KEY)) {
    sessionStorage.setItem(RELOAD_KEY, '1');
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.() ?? [];
      await Promise.all(regs.map(r => r.unregister()));
      await Promise.all((await caches.keys()).map(k => caches.delete(k)));
    } catch {}
    location.reload();
    return;
  }
  // Reaching here, the stale-cache reload didn't help or the payload is plain broken.
  reportCatalogo?.();
  const p = document.createElement('p');
  p.className = 'album-not-found';
  p.textContent = err?.code === 'UNSUPPORTED_ACERVO_VERSION'
    ? 'Este acervo usa um formato mais novo. Recarregue a página para atualizar o player.'
    : 'Não foi possível ler o acervo.';
  container.replaceChildren(p);
}

// Show loading skeleton
  const skeletonEl = document.createElement('div');
  skeletonEl.className = 'grid-skeleton';
  for (let i = 0; i < 30; i++) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    skeletonEl.append(card);
  }
  albumsList.append(skeletonEl);

  // Init virtual grid before data loads so it sizes correctly
  virtualGrid = new VirtualGrid(albumsList);

  // Async data: ?acervo=<url|alias> selects the archive; defaults to UQT if omitted
  const acervoParam = albumPageFromPath()?.alias ?? genrePageFromPath()?.alias ?? normalizeAcervoParam(new URLSearchParams(location.search).get('acervo'));
  if (acervoParam) {
    const entry = KNOWN_ACERVOS[acervoParam];
    sessionStorage.setItem('acervo', entry ? entry.data : decodeURIComponent(acervoParam));
    if (entry?.base_url) sessionStorage.setItem('acervo-base', entry.base_url);
  }
  async function decompressGzUrl(url, signal) {
    const resp = await trackedFetch(url, signal ? { signal } : undefined);
    if (!resp.ok) throw new Error(resp.status);
    return gunzipText(resp);
  }
  // A phone on a shaky connection gets "Failed to fetch" for a catalog that is fine (#665): retry a network
  // error or a 5xx twice, after 1 s and 3 s, before giving up. A 404 is final.
  async function decompressGzUrlComRetry(url, signal) {
    for (const espera of [1000, 3000, null]) {
      try { return await decompressGzUrl(url, signal); } catch (err) {
        const transitorio = err instanceof TypeError || /^5\d\d$/.test(err?.message);
        if (espera == null || !transitorio) throw err;
        await new Promise(r => setTimeout(r, espera));
      }
    }
  }

  // config.json only matters on the mirrors (hominiscanidae pins homi, uqt its own dataUrl), but waiting for it cost a
  // round trip before the catalog on every first visit. So the catalog and the genre index the page will most likely
  // need are asked for right away, and only refetched (the early request aborted) if config.json names other ones.
  // A third-party ?acervo= can be any string: new URL() throwing here would leave the skeleton up for good.
  const hrefDe = url => { try { return new URL(url, location.href).href; } catch { return String(url); } };
  const adiantar = (url, ler) => {
    if (!url) return null;
    const ctl = new AbortController();
    const promessa = ler(url, ctl.signal);
    promessa.catch(() => {}); // an aborted or failed early request is dealt with when it is used, or not at all
    return { href: hrefDe(url), promessa, ctl };
  };
  const usar = (adiantado, url, ler) => {
    if (adiantado && url && adiantado.href === hrefDe(url)) return adiantado.promessa;
    adiantado?.ctl.abort();
    return url ? ler(url) : null;
  };
  const lerCatalogo = (url, signal) => decompressGzUrlComRetry(url, signal);
  const lerGeneros = (url, signal) => decompressGzUrl(url, signal).then(t => JSON.parse(t));
  // Asked for first, awaited last: the catalog stays the last trackedFetch(), the "last fetch" an error report quotes.
  const cfgPronta = trackedFetch(`${APP_ROOT}config.json`).then(r => r.ok ? r.json() : {});
  cfgPronta.catch(() => {});
  const palpiteDados = sessionStorage.getItem('acervo') || KNOWN_ACERVOS[DEFAULT_ACERVO].data;
  const catalogoAdiantado = adiantar(palpiteDados, lerCatalogo);
  // The genre index (250 KB for homi) shared the line with the catalog and held the grid back ~1.2 s on a slow 4G
  // (measured 2026-12-07). Only a genre link needs it before the first render; otherwise it is asked for once the
  // catalog is in, and aplicarGeneros() fills it in.
  const generoCedo = !!getGeneroFromUrl();
  const generosAdiantados = generoCedo
    ? adiantar(KNOWN_ACERVOS[resolveAcervoKey(palpiteDados, acervoParam) ?? DEFAULT_ACERVO]?.genres, lerGeneros)
    : null;

  let defaultKey = DEFAULT_ACERVO;
  let cfg = {};
  try {
    cfg = await cfgPronta;
    if (cfg.acervo && KNOWN_ACERVOS[cfg.acervo]) defaultKey = cfg.acervo;
  } catch {}
  const defaultEntry = KNOWN_ACERVOS[defaultKey];
  const dataUrl = sessionStorage.getItem('acervo') || cfg.dataUrl || defaultEntry.data;
  // db isn't loaded yet, so this can't use the base_url hint; refined below.
  const genresUrl = KNOWN_ACERVOS[resolveAcervoKey(dataUrl, acervoParam) ?? defaultKey]?.genres ?? null;

  if (genresUrl) genreLoading = true;
  else generosAdiantados?.ctl.abort();

  const lerIndiceGeneros = () => usar(generosAdiantados, genresUrl, lerGeneros).catch(err => {
    // Without it the Gêneros tab disappears for everyone: worth an issue.
    if (navigator.onLine) window.reportar?.('features', `índice de gêneros não carregou: ${resolveAcervoKey(dataUrl, acervoParam) ?? genresUrl}`, `${genresUrl}\n\n${descreverErro(err)}`);
    return null;
  });

  let catalogFailed = false;
  const [json, genresRaw] = await Promise.all([
    usar(catalogoAdiantado, dataUrl, lerCatalogo).catch(err => {
      // A dead catalog URL (third-party ?acervo= gone, typo'd link) must not leave a
      // skeleton forever, nor stick in sessionStorage so every reload fails again.
      console.warn('[tocador] catalog fetch failed:', dataUrl, err);
      // Only our own acervos: a dead third-party ?acervo= URL isn't ours to file.
      const k = resolveAcervoKey(dataUrl, acervoParam);
      if (k && navigator.onLine) window.reportar?.('catalogo', `catálogo não carregou: ${k}`, `${dataUrl}\n\n${descreverErro(err)}`);
      catalogFailed = true;
      return null;
    }),
    genresUrl && generoCedo ? lerIndiceGeneros() : null,
  ]);
  if (catalogFailed) {
    sessionStorage.removeItem('acervo');
    sessionStorage.removeItem('acervo-base');
    skeletonEl.remove();
    const p = document.createElement('p');
    p.className = 'album-not-found';
    p.textContent = 'Não foi possível carregar o acervo. ';
    const a = document.createElement('a');
    a.href = `${APP_ROOT}?acervo=${DEFAULT_ACERVO}`;
    a.textContent = `Abrir ${KNOWN_ACERVOS[DEFAULT_ACERVO].label}`;
    p.append(a);
    albumsList.replaceChildren(p);
    return;
  }
  const generosTarde = genresUrl && !generoCedo ? lerIndiceGeneros() : null;
  // Accepts both the v1 (row) and v2 (columnar) payloads; always yields v1 shape.
  await ensureDecodeAcervo();
  try {
    db = decodeAcervo(JSON.parse(json));
    dbUrl = dataUrl;
  } catch (err) {
    skeletonEl.remove();
    const k = resolveAcervoKey(dataUrl, acervoParam);
    await handleCatalogDecodeError(err, albumsList, k && (() => window.reportar?.('catalogo',
      `catálogo não decodificou: ${k} (${err?.code || err?.name || 'erro'})`, `${dataUrl}\n\n${descreverErro(err)}`)));
    return;
  }
  genreData = normalizarIndiceGeneros(genresRaw);
  genreLoading = !!generosTarde;
  BASE_URL = db.meta?.base_url || cfg.baseUrl || sessionStorage.getItem('acervo-base') || defaultEntry.base_url || '';
  // Now that db.meta is available, resolve for real — sub-pages and the switcher
  // must follow the acervo actually loaded, not the deployment's default.
  activeAcervoKey = resolveAcervoKey(dataUrl, acervoParam);
  activeAcervoId = activeAcervoKey || dataUrl;
  lembrarBaseDoAcervo(activeAcervoId, BASE_URL);
  window.prepararCorsVisor?.();   // o visor do som lê o <audio> por CORS: ligado antes da 1ª faixa, abrir o visor não recarrega
  const indexLink = document.getElementById('acervo-index-link');
  if (indexLink) {
    // Plain link to the static album index of the loaded acervo — the crawl path
    // from the player into every album page.
    if (activeAcervoKey) indexLink.href = `${SITE_ORIGIN}/${activeAcervoKey}/`;
    else indexLink.hidden = true;
  }
  // Static link to the other acervo's index: in the HTML it already points at /uqt/,
  // so crawlers find every acervo without relying on the sitemap being fetched.
  const outroLink = document.getElementById('acervo-index-outro');
  if (outroLink) {
    const outro = { homi: 'uqt', uqt: 'homi' }[activeAcervoKey];
    if (outro) {
      outroLink.href = `${SITE_ORIGIN}/${outro}/`;
      outroLink.textContent = `Índice do ${outro} ↗`;
    } else outroLink.hidden = true;
  }
  const acervoQuery = activeAcervoKey
    ? `?acervo=${encodeURIComponent(activeAcervoKey)}`
    : (acervoParam ? `?acervo=${encodeURIComponent(acervoParam)}` : '');
  const btn3d = document.getElementById('btn-3d');
  if (btn3d) btn3d.href = `${APP_ROOT}3d.html${acervoQuery}`;
  const btnRadio = document.getElementById('btn-radio');
  if (btnRadio) btnRadio.href = `${APP_ROOT}radio.html${acervoQuery}`;
  // The atlas shows both acervos at once, so no ?acervo= — but it still needs APP_ROOT:
  // on /<alias>/<slug>/ a relative ./atlas.html resolves inside the album's path.
  const btnAtlas = document.getElementById('btn-atlas');
  if (btnAtlas) btnAtlas.href = `${APP_ROOT}atlas.html`;
  skeletonEl.remove();
  applyArchiveMeta();
  renderAcervoSelect(activeAcervoKey);

  // Cache hot-path DOM elements once at init time
  _btnPlay = document.getElementById('btn-play');
  _mobileDrawer = document.getElementById('mobile-track-drawer');
  _volumeWave = document.getElementById('volume-wave');
  _searchInput = document.getElementById('search-input');
  _playerTitleEl = document.getElementById('player-title');
  _overlayTrackTitle = document.getElementById('overlay-track-title');
  _overlayTrackArtist = document.getElementById('overlay-track-artist');
  _overlayCover = document.getElementById('overlay-cover');
  _drawerCover = document.getElementById('drawer-cover');
  _browsePanelEl    = document.getElementById('browse-panel');
  _browseListEl     = document.getElementById('browse-list');
  _browseEmptyEl    = document.getElementById('browse-empty');
  _browseSearchEl   = document.getElementById('browse-search');
  _browseCountEl    = document.getElementById('browse-count');
  _browseClearBtn   = document.getElementById('browse-clear');
  _tracksPanelEl    = document.getElementById('tracks-panel');

  buildAlbums();
  filteredAlbums = [...albums];
  renderDecadeSelect();
  virtualGrid.setItems(filteredAlbums);
  updateLibraryStats();

  // Init browse panel VirtualList and apply initial state
  if (_browseListEl) {
    virtualBrowseList = new VirtualList(_browseListEl);
    mostrarAbaGeneros();   // with the index already in (a genre link); otherwise aplicarGeneros() does it
    renderBrowsePanel();
  }
  generosTarde?.then(aplicarGeneros);
  salvosMudaram();
  // Salvou/removeu em outra aba do navegador: o coração e a lista acompanham.
  window.addEventListener('storage', e => { if (e.key === SALVOS_KEY || e.key === null) salvosMudaram(); });

  // A shared playlist link wins over the other URL filters: the facets are mutually exclusive.
  if (aplicarListaDaUrl()) {
    filterAlbums();
  } else {
    // Restore search query and year filter from URL
    const initialQuery = getQueryFromUrl();
    if (initialQuery) {
      searchQuery = initialQuery;
      if (_searchInput) _searchInput.value = initialQuery;
      filterAlbums();
    }
    const initialYear = getYearFromUrl();
    if (initialYear) { activeYear = initialYear; filterAlbums(); }

    // Restore browse filter from URL
    const initialGenero = getGeneroFromUrl();
    const initialArtista = getArtistaFromUrl();
    if (initialGenero && genreData) {
      // A genre link: whoever opens it lands on the Gêneros tab, the row selected and its neighbours around it.
      activeGenre = initialGenero;
      expandedGenres.add(initialGenero.split('---')[0]);
      switchBrowseTab('genres');
      filterAlbums();
      virtualBrowseList?.scrollToValue(activeGenre);
      canonicalDoGenero(activeGenre);
    }
    else if (initialArtista) { activeArtist = initialArtista; filterAlbums(); }
  }

  // Select initial album from URL or first in list
  const albumFromUrl = getAlbumFromUrl();
  let albumToSelect = albumFromUrl ? albums.find(a => a.path.normalize('NFC') === albumFromUrl.normalize('NFC')) : null;
  if (!albumToSelect && !albumFromUrl && filteredAlbums.length > 0) albumToSelect = filteredAlbums[0];

  if (albumFromUrl && !albumToSelect) {
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.delete('album'); cleanParams.delete('t'); cleanParams.delete('artista'); cleanParams.delete('genero');
    if (albumPageFromPath() && activeAcervoKey) cleanParams.set('acervo', activeAcervoKey);
    const cleanUrl = `${APP_ROOT}${cleanParams.toString() ? '?' + cleanParams : ''}`;
    window.history.replaceState({}, '', cleanUrl);
    virtualGrid.setItems(filteredAlbums);
    const container = document.getElementById('album-header');
    container.innerHTML = `<p class="album-not-found">Álbum não existe</p>`;
    document.getElementById('track-list').replaceChildren(); // an album page's pre-rendered tracks
  } else if (albumToSelect) {
    selectedAlbum = albumToSelect;
    virtualGrid.setItems(filteredAlbums);
    virtualGrid.scrollToSelected();
    renderAlbumHeader();
    const trackNumFromUrl = getTrackNumFromUrl();
    if (trackNumFromUrl) {
      const t = albumToSelect.tracks.find(t => t.num === trackNumFromUrl);
      if (t) {
        currentTrack = t;
        updateNowPlaying();
        const audio = document.getElementById('audio');
        const newSrc = `${BASE_URL}/${t.file}`;
        if (audio.src !== newSrc) { audio.src = newSrc; audio.load(); }
        const seg = getSegFromUrl();
        if (seg) startPlaybackAt(audio, seg); else restorePlaybackPosition(t, audio);
        if (getPlayFromUrl()) safePlay(audio);
      }
    } else if (getPlayFromUrl() && albumToSelect.tracks.length > 0) {
      playTrack(albumToSelect.tracks[0]);
    }
    renderTrackList();
    renderMobileDrawer(albumToSelect);
    if (albumFromUrl && isMobile()) openMobileDrawer();
    if (albumFromUrl) {
      updateMetaTags(albumToSelect);
      replaceUrl({ album: albumToSelect.path, t: trackNumFromUrl || null }, generateAlbumUrl(albumToSelect, trackNumFromUrl || null));
    }
  }

  if (!albumFromUrl && !sharedAlbums) offerContinueListening();

  const playerCover = document.getElementById('player-cover');
  if (playerCover && !playerCover.src) {
    playerCover.src = PLACEHOLDER_COVER;
    playerCover.classList.add('placeholder');
  }
  // A capa e o título do player trazem o painel de faixas de volta ao álbum que está tocando.
  const mostrarAlbumTocando = () => {
    if (!currentTrack) return;
    const playingAlbum = albums.find(a => a.tracks.includes(currentTrack));
    if (!playingAlbum || playingAlbum === selectedAlbum) return;
    selectedAlbum = playingAlbum;
    renderedAlbum = null;
    renderAlbumHeader();
    renderTrackList();
    virtualGrid.refresh();
    virtualGrid.scrollToSelected();
    if (isMobile()) {
      renderMobileDrawer(playingAlbum);
      openMobileDrawer();
    }
  };
  playerCover?.addEventListener('click', mostrarAlbumTocando);
  // No celular o toque no título já abre o overlay do que está tocando (.now-playing-compact).
  document.getElementById('player-title')?.addEventListener('click', () => { if (!isMobile()) mostrarAlbumTocando(); });

  audio = document.getElementById('audio');
  audioReserva = Object.assign(document.createElement('audio'), { preload: 'auto' });
  audioReserva.dataset.reserva = '';
  audio.after(audioReserva);

  const overlayBtnPlay = document.getElementById('overlay-btn-play');
  const setLoading = on => {
    _btnPlay?.classList.toggle('loading', on);
    overlayBtnPlay?.classList.toggle('loading', on);
  };

  window.anunciarSom?.(audio);    // /atlas keeps quiet while this plays; another tab playing pauses it
  window.anunciarSom?.(audioReserva);
  // Which grid card holds the current track (its ▶ turns into ⏸ while it plays).
  const markPlayingCard = () => {
    document.body.classList.toggle('is-playing', !audio.paused);
    for (const el of document.querySelectorAll('#albums-list .album-item')) {
      const a = filteredAlbums[el.dataset.albumIdx];
      el.classList.toggle('playing-album', !!(a && currentTrack && a.tracks.includes(currentTrack)));
    }
  };
  ouvirAudio('play', markPlayingCard);
  ouvirAudio('pause', markPlayingCard);
  ouvirAudio('play',     () => {
    (_btnPlay ??= document.getElementById('btn-play'))?.classList.add('playing');
    overlayBtnPlay?.classList.add('playing');
    _btnPlay?.classList.remove('autoplay-blocked');
    _btnPlay?.setAttribute('aria-label', 'Pausar');
    overlayBtnPlay?.setAttribute('aria-label', 'Pausar');
  });
  ouvirAudio('pause',    () => {
    _playRequested = false;
    (_btnPlay ??= document.getElementById('btn-play'))?.classList.remove('playing');
    overlayBtnPlay?.classList.remove('playing');
    _btnPlay?.setAttribute('aria-label', 'Reproduzir');
    overlayBtnPlay?.setAttribute('aria-label', 'Reproduzir');
    savePlaybackPosition(currentTrack, audio);
  });
  ouvirAudio('waiting',  () => setLoading(true));
  ouvirAudio('stalled',  () => setLoading(true));
  ouvirAudio('canplay',  () => setLoading(false));
  ouvirAudio('playing',  () => { setLoading(false); _consecutiveErrors = 0; });
  const MAX_CONSECUTIVE_ERRORS = 3;
  // When the network comes back with a track stuck on an error the listener had asked to
  // hear, pick it up again (a retry toast may still be up; this saves the tap).
  let _retomarAoReconectar = false;
  window.addEventListener('online', () => {
    if (!_retomarAoReconectar || !currentTrack) return;
    _retomarAoReconectar = false;
    hideToast();
    retomarFaixa(currentTrack);
  });

  // `jaClassificada`: o vigia abaixo já perguntou ao servidor (o WebKit não deu erro nenhum).
  async function falhaDeAudio(jaClassificada) {
    setLoading(false);
    if (!currentTrack || !_playRequested) return;
    if (window.__visorRecarregando) return;     // o visor do som recarregando a faixa em modo CORS (js/player-visor.js)
    const errored = currentTrack;
    const src = audio.currentSrc || audio.src;
    const mediaCode = audio.error?.code;
    _consecutiveErrors++;
    const kind = jaClassificada || await classifyAudioError(src, mediaCode);
    if (currentTrack !== errored) return;   // the listener moved on while we asked
    // Arquivo vazio é defeito da faixa, não sinal de CDN fora: não conta para a pausa por erros seguidos.
    if (kind === 'empty') _consecutiveErrors = 0;
    const retry = { label: 'Tentar de novo', onClick: () => { _consecutiveErrors = 0; retomarFaixa(errored); } };
    // A server error or a file that exists but failed (a stall that already cleared): load it again, quietly, from
    // the same second, before skipping, warning or reporting anything.
    if (kind === 'server' || kind === 'unplayable') {
      if (_retentativa.track !== errored) _retentativa = { track: errored, n: 0, em: 0 };
      if (_retentativa.n < RETENTATIVAS_MS.length) {
        const espera = RETENTATIVAS_MS[_retentativa.n++];
        _retentativa.em = _ultimaPosicao.track === errored ? _ultimaPosicao.t : 0;
        _consecutiveErrors--;
        setLoading(true);
        // Not _playRequested: the browser's own 'pause' after a failed play() clears it. The listener picking another
        // track, or pressing play (a fresh load clears audio.error), is what cancels the retry.
        setTimeout(() => {
          if (currentTrack === errored && (audio.error || audio.readyState === 0)) retomarFaixa(errored);
        }, espera);
        return;
      }
    }
    if (kind === 'offline') {
      _retomarAoReconectar = true;
      showToast('Sem conexão — a faixa volta quando a rede voltar', 15000, { action: retry });
      return;
    }
    // Several tracks failing in a row usually means the proxy/network is down,
    // not that individual files are broken — stop thrashing through the whole
    // library and tell the user instead of silently skipping forever.
    reportPlaybackError(errored, _consecutiveErrors >= MAX_CONSECUTIVE_ERRORS);
    if (kind === 'missing' || kind === 'empty') {
      unavailableTracks.add(errored);
      const idx = selectedAlbum?.tracks.indexOf(errored) ?? -1;
      if (idx >= 0) {
        for (const li of document.querySelectorAll(`#track-list [data-track-idx="${idx}"], #drawer-track-list [data-track-idx="${idx}"]`)) {
          li.classList.add('unavailable');
          li.title = kind === 'empty' ? 'Arquivo vazio no servidor' : 'Arquivo indisponível no servidor';
        }
      }
    }
    if (_consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      audio.pause();
      showToast('Vários erros de reprodução seguidos — reprodução pausada', 15000, { action: retry });
      return;
    }
    if (kind === 'missing' || kind === 'empty' || kind === 'unplayable') {
      showToast(kind === 'missing' ? `Faixa indisponível: ${errored.title} — pulando…`
        : kind === 'empty' ? `Faixa vazia: ${errored.title} — pulando…`
        : `Não foi possível tocar: ${errored.title} — pulando…`);
      // Only auto-skip if the user hasn't already moved on (manually picked another
      // track) and this track's error is still the audio element's current state —
      // otherwise a stale timeout can yank the user off a track they just chose.
      setTimeout(() => {
        if (currentTrack === errored && (audio.error || audio.readyState === 0)) playNext();
      }, 1500);
      return;
    }
    const msg = kind === 'limited' ? 'Muitos pedidos ao servidor — espere alguns segundos'
      : kind === 'blocked' ? 'O servidor recusou a faixa'
      : 'Servidor de áudio indisponível';
    showToast(msg, 15000, { action: retry });
  }
  ouvirAudio('error', () => falhaDeAudio());

  // O WebKit (Safari, todo navegador no iPhone) não dispara 'error' para um MP3 de 0 bytes: fica para sempre em
  // networkState LOADING com readyState 0, e a faixa "toca" muda sem pular. Se a faixa pedida segue sem dado
  // nenhum depois de VIGIA_MS, pergunta ao servidor; só uma resposta definitiva (vazia, 404) conta como falha.
  // Rede lenta dá 200 com tamanho, e aí se continua esperando.
  const VIGIA_MS = 3000;
  let _vigia = 0;
  const vigiar = () => {
    clearTimeout(_vigia);
    if (!_playRequested || audio.readyState > 0) return;
    const track = currentTrack, src = audio.currentSrc || audio.src;
    _vigia = setTimeout(async () => {
      if (currentTrack !== track || (audio.currentSrc || audio.src) !== src || audio.readyState > 0 || audio.error) return;
      const kind = await classifyAudioError(src, undefined);
      if ((kind === 'empty' || kind === 'missing') && currentTrack === track && audio.readyState === 0 && !audio.error) falhaDeAudio(kind);
    }, VIGIA_MS);
  };
  ouvirAudio('waiting', vigiar);
  ouvirAudio('loadstart', vigiar);
  ouvirAudio('loadedmetadata', () => clearTimeout(_vigia));

  const progressFill = document.querySelector('#progress-fill');
  const mainProgressBar = document.getElementById('main-progress-bar');
  const overlayProgressFill = document.getElementById('overlay-progress-fill');
  const overlayTimeCurrent = document.getElementById('overlay-time-current');
  const overlayTimeDuration = document.getElementById('overlay-time-duration');
  const timeCurrentEl = document.getElementById('time-current');

  // timeupdate fires ~4–60×/s. Only the progress-bar width needs that resolution;
  // the time label and mediaSession position change at most once per second, so gate
  // those on the integer-second boundary to skip the per-tick text writes and DOM query.
  let _lastWholeSecond = -1;
  ouvirAudio('timeupdate', () => {
    // 'stalled'/'waiting' can fire mid-playback without a matching 'canplay'/'playing'
    // to clear them (readyState never actually drops), leaving the spinner stuck even
    // though audio is audibly advancing — timeupdate only fires while it truly is.
    if (!audio.paused) setLoading(false);
    const percent = (audio.currentTime / audio.duration) * 100 || 0;
    progressFill.style.width = percent + '%';
    mainProgressBar.classList.toggle('has-progress', percent > 0);
    mainProgressBar.setAttribute('aria-valuenow', Math.round(percent));
    if (overlayProgressFill) overlayProgressFill.style.width = percent + '%';

    const whole = Math.floor(audio.currentTime);
    if (!audio.paused && audio.currentTime > 0 && currentTrack) {
      _ultimaPosicao = { track: currentTrack, t: audio.currentTime };
      // 10 s of real playback after a retry: the track is healthy again, the next failure gets fresh retries
      if (_retentativa.track === currentTrack && audio.currentTime > _retentativa.em + 10) _retentativa = { track: null, n: 0, em: 0 };
    }
    if (whole === _lastWholeSecond) return;
    _lastWholeSecond = whole;
    aquecerProxima(audio);
    const cur = formatTime(audio.currentTime);
    if (timeCurrentEl) timeCurrentEl.textContent = cur;
    if (overlayTimeCurrent) overlayTimeCurrent.textContent = cur;
    if ('mediaSession' in navigator && audio.duration && !isNaN(audio.duration)) {
      try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: audio.currentTime }); } catch (_) {}
    }
    // localStorage writes are synchronous main-thread work — every 5s is plenty;
    // pause and pagehide handlers cover the exact position on stop/close.
    if (whole % 5 === 0) savePlaybackPosition(currentTrack, audio);
  });

  window.addEventListener('pagehide', () => savePlaybackPosition(currentTrack, audio));

  ouvirAudio('loadedmetadata', () => {
    const dur = formatTime(audio.duration);
    (_timeDurationLbl ??= document.getElementById('time-duration')).textContent = dur;
    if (overlayTimeDuration) overlayTimeDuration.textContent = dur;
    // Guard against stale/aborted loads (rapid track switching): only trust this
    // event if it matches the track currently loaded and reports a real duration,
    // otherwise a race can zero out a good ID3-derived duration in the cache.
    if (currentTrack && audio.src === `${BASE_URL}/${currentTrack.file}` && isFinite(audio.duration) && audio.duration > 0) {
      durationCache.set(currentTrack.file, audio.duration);
      if (selectedAlbum) {
        const idx = selectedAlbum.tracks.indexOf(currentTrack);
        if (idx >= 0) updateDurationInDOM(currentTrack, idx);
      }
    }
  });

  ouvirAudio('ended', playNext);

  // Singleton player across tabs: pause this tab when another tab starts playing.
  // BroadcastChannel's constructor can throw SecurityError in Firefox when
  // storage access is restricted (private browsing, strict tracking
  // protection, storage disabled) — this is an optional convenience, so
  // degrade silently instead of surfacing an uncaught error.
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const TAB_ID = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);
      const playerChannel = new BroadcastChannel('tocador-player');
      ouvirAudio('play', () => playerChannel.postMessage({ tabId: TAB_ID }));
      playerChannel.onmessage = ({ data }) => {
        if (data?.tabId !== TAB_ID) audio.pause();
      };
    } catch (_) {}
  }

  _btnPlay?.addEventListener('click', function () {
    if (audio.paused) {
      if (!currentTrack) {
        if (selectedAlbum?.tracks.length > 0) {
          playTrack(selectedAlbum.tracks[0]);
        } else if (filteredAlbums.length > 0) {
          selectedAlbum = filteredAlbums[0];
          virtualGrid.refresh();
          renderAlbumHeader();
          renderTrackList();
          playTrack(selectedAlbum.tracks[0]);
        }
      } else {
        safePlay(audio);
        (_btnPlay ??= document.getElementById('btn-play'))?.classList.add('playing');
      }
    } else {
      if (selectedAlbum && currentTrack && !selectedAlbum.tracks.includes(currentTrack)) {
        playTrack(selectedAlbum.tracks[0]);
      } else {
        audio.pause();
      }
    }
  });

  document.getElementById('btn-prev')?.addEventListener('click', playPrevious);
  document.getElementById('btn-next')?.addEventListener('click', playNext);

  // Mobile now-playing overlay
  const overlay = document.getElementById('now-playing-overlay');
  const overlayProgressBar = document.getElementById('overlay-progress-bar');
  document.querySelector('.now-playing-compact')?.addEventListener('click', () => {
    if (isMobile() && currentTrack) overlay?.classList.add('open');
  });
  document.getElementById('overlay-close')?.addEventListener('click', () => overlay?.classList.remove('open'));
  document.getElementById('overlay-btn-prev')?.addEventListener('click', playPrevious);
  document.getElementById('overlay-btn-next')?.addEventListener('click', playNext);
  overlayBtnPlay?.addEventListener('click', () => _btnPlay?.click());

  // Media Session action handlers
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => safePlay(audio));
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', playPrevious);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
    navigator.mediaSession.setActionHandler('seekbackward', ({ seekOffset = 10 }) => { audio.currentTime = Math.max(0, audio.currentTime - seekOffset); });
    navigator.mediaSession.setActionHandler('seekforward', ({ seekOffset = 10 }) => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + seekOffset); });
    navigator.mediaSession.setActionHandler('seekto', ({ seekTime }) => { audio.currentTime = seekTime; });
  }

  document.getElementById('drawer-close')?.addEventListener('click', closeMobileDrawer);
  document.getElementById('btn-tracklist')?.addEventListener('click', toggleMobileDrawer);

  const btnShuffle = document.getElementById('btn-shuffle');
  const btnShuffleMobile = document.getElementById('btn-shuffle-mobile');
  const btnRepeat = document.getElementById('btn-repeat');
  const volumeSlider = document.getElementById('volume-slider');

  function applyRepeatMode(mode) {
    repeatMode = mode;
    audio.loop = (mode === 'one');
    const isActive = mode !== 'off';
    btnRepeat?.classList.toggle('active', isActive);
    const titles = { off: 'Repetir', one: 'Repetir faixa', all: 'Repetir álbum' };
    const labels = { off: 'Repetir: desativado', one: 'Repetir faixa: ativado', all: 'Repetir álbum: ativado' };
    if (btnRepeat) {
      btnRepeat.title = titles[mode];
      btnRepeat.setAttribute('aria-label', labels[mode]);
      btnRepeat.setAttribute('aria-pressed', String(isActive));
    }
    try { localStorage.setItem('tocador-repeat', mode); } catch {}
  }

  function applyShuffle(val) {
    shuffleOn = val;
    _shufflePronto = null;
    btnShuffle?.classList.toggle('active', shuffleOn);
    btnShuffleMobile?.classList.toggle('active', shuffleOn);
    if (btnShuffle) {
      btnShuffle.setAttribute('aria-pressed', String(shuffleOn));
      btnShuffle.setAttribute('aria-label', shuffleOn ? 'Modo aleatório: ativado' : 'Modo aleatório: desativado');
    }
    if (btnShuffleMobile) {
      btnShuffleMobile.setAttribute('aria-pressed', String(shuffleOn));
      btnShuffleMobile.setAttribute('aria-label', shuffleOn ? 'Modo aleatório: ativado' : 'Modo aleatório: desativado');
    }
    try { localStorage.setItem('tocador-shuffle', shuffleOn); } catch {}
  }

  const volumeIcon = document.getElementById('volume-icon');
  let _preMuteVolume = 1;

  function setVolume(vol) {
    audio.volume = vol;
    if (volumeSlider) volumeSlider.value = vol;
    if (_volumeWave) _volumeWave.style.display = vol === 0 ? 'none' : '';
    volumeIcon?.setAttribute('aria-label', vol === 0 ? 'Ativar som' : 'Silenciar');
    try { localStorage.setItem('tocador-volume', vol); } catch {}
  }

  // Restore persisted state
  applyShuffle(localStorage.getItem('tocador-shuffle') === 'true');
  applyRepeatMode(localStorage.getItem('tocador-repeat') || 'off');
  const savedVolume = parseFloat(localStorage.getItem('tocador-volume') ?? '1');
  if (savedVolume > 0) _preMuteVolume = savedVolume;
  setVolume(savedVolume);

  document.getElementById('btn-play-saved')?.addEventListener('click', toggleSavedQueue);
  document.getElementById('share-artist')?.addEventListener('click', () => { if (activeArtist) shareArtist(activeArtist); else if (activeGenre) shareGenre(activeGenre); });
  document.getElementById('play-artist')?.addEventListener('click', toggleArtistQueue);
  document.getElementById('share-saved')?.addEventListener('click', shareSaved);
  document.querySelectorAll('.album-generos').forEach(d => d.addEventListener('toggle', () => fillAlbumGenres(d)));
  document.querySelectorAll('.album-instrumentos').forEach(d => d.addEventListener('toggle', () => fillAlbumInstrumentos(d)));
  document.querySelectorAll('.album-parecidos').forEach(d => d.addEventListener('toggle', () => fillAlbumParecidos(d)));
  // One accordion open at a time: <details name> does it natively; this covers browsers that predate it.
  const ACORDEOES = '.album-generos, .album-instrumentos, .album-parecidos';
  document.querySelectorAll(ACORDEOES).forEach(d => d.addEventListener('toggle', () => {
    if (!d.open) return;
    for (const o of d.parentElement.querySelectorAll(ACORDEOES)) if (o !== d && o.parentElement === d.parentElement) o.open = false;
  }));
  // Turning shuffle on with nothing playing starts a random track from what the grid shows.
  const toggleShuffle = () => {
    applyShuffle(!shuffleOn);
    if (shuffleOn && audio.paused) playNext();
  };
  btnShuffle?.addEventListener('click', toggleShuffle);
  document.getElementById('playlist-play')?.addEventListener('click', () => playSharedPlaylist(false, applyShuffle));
  document.getElementById('playlist-shuffle')?.addEventListener('click', () => playSharedPlaylist(true, applyShuffle));
  btnShuffleMobile?.addEventListener('click', toggleShuffle);

  btnRepeat?.addEventListener('click', () => {
    applyRepeatMode(repeatMode === 'off' ? 'one' : repeatMode === 'one' ? 'all' : 'off');
  });

  volumeSlider?.addEventListener('input', () => {
    const vol = parseFloat(volumeSlider.value);
    if (vol > 0) _preMuteVolume = vol;
    setVolume(vol);
  });

  // Clicking the volume icon toggles mute, restoring the previous level on unmute
  const toggleMute = () => setVolume(audio.volume > 0 ? 0 : _preMuteVolume);
  volumeIcon?.addEventListener('click', toggleMute);
  volumeIcon?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleMute(); }
  });

  function seekFromClient(clientX, barEl) {
    // audio.duration can be Infinity (unknown-length stream) or the bar can have zero
    // width if it seeked before layout — both slip past a bare `!audio.duration` check
    // and multiply out to a bogus, effectively-infinite currentTime.
    if (!isFinite(audio.duration) || audio.duration <= 0) return;
    const rect = barEl.getBoundingClientRect();
    if (!rect.width) return;
    audio.currentTime = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * audio.duration;
  }

  // A touch drag moves the fill under the finger and seeks once, on touchend: seeking on every touchmove
  // fired one Range request per move on phones. null = nothing to seek to (no duration yet).
  function previewSeek(clientX, barEl) {
    if (!isFinite(audio.duration) || audio.duration <= 0) return null;
    const rect = barEl.getBoundingClientRect();
    if (!rect.width) return null;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    barEl.style.setProperty('--preview-pct', pct);
    barEl.classList.add('previewing');
    return pct * audio.duration;
  }
  function endPreview(barEl) {
    barEl.classList.remove('previewing');
    barEl.style.removeProperty('--preview-pct');
  }

  [mainProgressBar, overlayProgressBar].forEach(bar => {
    if (!bar) return;
    bar.addEventListener('click', e => seekFromClient(e.clientX, bar));
    let pendingSeek = null;
    bar.addEventListener('touchstart', e => { e.preventDefault(); pendingSeek = previewSeek(e.touches[0].clientX, bar); }, { passive: false });
    bar.addEventListener('touchmove',  e => { e.preventDefault(); pendingSeek = previewSeek(e.touches[0].clientX, bar); }, { passive: false });
    bar.addEventListener('touchend', () => { if (pendingSeek !== null) { audio.currentTime = pendingSeek; pendingSeek = null; } endPreview(bar); });
    bar.addEventListener('touchcancel', () => { pendingSeek = null; endPreview(bar); });

    // Mouse drag-to-seek. preventDefault on mousedown stops the browser from
    // starting a native text-selection drag as the pointer moves off the bar —
    // without it, dragging seeks *and* highlights whatever text is underneath.
    bar.addEventListener('mousedown', e => {
      e.preventDefault();
      seekFromClient(e.clientX, bar);
      const onMove = moveEvt => seekFromClient(moveEvt.clientX, bar);
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });

  if (_playerTitleEl && window.ResizeObserver) {
    new ResizeObserver(() => {
      if (currentTrack) checkMarquee(_playerTitleEl);
    }).observe(_playerTitleEl.closest('.player-info'));
  }

  let searchDebounce;
  _searchInput?.addEventListener('input', function () {
    const typed = this.value;
    if (typed) resetFacets('search');
    searchQuery = typed;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => { filterAlbums(); updateQueryInUrl(searchQuery.trim(), false); }, 150);
  });

  // Enter on a phone: the drawer would hide the results, and the virtual keyboard goes with the blur
  _searchInput?.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing || !isMobile()) return;
    e.preventDefault();
    clearTimeout(searchDebounce);
    filterAlbums(); updateQueryInUrl(searchQuery.trim(), false);
    closeMobileDrawer();
    this.blur();
  });

  const clearSearch = () => {
    searchQuery = '';
    activeYear = 0; updateYearInUrl(0);
    if (_searchInput) { _searchInput.value = ''; }
    filterAlbums();
    updateQueryInUrl('', false);
    _searchInput?.focus();
  };
  document.getElementById('search-clear')?.addEventListener('click', clearSearch);
  document.getElementById('empty-clear-btn')?.addEventListener('click', clearAllFilters);
  document.getElementById('clear-all-filters')?.addEventListener('click', clearAllFilters);
  // O título é o "início": limpa todos os filtros e volta o grid ao topo, sem mexer no álbum aberto nem no áudio.
  document.getElementById('app-title-text')?.addEventListener('click', clearAllFilters);

  // ── Browse panel events ─────────────────────────────────────────────────

  // Delegated click on list items
  _browseListEl?.addEventListener('click', e => {
    const item = e.target.closest('[data-value]');
    if (!item) return;
    if (item.href) {   // genre rows are links: a modified click is the browser's (new tab/window), a plain one filters here
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
    }
    selectBrowseItem(item.dataset.value, item.dataset.type);
  });

  // Keyboard nav in browse list (Up/Down arrows, Enter/Space)
  _browseListEl?.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const nodes = [..._browseListEl.querySelectorAll('.browse-item')];
      const cur = document.activeElement;
      const idx = nodes.indexOf(cur);
      const next = e.key === 'ArrowDown' ? nodes[idx + 1] : nodes[idx - 1];
      next?.focus();
    }
    if (e.key === 'Enter' || e.key === ' ') {
      const item = e.target.closest('[data-value]');
      if (item) { e.preventDefault(); selectBrowseItem(item.dataset.value); }
    }
  });

  // Tab switcher
  document.querySelectorAll('.browse-tab').forEach(btn => {
    btn.addEventListener('click', () => { if (!btn.disabled) switchBrowseTab(btn.dataset.tab); });
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const tabs = [...document.querySelectorAll('.browse-tab:not([disabled])')];
        const idx = tabs.indexOf(btn);
        const next = e.key === 'ArrowRight' ? tabs[idx + 1] : tabs[idx - 1];
        if (next) { next.focus(); switchBrowseTab(next.dataset.tab); }
      }
    });
  });

  // In-panel search
  let browseSearchDebounce;
  _browseSearchEl?.addEventListener('input', () => {
    browsePanelQuery = _browseSearchEl.value;
    clearTimeout(browseSearchDebounce);
    browseSearchDebounce = setTimeout(renderBrowsePanel, 120);
  });
  _browseClearBtn?.addEventListener('click', () => {
    browsePanelQuery = '';
    if (_browseSearchEl) _browseSearchEl.value = '';
    _updateBrowseCountUI(0);
    renderBrowsePanel();
    _browseSearchEl?.focus();
  });

  // Mobile trigger button
  document.getElementById('btn-browse')?.addEventListener('click', openBrowseDrawer);

  // Scrim tap to close
  document.getElementById('browse-scrim')?.addEventListener('click', closeBrowseDrawer);
  document.getElementById('btn-browse-close')?.addEventListener('click', closeBrowseDrawer);

  // Keyboard shortcuts help modal
  document.getElementById('btn-shortcuts')?.addEventListener('click', openShortcutsModal);
  document.getElementById('shortcuts-close')?.addEventListener('click', closeShortcutsModal);
  document.getElementById('shortcuts-scrim')?.addEventListener('click', closeShortcutsModal);

  document.addEventListener('keydown', e => {
    // Escape: close shortcuts modal OR mobile browse drawer OR clear active panel filter
    if (e.key === 'Escape') {
      if (isShortcutsModalOpen()) { closeShortcutsModal(); return; }
      if (typeof isExplorarOpen === 'function' && isExplorarOpen()) { closeExplorar(); return; }
      if (isMobile() && _browsePanelEl?.classList.contains('open')) {
        closeBrowseDrawer(); return;
      }
      if (activeGenre || activeArtist) {
        activeGenre = null; activeArtist = null;
        updateBrowseFilterInUrl(); filterAlbums(); updateBrowseSelection(); return;
      }
    }
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    switch (e.key) {
      case '?':
        e.preventDefault();
        openShortcutsModal();
        break;
      case ' ':
        e.preventDefault();
        _btnPlay?.click();
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (audio.duration) audio.currentTime = Math.max(0, audio.currentTime - 10);
        break;
      case 'n':
        if (!e.metaKey && !e.ctrlKey && !e.altKey) playNext();
        break;
      case 'p':
        if (!e.metaKey && !e.ctrlKey && !e.altKey) playPrevious();
        break;
      case '/':
        e.preventDefault();
        _searchInput?.focus();
        break;
      case 'b':
        if (!e.metaKey && !e.ctrlKey && !e.altKey) toggleBrowsePanel();
        break;
      case 'e':
        // preventDefault: o painel foca a própria busca, que receberia o "e" digitado.
        if (!e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); toggleExplorar(); }
        break;
      case 'g':
        if (!e.metaKey && !e.ctrlKey && !e.altKey && genreData) {
          if (isMobile()) openBrowseDrawer();
          switchBrowseTab('genres');
        }
        break;
    }
  });
});

// ── Service Worker (PWA) ──────────────────────────────────────────────────
// Registered after load so it never competes with the initial catalog fetch.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${APP_ROOT}sw.js`, { scope: APP_ROOT }).catch(() => {});
  });
}
