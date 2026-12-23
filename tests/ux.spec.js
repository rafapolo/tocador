// UX features from tasks/done/ux-improvements.md. Fixture: tests/fixtures/albums.json.gz (via helpers).
const { test, expect } = require('@playwright/test');
const { gotoWithFixture, touchSeek } = require('./helpers');

// page.route() doesn't see requests from a page the service worker controls (the error
// classifier's HEAD would reach the live CDN).
test.use({ serviceWorkers: 'block' });

const card = (page, title) => page.locator('.album-item', { hasText: title });

test.describe('card play button', () => {
  test('plays track 1 of the album, and toggles pause on the playing album', async ({ page }) => {
    await gotoWithFixture(page);
    const c = card(page, 'Construção');
    await c.hover();
    await c.locator('.card-play').click();
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    await expect(page.locator('#album-header h2')).toContainText('Construção');
    await expect(page.locator('#track-list .track-item').first()).toHaveClass(/playing/);
    expect(await page.evaluate(() => currentTrack === selectedAlbum.tracks[0]
      && document.getElementById('audio').src === new URL(`${BASE_URL}/${currentTrack.file}`, location.href).href)).toBe(true);
    await expect(c).toHaveClass(/playing-album/);

    await c.locator('.card-play').click();
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(true);
    await c.locator('.card-play').click();
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(false);
  });

  // Abrir o álbum só prepara a faixa 1 (sem marcá-la); o ▶ do card nesse álbum caía no ramo "pausa/retoma" e tocava
  // sem marcar a faixa na lista nem na gaveta (desde 106eba1, quando o ▶ chegou).
  for (const [nome, vp] of [['desktop', null], ['phone', { width: 390, height: 844 }]]) {
    test(`after opening the album, the ▶ marks the track it plays (${nome})`, async ({ page }) => {
      if (vp) await page.setViewportSize(vp);
      await gotoWithFixture(page);
      const c = card(page, 'Construção');
      await c.locator('.album-item-title').click();
      expect(await page.evaluate(() => document.getElementById('audio').paused)).toBe(true);
      await c.hover();
      await c.locator('.card-play').click({ position: { x: 45, y: 45 } });
      await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(false);
      const lista = vp ? '#drawer-track-list' : '#track-list';
      await expect(page.locator(`${lista} .track-item`).first()).toHaveClass(/playing/);
      await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    });
  }

  test('a click on the card body still only primes (C17)', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await expect(page.locator('#album-header h2')).toContainText('Construção');
    expect(await page.evaluate(() => document.getElementById('audio').paused)).toBe(true);
  });

  test('the card keeps the visible title as its accessible name', async ({ page }) => {
    await gotoWithFixture(page);
    const c = card(page, 'Construção');
    await expect(c.locator('.card-play')).toHaveAttribute('aria-hidden', 'true');
    expect(await c.getAttribute('aria-label')).toBeNull();
  });
});

test.describe('actionable playback errors', () => {
  test('a missing file names the track, marks it and moves on', async ({ page }) => {
    await gotoWithFixture(page);
    await page.unroute('**/*.mp3');
    let first = true;
    await page.route('**/*.mp3', r => {
      if (first || r.request().method() === 'HEAD') { if (r.request().method() !== 'HEAD') first = false; return r.fulfill({ status: 404 }); }
      return r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: require('./helpers').fixtureMp3 });
    });
    await card(page, 'Construção').locator('.card-play').click();
    const titulo = await page.evaluate(() => selectedAlbum.tracks[0].title);
    await expect(page.locator('#toast')).toContainText(`Faixa indisponível: ${titulo}`);
    await expect(page.locator('#track-list .track-item').first()).toHaveClass(/unavailable/);
    await expect.poll(() => page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack)), { timeout: 5000 }).toBe(1);
  });

  // MP3 de 0 bytes (os 74 do uqt) é problema do arquivo, não do CDN: pula e marca cada um, e as
  // três faixas vazias seguidas não disparam o "Vários erros seguidos" (que é o aviso de CDN fora).
  test('empty (0-byte) files are marked and skipped without the CDN-down pause', async ({ page }) => {
    await gotoWithFixture(page);
    await page.unroute('**/*.mp3');
    await page.route('**/*.mp3', r => r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '0' }, body: '' }));
    await card(page, 'Construção').locator('.card-play').click();
    const titulo = await page.evaluate(() => selectedAlbum.tracks[0].title);
    await expect(page.locator('#toast')).toContainText(`Faixa vazia: ${titulo}`, { timeout: 8000 });
    const itens = page.locator('#track-list .track-item');
    await expect(itens.nth(0)).toHaveClass(/unavailable/);
    // no WebKit não há 'error' para 0 bytes: o vigia (3 s) pergunta ao servidor, e só então pula
    await expect(itens.nth(1)).toHaveClass(/unavailable/, { timeout: 8000 });
    await expect(itens.nth(2)).toHaveClass(/unavailable/, { timeout: 8000 });
    await expect(page.locator('#toast')).not.toContainText('Vários erros');
  });

  // O vigia do WebKit (0 bytes sem 'error') não pode confundir rede lenta com arquivo vazio: com o GET parado e o
  // HEAD dizendo que o arquivo existe e tem tamanho, a faixa espera, sem pular e sem marcar nada.
  test('a slow track is waited for, not skipped by the empty-file watchdog', async ({ page }) => {
    await gotoWithFixture(page);
    await page.unroute('**/*.mp3');
    await page.route('**/*.mp3', r => r.request().method() === 'HEAD'
      ? r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '4000000' }, body: '' })
      : undefined);                                                       // o GET nunca responde
    await card(page, 'Construção').locator('.card-play').click();
    await page.waitForTimeout(5000);                                      // passa do VIGIA_MS (3 s) com folga
    expect(await page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack))).toBe(0);
    await expect(page.locator('#track-list .track-item').first()).not.toHaveClass(/unavailable/);
    await expect(page.locator('#toast')).not.toContainText('Faixa');
  });

  // Faixas conhecidas como quebradas (js/faixas-indisponiveis.js) ficam no catálogo, listadas desativadas:
  // não tocam, não recebem clique e a sequência passa por cima delas.
  test('known-broken tracks stay listed but disabled, and playback skips them', async ({ page }) => {
    await page.route('**/js/faixas-indisponiveis.js', r => r.fulfill({ contentType: 'text/javascript', body: `
      const FAIXAS_INDISPONIVEIS = {};
      function faixaIndisponivel(b, p, f) {
        if (p === '1971 - Chico Buarque - Construção' && f === '01 Construção.mp3') return 'vazio';
        if (p === '1930 - Pixinguinha - Acervo Raro') return 'truncado';
      }` }));
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.card-play').click();
    const itens = page.locator('#track-list .track-item');
    await expect(itens).toHaveCount(3);                                   // still listed
    await expect(itens.nth(0)).toHaveClass(/indisponivel/);
    await expect(itens.nth(0)).toHaveAttribute('aria-disabled', 'true');
    await expect.poll(() => page.evaluate(() => currentTrack.title)).toBe('Deus lhe Pague');   // started on the 2nd
    await itens.nth(0).click({ force: true });                            // a click does nothing
    expect(await page.evaluate(() => currentTrack.title)).toBe('Deus lhe Pague');
    await page.evaluate(() => playPrevious());                            // previous never lands on it
    expect(await page.evaluate(() => currentTrack.title)).not.toBe('Construção');
    // An album with nothing playable opens, lists its track, and says so instead of playing
    await card(page, 'Pixinguinha').locator('.card-play').click();
    await expect(page.locator('#track-list .track-item.indisponivel')).toHaveCount(1);
    await expect(page.locator('#toast')).toContainText('Nenhuma faixa deste álbum está disponível');
  });

  test('offline: no skip, a retry button, and it resumes when the network is back', async ({ page, context }) => {
    await gotoWithFixture(page);
    await page.unroute('**/*.mp3');
    let down = true;
    await page.route('**/*.mp3', r => down ? r.abort('internetdisconnected')
      : r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: require('./helpers').fixtureMp3 }));
    await context.setOffline(true);
    await card(page, 'Construção').locator('.card-play').click();
    await expect(page.locator('#toast')).toContainText('Sem conexão');
    await expect(page.locator('#toast .toast-action')).toHaveText('Tentar de novo');
    await page.waitForTimeout(2000);
    expect(await page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack))).toBe(0);
    down = false;
    await context.setOffline(false);
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(false);
  });

  test('a server error offers a retry that plays the same track', async ({ page }) => {
    await gotoWithFixture(page);
    await page.unroute('**/*.mp3');
    let falha = true;
    await page.route('**/*.mp3', r => falha ? r.fulfill({ status: 502 })
      : r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: require('./helpers').fixtureMp3 }));
    await card(page, 'Construção').locator('.card-play').click();
    // two silent retries (1.5 s, 5 s) come first: only then the toast
    await expect(page.locator('#toast')).toContainText('Servidor de áudio indisponível', { timeout: 15000 });
    falha = false;
    await page.locator('#toast .toast-action').click();
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(false);
    expect(await page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack))).toBe(0);
  });
});

test.describe('continue listening', () => {
  async function seed(page, entry) {
    await page.addInitScript(e => {
      if (sessionStorage.getItem('pw-seeded')) return;
      sessionStorage.setItem('pw-seeded', '1');
      localStorage.setItem('tocador-position', JSON.stringify(e));   // the old single key: migrated
    }, entry);
  }

  test('a bare visit offers the saved track and resumes it where it stopped', async ({ page }) => {
    await gotoWithFixture(page, '/?acervo=uqt');
    const file = await page.evaluate(() => albums.find(a => a.name.includes('Construção')).tracks[1].file);
    await page.evaluate(() => localStorage.clear());
    await seed(page, { file, time: 5 });
    await page.reload();
    const bar = page.locator('.continue-listening');
    await expect(bar).toContainText('Continuar de 0:05:');
    await expect(bar).toContainText('Construção');
    await bar.locator('.continue-go').click();
    await expect(bar).toHaveCount(0);
    await expect(page.locator('#album-header h2')).toContainText('Construção');
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').currentTime)).toBeGreaterThanOrEqual(4);
    expect(await page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack))).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('tocador-position'))).toBeNull();
  });

  test('it fades out after 5 s even while hovered, and comes back on the next visit', async ({ page }) => {
    await gotoWithFixture(page, '/?acervo=uqt');
    const file = await page.evaluate(() => albums[0].tracks[0].file);
    await seed(page, { file, time: 30 });
    await page.reload();
    const bar = page.locator('.continue-listening');
    await expect(bar).toBeVisible();
    await page.locator('.continue-go').hover();
    await expect(bar).toHaveCount(0, { timeout: 8000 });
    await page.evaluate(() => sessionStorage.removeItem('pw-seeded'));
    await page.reload();
    await expect(page.locator('.continue-listening')).toBeVisible();
  });

  test('dismissed, it stays hidden on the next visit; an album URL never shows it', async ({ page }) => {
    await gotoWithFixture(page, '/?acervo=uqt');
    const file = await page.evaluate(() => albums[0].tracks[0].file);
    await seed(page, { file, time: 30 });
    await page.reload();
    await page.locator('.continue-listening .continue-close').click();
    await page.reload();
    await page.waitForSelector('.album-item');
    await expect(page.locator('.continue-listening')).toHaveCount(0);
    await page.goto(await page.evaluate(() => generateAlbumUrl(albums[2])));
    await page.waitForSelector('.album-item');
    await expect(page.locator('.continue-listening')).toHaveCount(0);
  });
});

test.describe('shuffle', () => {
  test('turning it on with nothing playing starts a track from the grid', async ({ page }) => {
    await gotoWithFixture(page, '/?acervo=uqt&artista=Elis%20Regina');
    expect(await page.evaluate(() => document.getElementById('audio').paused)).toBe(true);
    await page.locator('#btn-shuffle').click();
    await expect(page.locator('#btn-shuffle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    expect(await page.evaluate(() => filteredAlbums.some(a => a.tracks.includes(currentTrack)))).toBe(true);
    // turning it off doesn't touch playback
    await page.locator('#btn-shuffle').click();
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
  });

  test('draws only from the filtered albums', async ({ page }) => {
    await gotoWithFixture(page, '/?acervo=uqt&artista=Elis%20Regina');
    const n = await page.evaluate(() => filteredAlbums.length);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThan(await page.evaluate(() => albums.length));
    await page.locator('#btn-shuffle').click();
    await page.locator('.album-item').first().locator('.card-play').click();
    for (let i = 0; i < 10; i++) {
      await page.locator('#btn-next').click();
      expect(await page.evaluate(() => filteredAlbums.some(a => a.tracks.includes(currentTrack)))).toBe(true);
    }
  });

  test('previous walks back through what shuffle played', async ({ page }) => {
    await gotoWithFixture(page);
    await page.locator('#btn-shuffle').click();
    await card(page, 'Construção').locator('.card-play').click();
    const first = await page.evaluate(() => currentTrack.file);
    await page.locator('#btn-next').click();
    const second = await page.evaluate(() => currentTrack.file);
    await page.locator('#btn-next').click();
    await page.evaluate(() => { document.getElementById('audio').currentTime = 0; });
    await page.locator('#btn-prev').click();
    expect(await page.evaluate(() => currentTrack.file)).toBe(second);
    await page.locator('#btn-prev').click();
    expect(await page.evaluate(() => currentTrack.file)).toBe(first);
  });
});

test('a file that exists but will not decode is skipped after the silent retries, not stuck behind them', async ({ page }) => {
  await gotoWithFixture(page);
  await page.unroute('**/*.mp3');
  const pedidos = [];
  await page.route('**/*.mp3', r => {
    if (r.request().method() === 'HEAD') return r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    const quebrada = decodeURIComponent(r.request().url()).includes('01 Construção');
    if (quebrada) pedidos.push(Date.now());
    return r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: quebrada ? 'isto não é um mp3' : require('./helpers').fixtureMp3 });
  });
  await card(page, 'Construção').locator('.card-play').click();
  const titulo = await page.evaluate(() => selectedAlbum.tracks[0].title);
  await expect(page.locator('#toast')).toContainText(`Não foi possível tocar: ${titulo}`, { timeout: 15000 });
  await expect.poll(() => page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack)), { timeout: 5000 }).toBe(1);
  expect(new Set(pedidos.map(t => Math.round(t / 1000))).size).toBeGreaterThanOrEqual(3);   // the load + 2 retries
});

// S3 stalling on one object (2026-11-20, #657): the file is fine a moment later. The player loads it again quietly
// instead of skipping it, toasting and filing an issue.
test('a failure that clears is retried silently: no toast, no skip, no report', async ({ page }) => {
  await gotoWithFixture(page);
  await page.evaluate(() => { window.__reportes = []; window.reportar = (cat, titulo) => window.__reportes.push(titulo); });
  await page.unroute('**/*.mp3');
  let falhas = 1;
  await page.route('**/*.mp3', r => {
    if (r.request().method() === 'HEAD') return r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    if (falhas > 0) { falhas--; return r.fulfill({ status: 504, headers: { 'Access-Control-Allow-Origin': '*' } }); }
    return r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' }, body: require('./helpers').fixtureMp3 });
  });
  await card(page, 'Construção').locator('.card-play').click();
  await expect.poll(() => page.evaluate(() => document.getElementById('audio').currentTime), { timeout: 10000 }).toBeGreaterThan(0.2);
  expect(await page.evaluate(() => selectedAlbum.tracks.indexOf(currentTrack))).toBe(0);
  await expect(page.locator('#toast')).not.toContainText('Faixa');
  await expect(page.locator('#toast')).not.toContainText('Não foi possível');
  expect(await page.evaluate(() => window.__reportes)).toEqual([]);
});

test('a retry resumes the track where it was, not from 0:00', async ({ page }) => {
  await gotoWithFixture(page);
  await page.unroute('**/*.mp3');
  await page.route('**/*.mp3', require('./helpers').rangedMp3);   // seeking needs Range, as on the real CDN
  await card(page, 'Construção').locator('.card-play').click();
  await expect.poll(() => page.evaluate(() => document.getElementById('audio').currentTime)).toBeGreaterThan(0.2);
  await page.evaluate(() => { document.getElementById('audio').pause(); _ultimaPosicao = { track: currentTrack, t: 3 }; retomarFaixa(currentTrack); });
  // within 1.5 s: playing on from ~0.2 s could not get there by itself
  await expect.poll(() => page.evaluate(() => document.getElementById('audio').currentTime), { timeout: 1500 }).toBeGreaterThanOrEqual(3);
});

test('clicking the player title brings the tracks panel back to the playing album', async ({ page }) => {
  await gotoWithFixture(page);
  const c = card(page, 'Construção');
  await c.hover();
  await c.locator('.card-play').click();
  await expect(page.locator('#btn-play')).toHaveClass(/playing/);
  await card(page, 'Clube da Esquina').click();
  await expect(page.locator('#album-header h2')).toContainText('Clube da Esquina');
  await page.locator('#player-title').click();
  await expect(page.locator('#album-header h2')).toContainText('Construção');
  await expect(page.locator('#track-list .track-item').first()).toHaveClass(/playing/);
  expect(await page.evaluate(() => document.getElementById('audio').paused)).toBe(false);   // the audio is not cut
});

// Gapless (#669): AQUECER_S before the end the next track loads in a second <audio>, and the track change swaps them:
// no load gap, and a cold S3 read stalls while the current track still plays. id="audio" moves to the playing one.
test.describe('gapless next track', () => {
  test('preloads the next track once, swaps elements on ended, and the old one goes quiet', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#track-list .track-item').first().click();
    await expect.poll(() => page.evaluate(() => !document.getElementById('audio').paused)).toBe(true);
    const fim = { paused: false, duration: 100, currentTime: 60 };
    const proxima = await page.evaluate(f => {
      aquecerProxima({ ...f, currentTime: 10 });                // too early: nothing
      if (audioReserva.getAttribute('src')) return 'cedo';
      aquecerProxima(f);
      return audioReserva.src;
    }, fim);
    expect(proxima).toBe(await page.evaluate(() => new URL(`${BASE_URL}/${selectedAlbum.tracks[1].file}`, location.href).href));
    await expect.poll(() => page.evaluate(() => audioReserva.readyState)).toBeGreaterThanOrEqual(1);
    const antes = await page.evaluate(() => { window.__velho = document.getElementById('audio'); return __velho.volume; });
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    const estado = await page.evaluate(() => {
      const a = document.getElementById('audio');
      return { trocou: a !== __velho, src: a.src, faixa: currentTrack === selectedAlbum.tracks[1], velhoParado: __velho.paused && !__velho.getAttribute('src'),
               velhoId: __velho.id, ids: document.querySelectorAll('#audio').length, volume: a.volume };
    });
    expect(estado).toEqual({ trocou: true, src: proxima, faixa: true, velhoParado: true, velhoId: '', ids: 1, volume: antes });
    await expect.poll(() => page.evaluate(() => { const a = document.getElementById('audio'); return !a.paused && a.currentTime > 0.1; })).toBe(true);
    await expect(page.locator('#btn-play')).toHaveClass(/playing/);
    // pause/play act on the new element
    await page.locator('#btn-play').click();
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(true);
  });

  test('shuffle plays the pick it preloaded', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#track-list .track-item').first().click();
    await page.evaluate(() => { shuffleOn = true; _shufflePronto = null; aquecerProxima({ paused: false, duration: 100, currentTime: 60 }); });
    const pronta = await page.evaluate(() => _shufflePronto[1].file);
    expect(await page.evaluate(() => audioReserva.src)).toContain(pronta);
    await page.evaluate(() => playNext());
    expect(await page.evaluate(() => currentTrack.file)).toBe(pronta);
    expect(await page.evaluate(() => document.getElementById('audio').src)).toContain(pronta);
  });

  test('iOS refusing to start the spare: the track loads in the element that was playing', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#track-list .track-item').first().click();
    await expect.poll(() => page.evaluate(() => !document.getElementById('audio').paused)).toBe(true);
    const proxima = await page.evaluate(() => {
      aquecerProxima({ paused: false, duration: 100, currentTime: 60 });
      audioReserva.play = () => Promise.reject(new DOMException('locked screen', 'NotAllowedError'));
      window.__velho = document.getElementById('audio');
      __velho.dispatchEvent(new Event('ended'));
      return audioReserva.src || __velho.src;
    });
    await expect.poll(() => page.evaluate(() => document.getElementById('audio') === __velho && !__velho.paused)).toBe(true);
    expect(await page.evaluate(() => __velho.src)).toContain(await page.evaluate(() => selectedAlbum.tracks[1].file));
    expect(await page.evaluate(() => [audioReserva.getAttribute('src'), audioReserva.id, document.querySelectorAll('#audio').length])).toEqual([null, '', 1]);
  });

  test('a track other than the preloaded one empties the spare', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#track-list .track-item').first().click();
    await page.evaluate(() => aquecerProxima({ paused: false, duration: 100, currentTime: 60 }));
    expect(await page.evaluate(() => !!audioReserva.getAttribute('src'))).toBe(true);
    await page.locator('#track-list .track-item').nth(2).click();
    expect(await page.evaluate(() => audioReserva.getAttribute('src'))).toBeNull();
    expect(await page.evaluate(() => document.getElementById('audio').src)).toContain(await page.evaluate(() => selectedAlbum.tracks[2].file));
  });
});

// Celular: o ▶ do card fica no meio da capa (ficava no canto de baixo à direita, e um toque no meio só abria o álbum),
// e Enter na busca fecha a gaveta de faixas para mostrar o resultado.
test.describe('phone grid and search', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the card ▶ sits in the middle of the cover', async ({ page }) => {
    await gotoWithFixture(page);
    const c = card(page, 'Construção');
    // capa e botão medidos no mesmo instante: o grid virtual pode reposicionar o card entre duas medições
    // (e, no redesenho de 50 ms depois do primeiro layout, trocar o card entre achá-lo e medi-lo: estilo '' e caixa 0)
    let m;
    await expect.poll(async () => (m = await c.evaluate(card => {
      if (!card.isConnected) return null;
      const capa = card.querySelector('.album-cover-thumb').getBoundingClientRect();
      const el = card.querySelector('.card-play'), r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return { capa: { x: capa.x, y: capa.y, width: capa.width, height: capa.height },
               cx: r.x + r.width / 2, cy: r.y + r.height / 2, ji: cs.justifyItems, ai: cs.alignItems };
    }))).toBeTruthy();
    const { capa } = m;
    expect(m.ji).toMatch(/center/);   // grid de um item: com place-items center o ::before fica no meio da caixa
    expect(m.ai).toMatch(/center/);
    expect(Math.abs(m.cx - (capa.x + capa.width / 2))).toBeLessThan(2);
    expect(Math.abs(m.cy - (capa.y + capa.height / 2))).toBeLessThan(2);
    // um toque no meio da capa (o centro do .card-play) toca o álbum
    await c.locator('.card-play').tap();
    await expect.poll(() => page.evaluate(() => document.getElementById('audio').paused)).toBe(false);
    await expect(page.locator('#drawer-track-list .track-item').first()).toHaveClass(/playing/);
  });

  for (const tecla of ['Enter', 'NumpadEnter']) {
    test(`${tecla} in the search closes the track drawer`, async ({ page }) => {
      await gotoWithFixture(page);
      await card(page, 'Construção').locator('.album-item-title').click();
      await expect(page.locator('#mobile-track-drawer')).toHaveClass(/open/);
      const busca = page.locator('#search-input');
      await busca.focus();
      await busca.fill('a');
      await busca.press(tecla);
      await expect(page.locator('#mobile-track-drawer')).not.toHaveClass(/open/);
      await expect(page.locator('#btn-tracklist')).toHaveAttribute('aria-expanded', 'false');
      expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('search-input');   // fecha o teclado
    });
  }

  test('typing without Enter leaves the drawer open', async ({ page }) => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#search-input').fill('a');
    await page.waitForTimeout(300);
    await expect(page.locator('#mobile-track-drawer')).toHaveClass(/open/);
  });
});

// Phones: tapping an album opens its drawer while another one plays, so the album on screen (`selectedAlbum`) is not
// the one playing. The next track must come from the playing album, never jump to the first track of the one on
// screen (it did: indexOf(currentTrack) was -1 there, and every track counts as "after -1").
test.describe('next track on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const tocarConstrucao = async page => {
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.locator('#drawer-track-list .track-item').first().click();
    await expect.poll(() => page.evaluate(() => !document.getElementById('audio').paused)).toBe(true);
    await page.evaluate(() => closeMobileDrawer());
  };
  const estado = page => page.evaluate(() => {
    const a = document.getElementById('audio');
    return { faixa: currentTrack.title, src: decodeURIComponent(a.src.split('/').pop()), tocando: !a.paused, ids: document.querySelectorAll('#audio').length };
  });

  test('with another album open, ended plays the next track of the playing album', async ({ page }) => {
    await tocarConstrucao(page);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    expect(await page.evaluate(() => selectedAlbum.tracks[0].title)).toBe('Tudo que Você Podia Ser');
    // the spare preloads the playing album's next track, not the open album's first
    await page.evaluate(() => aquecerProxima({ paused: false, duration: 100, currentTime: 60 }));
    expect(decodeURIComponent(await page.evaluate(() => audioReserva.src))).toContain('02 Deus lhe Pague.mp3');
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    await expect.poll(() => estado(page)).toEqual({ faixa: 'Deus lhe Pague', src: '02 Deus lhe Pague.mp3', tocando: true, ids: 1 });
    await expect(page.locator('#player-title')).toContainText('Deus lhe Pague');
    // previous, near the start of the track, goes back within the playing album too
    await page.evaluate(() => { document.getElementById('audio').currentTime = 0; playPrevious(); });
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Construção', src: '01 Construção.mp3' });
  });

  test('the lock-screen "next" button with another album open stays in the playing album', async ({ page }) => {
    await tocarConstrucao(page);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.evaluate(() => playNext());
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Deus lhe Pague', src: '02 Deus lhe Pague.mp3' });
  });

  test('three tracks in a row swap cleanly: one #audio, the UI follows each track', async ({ page }) => {
    await tocarConstrucao(page);
    for (const [arquivo, titulo] of [['02 Deus lhe Pague.mp3', 'Deus lhe Pague'], ['03 Samba de Orly.mp3', 'Samba de Orly']]) {
      await page.evaluate(() => aquecerProxima({ paused: false, duration: 100, currentTime: 60 }));
      await expect.poll(() => page.evaluate(() => audioReserva.readyState)).toBeGreaterThanOrEqual(1);
      await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
      await expect.poll(() => estado(page)).toEqual({ faixa: titulo, src: arquivo, tocando: true, ids: 1 });
      await expect(page.locator('#player-title')).toContainText(titulo);
      expect(await page.evaluate(() => audioReserva.paused && !audioReserva.getAttribute('src'))).toBe(true);
    }
  });

  test('the album on screen stays put while the playing one advances, and the address keeps naming it', async ({ page }) => {
    await tocarConstrucao(page);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.evaluate(() => closeMobileDrawer());
    const antes = await page.evaluate(() => location.pathname + location.search + location.hash);
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Deus lhe Pague' });
    expect(await page.evaluate(() => selectedAlbum.tracks[0].title)).toBe('Tudo que Você Podia Ser');
    // a #t2 here would be "Cais" of Clube da Esquina, not what is playing
    expect(await page.evaluate(() => location.pathname + location.search + location.hash)).toBe(antes);
    // back on the playing album, the address names the track again
    await card(page, 'Construção').locator('.album-item-title').click();
    await page.evaluate(() => { closeMobileDrawer(); document.getElementById('audio').dispatchEvent(new Event('ended')); });
    await expect.poll(() => page.evaluate(() => /[#&?]t=?3\b/.test(location.hash + location.search))).toBe(true);
  });

  test('repeat all wraps to the playing album\'s first track, not the open one\'s', async ({ page }) => {
    await tocarConstrucao(page);
    await page.evaluate(() => { repeatMode = 'all'; playTrack(selectedAlbum.tracks[2]); });
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    expect(await page.evaluate(() => proximaPrevista()?.title)).toBe('Construção');
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Construção', src: '01 Construção.mp3' });
  });

  test('shuffle: "previous" after browsing returns to the album and track that played', async ({ page }) => {
    await tocarConstrucao(page);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.evaluate(() => { shuffleOn = true; _shufflePronto = null; playNext(); });
    await page.evaluate(() => { document.getElementById('audio').currentTime = 0; playPrevious(); });
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Construção', src: '01 Construção.mp3' });
  });

  test('the lock screen shows the track that is really playing after each change', async ({ page }) => {
    await tocarConstrucao(page);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.evaluate(() => aquecerProxima({ paused: false, duration: 100, currentTime: 60 }));
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    await expect.poll(() => page.evaluate(() => navigator.mediaSession?.metadata?.title ?? 'sem mediaSession'))
      .toMatch(/Deus lhe Pague|sem mediaSession/);
  });

  test('a saved queue survives browsing another album and ends only when a track outside it plays', async ({ page }) => {
    await tocarConstrucao(page);
    await page.evaluate(() => {
      const por = t => albums.find(a => a.tracks[0].title === t);
      setSavedQueue([por('Construção'), albums.find(a => a.title === 'Caetano Veloso' || a.name === 'Caetano Veloso') ?? albums.find(a => !a.tracks.some(x => x.title === 'Construção' || x.title === 'Tudo que Você Podia Ser'))]);
      playTrack(selectedAlbum.tracks[selectedAlbum.tracks.length - 1]);
    });
    const segunda = await page.evaluate(() => savedQueue[1].tracks.find(trackPlayable).title);
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.evaluate(() => document.getElementById('audio').dispatchEvent(new Event('ended')));
    await expect.poll(() => estado(page)).toMatchObject({ faixa: segunda, tocando: true });
    expect(await page.evaluate(() => !!savedQueue)).toBe(true);
    // a track of the album open in the drawer, outside the queue: the queue ends at once
    await card(page, 'Clube da Esquina').locator('.album-item-title').click();
    await page.locator('#drawer-track-list .track-item').first().click();
    await expect.poll(() => page.evaluate(() => savedQueue)).toBeNull();
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Tudo que Você Podia Ser' });
  });

  // Screen locked / app in the background: iOS refuses play() on an element the listener never started, and the old
  // one has been paused and emptied by then, so a swap there left the album silent. Hidden, the next track loads in
  // the element that was playing, synchronously inside 'ended', the way the player worked before it had two.
  test('with the page hidden, the next track plays in the same element (no swap)', async ({ page }) => {
    await page.addInitScript(() => {
      let oculta = false;
      Object.defineProperty(document, 'hidden', { get: () => oculta, configurable: true });
      Object.defineProperty(document, 'visibilityState', { get: () => oculta ? 'hidden' : 'visible', configurable: true });
      window.__ocultar = v => { oculta = v; };
      // like iOS with the screen locked: only an element the user already started may play, and one paused by
      // script while hidden has lost the audio session (a track that just ended was not paused by script)
      const play = HTMLMediaElement.prototype.play, pause = HTMLMediaElement.prototype.pause;
      const liberados = new WeakSet(), parados = new WeakSet();
      HTMLMediaElement.prototype.play = function () {
        if (oculta && (!liberados.has(this) || parados.has(this))) return Promise.reject(new DOMException('locked', 'NotAllowedError'));
        liberados.add(this);
        return play.call(this);
      };
      HTMLMediaElement.prototype.pause = function () {
        if (oculta && !this.paused) parados.add(this);
        return pause.call(this);
      };
    });
    await tocarConstrucao(page);
    await page.evaluate(() => aquecerProxima({ paused: false, duration: 100, currentTime: 60 }));
    await expect.poll(() => page.evaluate(() => audioReserva.readyState)).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => { window.__velho = document.getElementById('audio'); __ocultar(true); __velho.dispatchEvent(new Event('ended')); });
    await expect.poll(() => estado(page)).toEqual({ faixa: 'Deus lhe Pague', src: '02 Deus lhe Pague.mp3', tocando: true, ids: 1 });
    expect(await page.evaluate(() => document.getElementById('audio') === __velho)).toBe(true);
    expect(await page.evaluate(() => audioReserva.getAttribute('src'))).toBeNull();
  });
  test('back on screen after a hidden change, the next change is gapless again', async ({ page }) => {
    await page.addInitScript(() => {
      let oculta = false;
      Object.defineProperty(document, 'hidden', { get: () => oculta, configurable: true });
      window.__ocultar = v => { oculta = v; };
    });
    await tocarConstrucao(page);
    await page.evaluate(() => { __ocultar(true); document.getElementById('audio').dispatchEvent(new Event('ended')); });
    await expect.poll(() => estado(page)).toMatchObject({ faixa: 'Deus lhe Pague', tocando: true });
    await page.evaluate(() => { __ocultar(false); aquecerProxima({ paused: false, duration: 100, currentTime: 60 }); });
    await expect.poll(() => page.evaluate(() => audioReserva.readyState)).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => { window.__velho = document.getElementById('audio'); __velho.dispatchEvent(new Event('ended')); });
    await expect.poll(() => estado(page)).toEqual({ faixa: 'Samba de Orly', src: '03 Samba de Orly.mp3', tocando: true, ids: 1 });
    expect(await page.evaluate(() => document.getElementById('audio') !== __velho)).toBe(true);
  });
});

// The owner asked for no pinch zoom on phones (2026-12-06): the viewport forbids it, CSS drops pinch/double-tap from
// touch-action, and iOS's own gesture events (which ignore both) are cancelled.
test.describe('no pinch zoom', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const pagina of ['/', '/radio.html']) {
    test(`blocked on ${pagina}`, async ({ page }) => {
      if (pagina === '/') await gotoWithFixture(page);
      else {
        const { fixtureGz } = require('./helpers');
        await page.route(/(uqt|homi)-albums\.json\.gz/, route => route.fulfill({ status: 200, headers: { 'Content-Type': 'application/gzip' }, body: fixtureGz }));
        await page.route('**/*.mp3', route => route.fulfill({ status: 200, body: Buffer.alloc(0) }));
        await page.route('**/capa-min.jpg', route => route.fulfill({ status: 404 }));
        await page.route(/cdn\.tocador\.cc/, route => route.fulfill({ status: 204 }));
        await page.goto(pagina);
      }
      const r = await page.evaluate(() => {
        const cancelado = tipo => { const e = new Event(tipo, { cancelable: true, bubbles: true }); document.body.dispatchEvent(e); return e.defaultPrevented; };
        return {
          viewport: document.querySelector('meta[name=viewport]').content,
          touch: getComputedStyle(document.body).touchAction,
          gestos: ['gesturestart', 'gesturechange'].map(cancelado),
        };
      });
      expect(r.viewport).toMatch(/user-scalable=no/);
      expect(r.viewport).toMatch(/maximum-scale=1/);
      expect(r.touch).toBe('pan-x pan-y');
      expect(r.gestos).toEqual([true, true]);
      // a two-finger move is cancelled, one finger (scrolling) is not
      if (await page.evaluate(() => typeof TouchEvent !== 'undefined' && typeof Touch !== 'undefined')) {
        const res = await page.evaluate(() => { try { return [2, 1].map(n => {
          const toques = Array.from({ length: n }, (_, i) => new Touch({ identifier: i, target: document.body, clientX: 100 + i * 50, clientY: 300 }));
          const e = new TouchEvent('touchmove', { touches: toques, cancelable: true, bubbles: true });
          document.body.dispatchEvent(e);
          return e.defaultPrevented;
        }); } catch (_) { return null; } });   // WebKit has no Touch constructor
        if (res) expect(res).toEqual([true, false]);
      }
    });
  }
});

// Arrastar o dedo na barra seekava a cada touchmove (um Range request por movimento no celular). Agora o preenchimento
// segue o dedo e o seek acontece uma vez, no touchend (6ce3ef3; o mesmo commit tirou o position: relative do
// .progress-fill, e a bolinha foi parar no fim da barra, e um toque antes da duração seekava para 0:00).

test.describe('touch seek on the progress bar', () => {
  test.beforeEach(async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'desktop WebKit has no Touch constructor');
    await gotoWithFixture(page);
    await card(page, 'Construção').locator('.album-item-title').click();
  });
  const BAR = '#main-progress-bar';

  test('the fill follows the finger and the seek happens once, on touchend', async ({ page }) => {
    await touchSeek.armar(page, 200);
    await touchSeek.tocar(page, BAR, 'touchstart', 0.2);
    await touchSeek.tocar(page, BAR, 'touchmove', 0.5);
    await touchSeek.tocar(page, BAR, 'touchmove', 0.8);
    expect(await touchSeek.seeks(page)).toEqual([]);
    const largura = () => page.evaluate(sel => {
      const bar = document.querySelector(sel);
      return document.querySelector(`${sel} .progress-fill`).getBoundingClientRect().width / bar.getBoundingClientRect().width;
    }, BAR);
    expect(await largura()).toBeCloseTo(0.8, 1);
    await touchSeek.tocar(page, BAR, 'touchend', 0.8);
    const seeks = await touchSeek.seeks(page);
    expect(seeks).toHaveLength(1);
    expect(seeks[0]).toBeCloseTo(160, 0);
    await expect(page.locator(BAR)).not.toHaveClass(/previewing/);
  });

  test('a cancelled touch seeks nowhere', async ({ page }) => {
    await touchSeek.armar(page, 200);
    await touchSeek.tocar(page, BAR, 'touchstart', 0.3);
    await touchSeek.tocar(page, BAR, 'touchmove', 0.6);
    await touchSeek.tocar(page, BAR, 'touchcancel', 0.6);
    expect(await touchSeek.seeks(page)).toEqual([]);
    await expect(page.locator(BAR)).not.toHaveClass(/previewing/);
  });

  test('a tap before the duration is known does not jump to 0:00', async ({ page }) => {
    await touchSeek.armar(page, NaN);
    await touchSeek.tocar(page, BAR, 'touchstart', 0.7);
    await touchSeek.tocar(page, BAR, 'touchend', 0.7);
    expect(await touchSeek.seeks(page)).toEqual([]);
  });

  test('the thumb rides the end of the fill, not the end of the bar', async ({ page }) => {
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('progress-fill')).position)).toBe('relative');
  });
});
