// Playback: play/next/previous, progress, now-playing and mobile drawer.
// Classic script: shares ui.js's global scope (state lives at the top of ui.js).
// Loaded after ui.js; everything here runs at call time, after DOMContentLoaded.

// ── Playback ──────────────────────────────────────────────────────────────

function safePlay(audio) {
  _playRequested = true;
  const p = audio.play();
  if (p?.catch) p.catch(err => {
    if (err.name === 'NotAllowedError') {
      (_btnPlay ??= document.getElementById('btn-play'))?.classList.add('autoplay-blocked');
      // The queue turned to the next track while the page was hidden (screen locked, another
      // app) and the browser refused to start it: iOS can do this, and the album then stopped
      // in silence. Try again when the page comes back, and say so if that fails too.
      if (document.hidden) retomarAoVoltar(audio);
    } else if (err.name === 'NotSupportedError') {
      // The <audio> 'error' listener (js/falha-audio.js) finds out why and says so, with a retry.
    } else if (err.name !== 'AbortError') {
      showToast('Não foi possível tocar a faixa', 4000);
    }
  });
}

let _retomando = false;
function retomarAoVoltar(audio) {
  if (_retomando) return;
  _retomando = true;
  const src = audio.currentSrc || audio.src;
  const aoVoltar = () => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', aoVoltar);
    _retomando = false;
    // Only if nothing changed meanwhile: the listener paused, or picked another track.
    if (!audio.paused || (audio.currentSrc || audio.src) !== src) return;
    const p = audio.play();
    const avisar = () => showToast('A próxima faixa não começou com a tela bloqueada — toque ▶ para continuar', 6000);
    if (p?.catch) p.catch(e => { if (e.name === 'NotAllowedError') avisar(); });
  };
  document.addEventListener('visibilitychange', aoVoltar);
}

// Zero the progress UI immediately on track change — before any media event
// fires — so the previous track's bar/labels never linger through a slow load.
function resetProgressUI(track) {
  _progressFillEl ??= document.getElementById('progress-fill');
  _mainProgressBarEl ??= document.getElementById('main-progress-bar');
  _overlayProgressFillEl ??= document.getElementById('overlay-progress-fill');
  _timeCurrentLbl ??= document.getElementById('time-current');
  _timeDurationLbl ??= document.getElementById('time-duration');
  _overlayTimeCurrentLbl ??= document.getElementById('overlay-time-current');
  _overlayTimeDurationLbl ??= document.getElementById('overlay-time-duration');
  if (_progressFillEl) _progressFillEl.style.width = '0%';
  if (_overlayProgressFillEl) _overlayProgressFillEl.style.width = '0%';
  if (_mainProgressBarEl) {
    _mainProgressBarEl.classList.remove('has-progress');
    _mainProgressBarEl.setAttribute('aria-valuenow', 0);
  }
  const dur = formatTime(durationCache.get(track?.file) ?? track?.duration);
  if (_timeCurrentLbl) _timeCurrentLbl.textContent = '0:00';
  if (_overlayTimeCurrentLbl) _overlayTimeCurrentLbl.textContent = '0:00';
  if (_timeDurationLbl) _timeDurationLbl.textContent = dur;
  if (_overlayTimeDurationLbl) _overlayTimeDurationLbl.textContent = dur;
}

// Swaps the playing <audio> with the spare that already holds the next track (see `audioReserva` in ui.js). The
// old one is paused first, so other tabs hear "stopped" before "playing" (som-abas.js), then emptied.
const PROPS_AUDIO = ['volume', 'muted', 'loop', 'playbackRate', 'defaultPlaybackRate'];
function trocarAudio() {
  const velho = audio, novo = audioReserva;
  for (const k of PROPS_AUDIO) novo[k] = velho[k];
  audio = novo; audioReserva = velho;
  velho.pause();
  velho.removeAttribute('id'); velho.dataset.reserva = '';
  novo.id = 'audio'; delete novo.dataset.reserva;
  esvaziarReserva();
  // the spare's own loadedmetadata/canplay fired while it was idle and were ignored: replay them for the UI
  if (novo.readyState >= 1) novo.dispatchEvent(new Event('loadedmetadata'));
  if (novo.readyState >= 3) novo.dispatchEvent(new Event('canplay'));
  return velho;
}
function esvaziarReserva() {
  _aquecida = null;
  if (!audioReserva?.getAttribute('src')) return;
  audioReserva.removeAttribute('src');
  audioReserva.load();
}

function playTrack(track) {
  if (!track || track.indisponivel) return;   // a known-broken file (js/faixas-indisponiveis.js) never plays; an album of them has none
  currentTrack = track;
  if (savedQueue) savedQueueActive();   // a track from outside the queue ends it now, not at the next track change
  updateNowPlaying();
  const newSrc = `${BASE_URL}/${track.file}`;
  // Only while the page is visible. Hidden (screen locked, app in the background), iOS refuses play() on an element the
  // listener never started, and by then the old one is paused and emptied, so the album went silent. There the track
  // loads in the element that was playing, synchronously inside 'ended'; the spare already warmed the S3 object.
  if (!document.hidden && audioReserva && audioReserva.src === newSrc && !audioReserva.error && audio.src !== newSrc) {
    resetProgressUI(track);
    const velho = trocarAudio(), novo = audio;
    _playRequested = true;
    novo.play()?.catch(err => {
      if (audio !== novo) return;
      // iOS with the screen locked may refuse to start an element the listener never touched. The old one was
      // playing a moment ago: load the track there instead, the way the player did before it had two.
      if (err.name === 'NotAllowedError') {
        audio = velho; audioReserva = novo;
        novo.pause(); novo.removeAttribute('id'); novo.dataset.reserva = '';
        velho.id = 'audio'; delete velho.dataset.reserva;
        esvaziarReserva();
        velho.src = newSrc; velho.load();
      }
      safePlay(audio);
    });
  } else {
    if (audioReserva?.getAttribute('src')) esvaziarReserva();
    // Also reload when audio.error is set: retrying the same src after a failed
    // load needs a fresh load() call, otherwise play() just re-rejects the stuck resource.
    if (audio.src !== newSrc || audio.error) {
      resetProgressUI(track);
      audio.src = newSrc;
      audio.load();
    }
    safePlay(audio);
  }
  (_btnPlay ??= document.getElementById('btn-play'))?.classList.add('playing');
  renderTrackList();
  syncDrawerPlayingState();
  // with another album on screen the address names that album: a #tN of the playing one would point elsewhere
  if (selectedAlbum?.tracks.includes(track)) updateTrackInUrl(track.num);
}

function renderMobileDrawer(album) {
  const titleEl = document.getElementById('drawer-album-title');
  const metaEl  = document.getElementById('drawer-album-meta');
  _drawerCover ??= document.getElementById('drawer-cover');
  const coverEl = _drawerCover;
  const listEl  = document.getElementById('drawer-track-list');

  if (!album) {
    if (titleEl) titleEl.textContent = '';
    if (metaEl)  metaEl.textContent  = '';
    if (listEl)  { listEl.replaceChildren(); renderTrackFilterNote(listEl, null); }
    return;
  }

  if (titleEl) titleEl.textContent = album.name;
  if (metaEl) {
    metaEl.innerHTML = `${artistLinksHTML(album.artists)} · ${escapeHtml(album.year)} · ${album.tracks.length} faixas`;
    attachArtistHandlers(metaEl);
  }
  if (coverEl) loadCoverImage(coverEl, album.cover);
  if (!listEl) return;

  listEl.replaceChildren(buildTrackItemsFragment(album.tracks, album.artists));
  renderTrackFilterNote(listEl, album.tracks);
}

function syncDrawerPlayingState() {
  const listEl = document.getElementById('drawer-track-list');
  if (!listEl || !selectedAlbum) return;
  syncTrackPlayingState(listEl, selectedAlbum.tracks);
  listEl.querySelector('.track-item.playing')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function updateNowPlaying() {
  if (!currentTrack) return;
  (_playerTitleEl ??= document.getElementById('player-title')).textContent = currentTrack.title;
  const playerArtistEl = document.getElementById('player-artist');
  if (playerArtistEl) { playerArtistEl.innerHTML = artistLinksHTML(currentTrack.artists); attachArtistHandlers(playerArtistEl); }
  const folder = currentTrack.file.split('/')[0];
  const coverUrl = `${BASE_URL}/${folder}/capa-min.jpg`;
  const coverImg = document.getElementById('player-cover');
  const coverAlt = currentTrack.album ? `Capa do álbum ${currentTrack.album}` : 'Capa do álbum';
  if (coverImg) { coverImg.loading = 'lazy'; coverImg.alt = coverAlt; loadCoverImage(coverImg, coverUrl); }
  _drawerCover ??= document.getElementById('drawer-cover');
  if (_drawerCover) { _drawerCover.alt = coverAlt; loadCoverImage(_drawerCover, coverUrl); }
  // Overlay
  _overlayCover ??= document.getElementById('overlay-cover');
  if (_overlayCover) { _overlayCover.alt = coverAlt; loadCoverImage(_overlayCover, coverUrl); }

  // Update aria-live now-playing status
  const statusEl = document.getElementById('now-playing-status');
  if (statusEl) statusEl.textContent = `Reproduzindo: ${currentTrack.title} — ${currentTrack.artists}`;
  _overlayTrackTitle ??= document.getElementById('overlay-track-title');
  if (_overlayTrackTitle) _overlayTrackTitle.textContent = currentTrack.title;
  _overlayTrackArtist ??= document.getElementById('overlay-track-artist');
  if (_overlayTrackArtist) { _overlayTrackArtist.innerHTML = artistLinksHTML(currentTrack.artists); attachArtistHandlers(_overlayTrackArtist); }

  // Media Session
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artists,
      album: currentTrack.album || '',
      artwork: [{ src: coverUrl, sizes: '200x200', type: 'image/jpeg' }]
    });
  }

  _playerTitleEl ??= document.getElementById('player-title');
  checkMarquee(_playerTitleEl);
  _overlayTrackTitle ??= document.getElementById('overlay-track-title');
  checkMarquee(_overlayTrackTitle);
}

// Selects an album without going through openAlbum(), which primes the first track and would cut the audio.
function switchToAlbum(album) {
  if (album === selectedAlbum) return;
  selectedAlbum = album;
  renderedAlbum = null;
  renderAlbumHeader();
  renderTrackList();
  renderMobileDrawer(album);
  virtualGrid.refresh();
  updateMetaTags(album);
  window.history.pushState({ album: album.path }, '', generateAlbumUrl(album));
}

// ── Tocar os salvos ───────────────────────────────────────────────────────
// O coração com play da barra do player toca os álbuns salvos deste acervo, um depois do outro (ou misturados, com o
// aleatório ligado). A fila é uma foto do momento do clique; o catálogo do outro acervo nem está carregado aqui.
function syncSavedQueueButton() {
  const btn = document.getElementById('btn-play-saved');
  if (!btn) return;
  const on = !!savedQueue && savedQueueKind === 'salvos';
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on ? 'Parar de tocar os salvos' : 'Tocar os álbuns salvos';
  btn.setAttribute('aria-label', btn.title);
}

function setSavedQueue(queue, kind = 'salvos', artist = null) {
  savedQueue = queue;
  savedQueueKind = kind;
  savedQueueArtist = queue && kind === 'artista' ? artist : null;
  syncSavedQueueButton();
  syncArtistQueueButton();
}

// ── Tocar o artista ───────────────────────────────────────────────────────
// #play-artist, ao lado do compartilhar artista: toca os álbuns que a grade mostra do artista filtrado
// (a década também vale), um depois do outro, na ordem da grade, ou misturados com o aleatório ligado.
function syncArtistQueueButton() {
  const btn = document.getElementById('play-artist');
  if (!btn) return;
  btn.hidden = !activeArtist;
  if (!activeArtist) return;
  const on = !!savedQueue && savedQueueKind === 'artista' && savedQueueArtist === activeArtist;
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on ? `Parar de tocar ${activeArtist}` : `Tocar os álbuns de ${activeArtist}`;
  btn.setAttribute('aria-label', btn.title);
}

function toggleArtistQueue() {
  if (!activeArtist) return;
  if (savedQueue && savedQueueKind === 'artista' && savedQueueArtist === activeArtist) { setSavedQueue(null); return; }
  const queue = filteredAlbums.filter(a => a.tracks.some(trackPlayable));
  if (!queue.length) { showToast('Nada tocável deste artista'); return; }
  setSavedQueue(queue, 'artista', activeArtist);
  showToast(`Tocando ${queue.length} ${queue.length === 1 ? 'álbum' : 'álbuns'} de ${activeArtist}`, undefined, { ok: true });
  const pick = shuffleOn ? pickShuffleTrack(queue) : [queue[0], queue[0].tracks.find(trackPlayable)];
  if (!pick) return;
  switchToAlbum(pick[0]);
  playTrack(pick[1]);
  virtualGrid?.scrollToSelected();
}

function toggleSavedQueue() {
  if (savedQueue && savedQueueKind === 'salvos') { setSavedQueue(null); return; }
  const queue = salvosNoCatalogo().filter(a => a.tracks.some(trackPlayable));
  if (!queue.length) { showToast('Nenhum álbum salvo neste acervo'); return; }
  setSavedQueue(queue);
  showToast(`Tocando ${queue.length} ${queue.length === 1 ? 'álbum salvo' : 'álbuns salvos'}`, undefined, { ok: true });
  const album = queue[shuffleOn ? Math.floor(Math.random() * queue.length) : 0];
  switchToAlbum(album);
  playTrack(album.tracks.find(trackPlayable));
}

// Tocar um álbum de fora da fila encerra o modo: quem escolheu outra coisa não espera voltar aos salvos. Só abrir
// outro não encerra (no celular a gaveta dele abre com a música seguindo; decisão de 2026-12-07): conta o álbum que
// está tocando, e playTrack() confere a cada faixa.
function savedQueueActive() {
  if (savedQueue && !savedQueue.includes(albumTocando())) setSavedQueue(null);
  return !!savedQueue;
}

// Shuffle draws from what the grid shows (the search, decade, artist, genre, Pegada or
// shared-list filter; the saved queue when it's on): an album first, uniformly, then one of
// its playable tracks, so big compilations don't crowd everything else out. The last
// SHUFFLE_RECENT tracks are skipped while there's anything else to play.
const SHUFFLE_RECENT = 50;
const shuffleRecent = [];
const shuffleHistory = [];   // [album, track] pairs, for "previous" in shuffle
function pickShuffleTrack(pool) {
  const albumsOk = pool.filter(a => a.tracks.some(t => t !== currentTrack && trackPlayable(t)));
  if (!albumsOk.length) return null;
  const recent = new Set(shuffleRecent);
  let pick = null;
  for (let tries = 0; tries < 12 && !pick; tries++) {
    const a = albumsOk[Math.floor(Math.random() * albumsOk.length)];
    const ts = a.tracks.filter(t => t !== currentTrack && trackPlayable(t) && !recent.has(t));
    if (ts.length) pick = [a, ts[Math.floor(Math.random() * ts.length)]];
  }
  if (!pick) {   // everything left was heard recently: take any playable track
    const a = albumsOk[Math.floor(Math.random() * albumsOk.length)];
    const ts = a.tracks.filter(t => t !== currentTrack && trackPlayable(t));
    pick = [a, ts[Math.floor(Math.random() * ts.length)]];
  }
  shuffleRecent.push(pick[1]);
  if (shuffleRecent.length > SHUFFLE_RECENT) shuffleRecent.shift();
  return pick;
}

// Gapless and warm-up: AQUECER_S before the end, the track that comes next starts loading in the spare <audio>
// (`audioReserva`), and playTrack() swaps to it, so there is no load gap between tracks. It also hides cold S3
// reads: Hetzner holds ~5% of first reads of an object for 3-27 s (both buckets, probed 2026-11-23, #669), later
// reads are fast, so the stall happens while the current track still plays. 45 s also keeps a listener who skips
// around from downloading anything extra.
const AQUECER_S = 45;
// The album the current track belongs to. Not always `selectedAlbum`: on a phone, tapping another album opens its
// drawer while the music goes on, and "next" then jumped to the first track of the album on screen (indexOf = -1).
function albumTocando() {
  if (!currentTrack || selectedAlbum?.tracks.includes(currentTrack)) return selectedAlbum;
  return albums.find(a => a.tracks.includes(currentTrack)) ?? selectedAlbum;
}
let _shufflePronto = null;   // [album, track] drawn ahead in shuffle, played by playNext() if still valid
let _aquecida = null;
function proximaPrevista() {
  if (repeatMode === 'one' || !currentTrack) return null;
  const inQueue = savedQueueActive();
  if (shuffleOn) {
    _shufflePronto ??= pickShuffleTrack(inQueue ? savedQueue : filteredAlbums);
    return _shufflePronto?.[1] ?? null;
  }
  const tocando = albumTocando();
  if (!tocando) return null;
  const tracks = tocando.tracks;
  const next = tracks.find((t, i) => i > tracks.indexOf(currentTrack) && trackPlayable(t));
  if (next) return next;
  if (inQueue) {
    const album = savedQueue.slice(savedQueue.indexOf(tocando) + 1).find(a => a.tracks.some(trackPlayable));
    return album?.tracks.find(trackPlayable) ?? null;
  }
  return repeatMode === 'all' ? tracks.find(trackPlayable) ?? null : null;
}
function aquecerProxima(a) {
  if (!audioReserva || a.paused || !(a.duration - a.currentTime <= AQUECER_S)) return;
  const t = proximaPrevista();
  if (!t || t === currentTrack || t === _aquecida) return;
  _aquecida = t;
  // same CORS mode as the playing one (the visor switches it on): a swap must not change what the visor can read
  if (audio.crossOrigin) audioReserva.crossOrigin = audio.crossOrigin; else audioReserva.removeAttribute('crossorigin');
  audioReserva.src = `${BASE_URL}/${t.file}`;
  audioReserva.load();
}

function playNext() {
  const inQueue = savedQueueActive();
  if (shuffleOn) {
    const pool = inQueue ? savedQueue : filteredAlbums;
    // the track already warmed, unless the filter, queue or track changed since it was drawn
    const pronto = _shufflePronto;
    _shufflePronto = null;
    const pick = pronto && pronto[1] !== currentTrack && trackPlayable(pronto[1]) && pool.includes(pronto[0])
      ? pronto : pickShuffleTrack(pool);
    if (!pick) return;
    if (currentTrack) {
      const from = albumTocando();
      if (from) shuffleHistory.push([from, currentTrack]);
      if (shuffleHistory.length > 200) shuffleHistory.shift();
    }
    switchToAlbum(pick[0]);
    playTrack(pick[1]);
    return;
  }
  const tocando = albumTocando();
  if (!tocando || !currentTrack) return;
  // within the playing album the album on screen stays where the listener left it
  const tracks = tocando.tracks;
  const idx = tracks.indexOf(currentTrack);
  const next = tracks.find((t, i) => i > idx && trackPlayable(t));
  if (next) {
    playTrack(next);
  } else if (inQueue) {
    let i = savedQueue.indexOf(tocando) + 1;
    if (i >= savedQueue.length) {
      if (repeatMode !== 'all') { setSavedQueue(null); return; }   // fim da fila
      i = 0;
    }
    const album = savedQueue.slice(i).find(a => a.tracks.some(trackPlayable));
    if (!album) { setSavedQueue(null); return; }
    switchToAlbum(album);
    playTrack(album.tracks.find(trackPlayable));
  } else if (repeatMode === 'all') {
    const first = tracks.find(trackPlayable);
    if (first) playTrack(first);
  }
}

function playPrevious() {
  const tocando = albumTocando();
  if (!tocando || !currentTrack) return;
  // Match standard player convention: restart the current track if meaningfully
  // into it, only step back to the prior track when near the start.
  const audio = document.getElementById('audio');
  if (audio && audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  if (shuffleOn && shuffleHistory.length) {
    const [album, track] = shuffleHistory.pop();
    switchToAlbum(album);
    playTrack(track);
    return;
  }
  const idx = tocando.tracks.indexOf(currentTrack);
  let prev = null;
  for (let i = idx - 1; i >= 0; i--) if (trackPlayable(tocando.tracks[i])) { prev = tocando.tracks[i]; break; }
  if (prev) playTrack(prev);
  else if (audio) audio.currentTime = 0;
}

