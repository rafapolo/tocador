// No pinch zoom (owner's call, 2026-12-06): iOS Safari ignores user-scalable=no, so cancel its gesture events.
(function bloquearZoom() {
  const parar = e => e.preventDefault();
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, parar, { passive: false });
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
})();

const HEARTBEAT_URL = 'https://cdn.tocador.cc/radio-heartbeat';
// navigator.webdriver catches automation frameworks (Puppeteer/Playwright/Selenium
// defaults) directly; those account for most of the "not playable" noise here —
// headless engines routinely lack a real media/codec backend, so audio.play()
// throws MediaError 4 on every track regardless of the file, not because
// anything is actually broken.
// Real Chrome/Chromium patch numbers have never exceeded ~300; the flood of
// false "not playable" reports (#546-#568) all carried spoofed UAs like
// "Chrome/56.0.4817.1447" pairing an old device with a 4-digit patch number
// that has never shipped — a randomized-UA generator, not a real browser.
const HAS_FAKE_CHROME_VERSION = /Chrome\/\d+\.\d+\.\d+\.\d{4,}/.test(navigator.userAgent);
const IS_BOT = navigator.webdriver || HAS_FAKE_CHROME_VERSION || /bot|crawl|spider|headless|googleother|google-extended|read-aloud|inspectiontool|apis-google/i.test(navigator.userAgent);

// Uncaught errors are reported by js/reporter.js (data-pagina="radio").

// Report unplayable tracks to GitHub issues via the proxy
const _reportedTracks = new Set();
// Per-track dedup alone doesn't bound total reports — a session that keeps
// hitting new albums (real binge-listening, or a crawler walking the whole
// catalog) could otherwise file one issue per track with no ceiling. #578-637
// was 60 such issues, 43 of them from one session inside 66 minutes. Cap it
// per category, like js/reporter.js already does; the server verifies each
// report against the actual file too (see proxy.js), so this is a backstop,
// not the only guard.
const MAX_PLAYBACK_REPORTS = 3;
function reportPlayback(reason) {
  if (IS_BOT || !curAlbum || !curTrack || _reportedTracks.size >= MAX_PLAYBACK_REPORTS) return;
  const key = `${curAlbum.path}/${curTrack.file}`;
  if (_reportedTracks.has(key)) return;
  _reportedTracks.add(key);
  const errCode = audio.error ? `MediaError ${audio.error.code}: ${audio.error.message}` : 'none';
  // The proxy HEADs the **Audio src:** line before filing (see proxy.js), so keep that format.
  const detalhe = [
    `**Track not playable — ${reason}**`,
    '',
    `- **Acervo:** ${acervoParam}`,
    `- **Album:** ${curAlbum.title || curAlbum.path}`,
    `- **Path:** \`${curAlbum.path}\``,
    `- **Track:** ${curTrack.title} (\`${curTrack.file}\`)`,
    `- **Audio src:** \`${curSrc || audio.src}\``,
    `- **Media error:** ${errCode}`,
  ].join('\n');
  window.reportar?.('reproducao', `not playable: ${curAlbum.path}`, detalhe, { markdown: true });
}

const ACERVOS = {
  uqt:  { data: 'https://rafapolo.github.io/uqt/data/uqt-albums.json.gz',             base_url: 'https://cdn.tocador.cc/uqt' },
  homi: { data: 'https://rafapolo.github.io/hominiscanidae/data/homi-albums.json.gz', base_url: 'https://cdn.tocador.cc/indie' },
};

const PLACEHOLDER = 'data:image/svg+xml,%3Csvg xmlns%3D"http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg" viewBox%3D"0 0 200 200"%3E%3Cdefs%3E%3ClinearGradient id%3D"grad" x1%3D"0%25" y1%3D"0%25" x2%3D"100%25" y2%3D"100%25"%3E%3Cstop offset%3D"0%25" style%3D"stop-color%3A%232a2620%3Bstop-opacity%3A1" %2F%3E%3Cstop offset%3D"100%25" style%3D"stop-color%3A%231a1814%3Bstop-opacity%3A1" %2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect fill%3D"url(%23grad)" width%3D"200" height%3D"200"%2F%3E%3Ccircle cx%3D"100" cy%3D"100" r%3D"40" fill%3D"none" stroke%3D"%23d4a574" stroke-width%3D"8"%2F%3E%3Ccircle cx%3D"100" cy%3D"100" r%3D"15" fill%3D"none" stroke%3D"%23d4a574" stroke-width%3D"2"%2F%3E%3Cpath d%3D"M 100 60 Q 120 80 120 100 Q 120 125 100 140 Q 80 125 80 100 Q 80 80 100 60" fill%3D"none" stroke%3D"%23d4a574" stroke-width%3D"3" stroke-linecap%3D"round"%2F%3E%3C%2Fsvg%3E';

let albums = [], BASE_URL = '', acervoParam = 'homi', hist = [];
let curAlbum = null, curTrack = null, curSrc = '';
const failed = new Set();
const failedTracks = new Set();

const $ = id => document.getElementById(id);
// Two <audio> elements: `audio` plays, `reserva` loads the next track while this one ends (gapless, and the
// first read of a cold S3 object, which can stall 3-27 s, happens before anyone is waiting on it). On 'ended'
// they swap. `audio` is reassigned, so every listener goes through ouvir(), which ignores the idle one.
let audio           = $('audio');
let reserva         = Object.assign(document.createElement('audio'), { preload: 'auto' });
const ouvir = (ev, fn) => { for (const el of [audio, reserva]) el.addEventListener(ev, e => { if (e.target === audio) fn(e); }); };
const widget        = $('widget');
const coverImg      = $('cover');
const titleEl       = $('track-title');
const metaEl        = $('track-meta');
const btnPlay       = $('btn-play');
const iconPlay      = $('icon-play');
const iconPause     = $('icon-pause');
const albumEl       = $('track-album');
const progressEl    = $('progress');
const fillEl        = $('progress-fill');
const timeCurrentEl = $('time-current');
const timeTotalEl   = $('time-total');

function fmtTime(s) {
  if (!isFinite(s) || s < 0) return '00:00';
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function checkMarquee(el) {
  if (!el) return;
  const existing = el.querySelector('.marquee-inner');
  if (existing) el.innerHTML = existing.innerHTML;
  el.classList.remove('marquee-active');
  el.style.removeProperty('--marquee-distance');
  el.style.removeProperty('--marquee-duration');
  requestAnimationFrame(() => {
    if (el.scrollWidth <= el.offsetWidth) return;
    const distance = el.offsetWidth - el.scrollWidth;
    const secs = Math.max(6, Math.abs(distance) / 50 / 0.75);
    el.style.setProperty('--marquee-distance', `${distance}px`);
    el.style.setProperty('--marquee-duration', `${secs.toFixed(1)}s`);
    const inner = document.createElement('span');
    inner.className = 'marquee-inner';
    inner.innerHTML = el.innerHTML;
    el.innerHTML = '';
    el.appendChild(inner);
    el.classList.add('marquee-active');
  });
}

const rand       = n => Math.floor(Math.random() * n);
function pickRandom() {
  for (let i = 0; i < 20; i++) {
    const a = albums[rand(albums.length)];
    const t = a.tracks[rand(a.tracks.length)];
    if (!failedTracks.has(`${a.path}/${t.file}`) && !faixaIndisponivel(BASE_URL, a.path, t.file)) return { album: a, track: t };
  }
  const a = albums[rand(albums.length)];
  return { album: a, track: a.tracks[rand(a.tracks.length)] };
}

function coverURL(album) {
  return (album.has_cover === false || failed.has(album.path))
    ? PLACEHOLDER
    : `${BASE_URL}/${encodeURIComponent(album.path)}/capa-min.jpg`;
}

function setPlaying(on) {
  iconPlay.style.display  = on ? 'none' : '';
  iconPause.style.display = on ? '' : 'none';
  btnPlay.setAttribute('aria-label', on ? 'Pausar' : 'Tocar');
}

function setLoading(on) {
  btnPlay.classList.toggle('btn-loading', on);
}

function esc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

function showTrack(album, track) {
  curAlbum = album;
  curTrack = track;
  titleEl.textContent = track.title;
  const artist = track.artists || album.artist || '';
  const artistHTML = artist
    ? `<span class="artist-link" data-artist="${esc(artist)}">${esc(artist)}</span>`
    : '';
  metaEl.innerHTML = artistHTML;
  const albumPart = album.title
    ? `<span class="album-link" data-path="${esc(album.path)}">${esc(album.title)}</span>`
    : '';
  albumEl.innerHTML = [albumPart, esc(album.year)].filter(Boolean).join(' • ');
  timeCurrentEl.textContent = '00:00';
  timeTotalEl.textContent   = '00:00';
  checkMarquee(titleEl);
  checkMarquee(metaEl);
  checkMarquee(albumEl);
  const url = coverURL(album);
  if (coverImg.src !== url) coverImg.src = url;
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title, artist, album: album.title,
      artwork: url.startsWith('data:') ? [] : [{ src: url }],
    });
    navigator.mediaSession.setActionHandler('previoustrack', prev);
    navigator.mediaSession.setActionHandler('nexttrack', next);
    navigator.mediaSession.setActionHandler('seekbackward', ({ seekOffset = 10 }) => { audio.currentTime = Math.max(0, audio.currentTime - seekOffset); });
    navigator.mediaSession.setActionHandler('seekforward',  ({ seekOffset = 10 }) => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + seekOffset); });
    navigator.mediaSession.setActionHandler('seekto', ({ seekTime }) => { audio.currentTime = seekTime; });
  }
}

const controlsEl  = $('controls');
const offlineEl   = $('offline-msg');
const tapOverlay  = $('tap-overlay');
let loadTimer     = null;
let timeoutStreak = 0;

function clearLoadTimer() {
  if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
}

function onLoadTimeout() {
  loadTimer = null;
  curSrc = '';
  timeoutStreak++;
  if (timeoutStreak >= 5) {
    fatalError();
  } else {
    aviso(semInternet() ? 'sem internet, tentando de novo…' : 'o servidor demorou, indo para a próxima…');
    next();
  }
}

// A short line under the controls telling the listener why the music stopped. It must not blame their
// connection when the stall is ours: on 2026-11-23 a probe found Hetzner's S3 holding ~5% of first reads of a
// cold object for 3-27 s, in both buckets (#669 came from a 10 Mbps listener). "sem internet" only when the
// browser says it is offline or its own HEAD can't reach the CDN at all.
const semInternet = () => navigator.onLine === false;
function aviso(texto) {
  offlineEl.textContent = texto || '';
  offlineEl.classList.toggle('visible', !!texto);
}

function fatalError() {
  clearLoadTimer();
  setLoading(false);
  controlsEl.style.display = 'none';
  aviso(semInternet() ? 'sem conexão com a internet' : 'o servidor não está respondendo, tente de novo em instantes');
  titleEl.textContent  = '';
  metaEl.innerHTML     = '';
  albumEl.innerHTML    = '';
}

const srcDe = (album, track) => `${BASE_URL}/${encodeURIComponent(album.path)}/${encodeURIComponent(track.file)}`;

// The next random track, already loading in `reserva`. Picked when the current one has under PROXIMA_S seconds
// left: early enough to ride out an S3 stall, late enough that a listener skipping around downloads nothing extra.
const PROXIMA_S = 45;
let proxima = null;
function prepararProxima() {
  if (proxima || !albums.length) return;
  let p = pickRandom();
  for (let i = 0; i < 5 && p.track === curTrack; i++) p = pickRandom();   // never the one playing now
  if (p.track === curTrack) return;
  proxima = { ...p, src: srcDe(p.album, p.track) };
  reserva.src = proxima.src;
  reserva.load();
}
function descartarProxima() {
  proxima = null;
  reserva.removeAttribute('src');
  reserva.load();
}

function playTrack(album, track) {
  showTrack(album, track);
  const src = srcDe(album, track);
  let trocou = false;
  if (proxima && proxima.src === src && curSrc !== src && !reserva.error) {
    // pause the old one first, so other tabs hear "stopped" then "playing" (som-abas.js), not the reverse
    const velho = audio;
    audio = reserva; reserva = velho; proxima = null;
    velho.pause();
    velho.removeAttribute('src');
    velho.load();
    curSrc = src;
    trocou = true;
    if (isFinite(audio.duration)) timeTotalEl.textContent = fmtTime(audio.duration);
  } else {
    if (proxima) descartarProxima();
    if (curSrc !== src) { curSrc = src; audio.src = src; audio.load(); }
  }
  setLoading(true);
  clearLoadTimer();
  loadTimer = setTimeout(onLoadTimeout, 15000);
  const el = audio;
  el.play().catch(err => {
    if (err?.name !== 'NotAllowedError' || el !== audio) return;
    // iOS with the screen locked may refuse play() on an element the listener never touched. The other one was
    // playing a moment ago: load the track there instead, like the radio did before it had two.
    if (trocou) {
      audio = reserva; reserva = el;
      reserva.removeAttribute('src'); reserva.load();
      audio.src = src; audio.load();
      audio.play().catch(e => { if (e?.name === 'NotAllowedError' && audio.src === src) { clearLoadTimer(); setLoading(false); tapOverlay.classList.add('visible'); } });
      return;
    }
    clearLoadTimer(); setLoading(false); tapOverlay.classList.add('visible');
  });
}

function pushHist() {
  if (!curAlbum || !curTrack) return;
  hist.push({ album: curAlbum, track: curTrack });
  if (hist.length > 50) hist.shift();
}

function next() { pushHist(); const p = proxima || pickRandom(); playTrack(p.album, p.track); }
function prev() { if (hist.length) { const p = hist.pop(); playTrack(p.album, p.track); } }

function startPlay() {
  if (!curTrack) return;
  tapOverlay.classList.remove('visible');
  // Nothing loaded (a failed track waiting for its retry) or a failed load: play() alone would be refused in silence.
  // Asked before `paused`, which stays false after a load that failed: the tap then "paused" the silence.
  if (!curSrc || audio.error) { curSrc = ''; playTrack(curAlbum, curTrack); return; }
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
}
btnPlay.addEventListener('click', e => { e.currentTarget.blur(); startPlay(); });
tapOverlay.addEventListener('click', startPlay);
tapOverlay.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startPlay(); } });
$('btn-next').addEventListener('click', e => { e.currentTarget.blur(); next(); });
$('btn-prev').addEventListener('click', e => { e.currentTarget.blur(); prev(); });

metaEl.addEventListener('click', e => {
  const link = e.target.closest('.artist-link');
  if (!link) return;
  window.open(`/?acervo=${encodeURIComponent(acervoParam)}&q=${encodeURIComponent(link.dataset.artist)}`, '_blank');
});

albumEl.addEventListener('click', e => {
  const link = e.target.closest('.album-link');
  if (!link) return;
  window.open(`/?acervo=${encodeURIComponent(acervoParam)}&album=${encodeURIComponent(link.dataset.path)}`, '_blank');
});

// Pause radio when main player starts (and vice-versa).
// BroadcastChannel's constructor can throw SecurityError in Firefox when
// storage access is restricted (private browsing, strict tracking
// protection, storage disabled) — this is an optional convenience, so
// degrade silently instead of surfacing an uncaught error.
if (typeof BroadcastChannel !== 'undefined') {
  try {
    const TAB_ID = crypto.randomUUID?.() ?? (Math.random().toString(36).slice(2) + Date.now().toString(36));
    const ch = new BroadcastChannel('tocador-player');
    ouvir('play', () => ch.postMessage({ tabId: TAB_ID }));
    ch.onmessage = ({ data }) => { if (data?.tabId !== TAB_ID) audio.pause(); };
  } catch (_) {}
}

// "Listening now" presence — a heartbeat every ~15s while audio is actually
// playing, counted server-side in radioListeners (see proxy.js) and surfaced
// at cdn.tocador.cc/metrics. LISTENER_ID is per page load, not persisted:
// a reload is a new listener, same as a real new connection would be.
// Each heartbeat also folds into two 24h rolling stats server-side (metrics'
// last_24h): every heartbeat (including the stop beacon) marks this id as a
// viewer; a `track: true` flag — sent once per distinct track, from the
// dedup below — increments played_tracks.
const LISTENER_ID = crypto.randomUUID?.() ?? (Math.random().toString(36).slice(2) + Date.now().toString(36));
const HEARTBEAT_INTERVAL_MS = 15000;
let heartbeatTimer = null;
let lastHeartbeatTrackKey = null; // dedup: one `track: true` per distinct track, not per heartbeat tick
function sendHeartbeat(stop, newTrack) {
  if (IS_BOT) return;
  const payload = { id: LISTENER_ID };
  if (stop) payload.stop = true;
  if (newTrack) payload.track = true;
  const body = JSON.stringify(payload);
  // sendBeacon survives page teardown; fetch(keepalive) doesn't need to.
  if (stop && navigator.sendBeacon) { navigator.sendBeacon(HEARTBEAT_URL, new Blob([body], { type: 'application/json' })); return; }
  fetch(HEARTBEAT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'omit' }).catch(() => {});
}
function startHeartbeat() {
  const key = curAlbum && curTrack ? `${curAlbum.path}/${curTrack.file}` : null;
  const newTrack = !!key && key !== lastHeartbeatTrackKey;
  if (newTrack) lastHeartbeatTrackKey = key;
  if (heartbeatTimer) { if (newTrack) sendHeartbeat(false, true); return; }
  sendHeartbeat(false, newTrack);
  heartbeatTimer = setInterval(() => sendHeartbeat(false), HEARTBEAT_INTERVAL_MS);
}
function stopHeartbeat() {
  if (!heartbeatTimer) return;
  clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  sendHeartbeat(true);
}
window.addEventListener('pagehide', stopHeartbeat);

window.anunciarSom?.(audio);
window.anunciarSom?.(reserva);
ouvir('play', () => { setPlaying(true); tapOverlay.classList.remove('visible'); startHeartbeat(); });
ouvir('pause', () => { setPlaying(false); setLoading(false); stopHeartbeat(); });
ouvir('playing', () => {
  clearLoadTimer(); timeoutStreak = 0; setLoading(false);
  if (controlsEl.style.display !== 'none') aviso('');
});
ouvir('waiting', () => setLoading(true));
ouvir('stalled', () => setLoading(true));
ouvir('canplay', () => { clearLoadTimer(); setLoading(false); });
ouvir('ended', next);
// src → silent retries already spent on it. Two, after 1.5 s and 5 s: S3 stalled on single objects for seconds on
// 2026-11-20, and one retry 500 ms later still landed inside the stall (#646-#656 were all such tracks).
const _retriedSrcs = new Map();
const RETENTATIVAS_MS = [1500, 5000];
ouvir('error', () => {
  clearLoadTimer();
  setLoading(false);
  const failedSrc = curSrc || audio.src;
  const errCode = audio.error?.code ?? null;
  // A lone failure is usually a transient network blip (dropped mobile
  // connection, brief proxy/S3 hiccup) rather than a genuinely broken file —
  // #569-577 were all different tracks/albums/browsers with nothing in
  // common, and every reported file decodes cleanly when fetched directly.
  // Retry the same track once with a fresh load() before writing it off.
  const gastas = _retriedSrcs.get(failedSrc) ?? 0;
  if (failedSrc && curAlbum && curTrack && gastas < RETENTATIVAS_MS.length) {
    _retriedSrcs.set(failedSrc, gastas + 1);
    if (_retriedSrcs.size > 500) _retriedSrcs.delete(_retriedSrcs.keys().next().value);
    const album = curAlbum, track = curTrack;
    curSrc = '';
    setLoading(true);
    aviso(semInternet() ? 'sem internet, tentando de novo…' : 'o servidor está lento, tentando de novo…');
    // only if the listener is still on it: a skip in the meantime moved curTrack on
    setTimeout(() => { if (curTrack === track && !curSrc) playTrack(album, track); }, RETENTATIVAS_MS[gastas]);
    return;
  }
  // Only report the first error in a streak: once rate-limited or offline,
  // every subsequent random track fails too, and it's the same root cause,
  // not N distinct broken tracks — reporting all of them is just noise.
  const shouldReport = timeoutStreak === 0;
  if (errCode === 4 && curAlbum && curTrack) failedTracks.add(`${curAlbum.path}/${curTrack.file}`);
  curSrc = '';
  timeoutStreak++;
  if (timeoutStreak >= 5) { fatalError(); return; }
  if (!albums.length) return;
  // Offline: skipping would only burn through tracks that can't load either. Wait for the network and resume
  // this same track.
  if (semInternet()) {
    const album = curAlbum, track = curTrack;
    aviso('sem internet, a rádio volta quando a conexão voltar');
    window.addEventListener('online', () => { if (curTrack === track && !curSrc) { timeoutStreak = 0; playTrack(album, track); } }, { once: true });
    return;
  }
  // Verify with a HEAD request before reporting or retrying: a 429 here means
  // we're rate-limited, not that this track is actually broken — retrying
  // immediately would just hit the same limit on the next random track, so
  // don't report (it'd blame an innocent file) and back off per Retry-After
  // instead of hammering the bucket every 500ms.
  fetch(failedSrc, { method: 'HEAD' }).then(r => {
    if (r.status === 429) {
      const retryAfter = Math.min(10, Number(r.headers.get('retry-after')) || 2) * 1000;
      setTimeout(next, retryAfter);
      return;
    }
    // 504 = the proxy gave up waiting on S3 (a stall on our side). Any other answer: the file itself.
    aviso(r.status === 504 ? 'o servidor está lento, indo para a próxima…' : 'essa faixa não abriu, indo para a próxima…');
    if (shouldReport) reportPlayback(`audio error (MediaError ${errCode ?? '?'})`);
    setTimeout(next, 500);
  }).catch(() => {
    // the browser couldn't reach the CDN at all, not even for a HEAD: that one is the listener's connection
    aviso('sem conexão com o servidor, verifique sua internet');
    setTimeout(next, 500);
  });
});

ouvir('durationchange', () => {
  timeTotalEl.textContent = fmtTime(audio.duration);
});

ouvir('timeupdate', () => {
  if (audio.duration) {
    fillEl.style.width = (audio.currentTime / audio.duration * 100) + '%';
    if ('mediaSession' in navigator && !isNaN(audio.duration)) {
      try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: audio.currentTime }); } catch (_) {}
    }
  }
  timeCurrentEl.textContent = fmtTime(audio.currentTime);
  if (!proxima && !audio.paused && audio.duration - audio.currentTime <= PROXIMA_S) prepararProxima();
});

function seekFromClient(clientX) {
  if (!audio.duration) return;
  const r = progressEl.getBoundingClientRect();
  audio.currentTime = Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * audio.duration;
}
// A touch drag moves the fill under the finger and seeks once, on touchend (one Range request, not one per move).
function previewSeek(clientX) {
  if (!audio.duration) return null;
  const r = progressEl.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  progressEl.style.setProperty('--preview-pct', pct);
  progressEl.classList.add('previewing');
  return pct * audio.duration;
}
function endPreview() {
  progressEl.classList.remove('previewing');
  progressEl.style.removeProperty('--preview-pct');
}
let pendingSeek = null;
progressEl.addEventListener('click', e => seekFromClient(e.clientX));
progressEl.addEventListener('touchstart', e => { e.preventDefault(); pendingSeek = previewSeek(e.touches[0].clientX); }, { passive: false });
progressEl.addEventListener('touchmove',  e => { e.preventDefault(); pendingSeek = previewSeek(e.touches[0].clientX); }, { passive: false });
progressEl.addEventListener('touchend', () => { if (pendingSeek !== null) { audio.currentTime = pendingSeek; pendingSeek = null; } endPreview(); });
progressEl.addEventListener('touchcancel', () => { pendingSeek = null; endPreview(); });

coverImg.addEventListener('error', () => {
  if (curAlbum) failed.add(curAlbum.path);
  coverImg.src = PLACEHOLDER;
});

// Belt-and-suspenders: acervo-format.js is loaded classic (non-deferred) above
// specifically so decodeAcervo exists before this script runs, but a flaky
// fetch or a stale cached shell can still leave it undefined.
function ensureDecodeAcervo() {
  if (typeof decodeAcervo === 'function' && typeof gunzipText === 'function') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'js/acervo-format.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('failed to load js/acervo-format.js'));
    document.head.appendChild(s);
  });
}

async function load() {
  const params  = new URLSearchParams(location.search);
  acervoParam   = params.get('acervo') || 'homi';
  const param   = acervoParam;
  const entry   = ACERVOS[param];
  const url     = entry?.data ?? param;

  const resp = await fetch(url);
  await ensureDecodeAcervo();   // gunzipText() lives in acervo-format.js too
  const db   = decodeAcervo(JSON.parse(await gunzipText(resp)));

  BASE_URL      = db.meta?.base_url || entry?.base_url || '';
  const all     = db.albums.filter(a => a.tracks?.length);
  const q       = 'hominis canidae';
  const filtered = all.filter(a =>
    (a.title  || '').toLowerCase().includes(q) ||
    (a.artist || '').toLowerCase().includes(q) ||
    (a.path   || '').toLowerCase().includes(q) ||
    a.tracks.some(t => (t.title || '').toLowerCase().includes(q) || (t.artists || '').toLowerCase().includes(q))
  );
  albums = filtered.length ? filtered : all;

  widget.classList.remove('loading');

  const { album, track } = pickRandom();
  playTrack(album, track);
}

load().catch(err => {
  widget.classList.remove('loading');
  titleEl.textContent = 'Erro ao carregar';
  console.error(err);
});
