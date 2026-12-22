// Falha de áudio: por que a faixa não tocou, as novas tentativas silenciosas, o aviso ao ouvinte e o relato.
// Classic script: shares ui.js's global scope (state lives at the top of ui.js).
// Loaded after ui.js; everything here runs at call time, after DOMContentLoaded.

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

// Liga os ouvintes de erro ao <audio> (e ao reserva). `setLoading` é o indicador de carga do player (js/ui.js).
function ligarFalhasDeAudio(setLoading) {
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
}
