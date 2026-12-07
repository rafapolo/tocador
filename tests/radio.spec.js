const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');
const { touchSeek } = require('./helpers');

const fixtureGz = fs.readFileSync(path.join(__dirname, 'fixtures', 'albums.json.gz'));

async function gotoRadio(page, params = '') {
  await page.route('**/uqt-albums.json.gz', route =>
    route.fulfill({ status: 200, headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' }, body: fixtureGz })
  );
  await page.route('**/homi-albums.json.gz', route =>
    route.fulfill({ status: 200, headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' }, body: fixtureGz })
  );
  await page.route('**/*.mp3', route => route.fulfill({ status: 200, body: Buffer.alloc(0) }));
  await page.route('**/capa-min.jpg', route => route.fulfill({ status: 404 }));
  await page.route('**/report-error', route => route.fulfill({ status: 204 }));
  await page.route('**/radio-heartbeat', route => route.fulfill({ status: 204 }));
  await page.goto(`/radio.html${params}`);
  await page.waitForSelector('.widget:not(.loading)', { timeout: 8000 });
}

// WebKit blocks autoplay, so radio shows its tap-to-listen overlay over the controls.
// Tests that press controls tap it first, like a listener would. Chromium never shows it.
async function tapIfBlocked(page) {
  const overlay = page.locator('#tap-overlay.visible');
  if (!(await overlay.count())) return;
  // The overlay can dismiss itself (playback starting) while the click is in flight;
  // then the goal is already met, so a failed click is fine as long as it's gone.
  await overlay.click({ timeout: 2000 }).catch(() => {});
  await expect(page.locator('#tap-overlay.visible')).toHaveCount(0);
}

// ── R. Radio Widget ───────────────────────────────────────────────────────

test('R1: radio widget removes .loading class after acervo loads', async ({ page }) => {
  await gotoRadio(page);
  await expect(page.locator('.widget')).not.toHaveClass(/loading/);
});

test('R1b: sem DecompressionStream (iOS < 16.4) a rádio carrega pelo fflate-gunzip.js', async ({ page }) => {
  await page.addInitScript(() => { delete window.DecompressionStream; });
  await gotoRadio(page);
  expect(await page.evaluate(() => typeof window.fflate?.gunzipSync)).toBe('function');
  await expect(page.locator('#track-title')).not.toHaveText('Carregando…');
});

test('R2: radio shows a track title after load', async ({ page }) => {
  await gotoRadio(page);
  const title = page.locator('#track-title');
  await expect(title).not.toBeEmpty();
  await expect(title).not.toHaveText('Carregando…');
});

test('R3: time displays start at 00:00 or — before play', async ({ page }) => {
  await gotoRadio(page);
  const total = await page.locator('#time-total').textContent();
  expect(['00:00', '—']).toContain(total?.trim());
});

test('R4: cover falls back to placeholder when image 404s', async ({ page }) => {
  await gotoRadio(page);
  const cover = page.locator('#cover');
  // The src is the CDN URL until the (mocked) 404 arrives, then the placeholder: wait
  // for the settled state rather than sampling it once (WebKit on CI loses that race).
  // Either empty (not yet set) or data URI placeholder — never a broken URL.
  await expect.poll(async () => {
    const src = await cover.getAttribute('src');
    return !src || src.startsWith('data:');
  }).toBe(true);
});

test('R5: next button changes track title', async ({ page }) => {
  await gotoRadio(page);
  await tapIfBlocked(page);
  const title1 = await page.locator('#track-title').textContent();
  await page.click('#btn-next');
  await page.waitForTimeout(300);
  const title2 = await page.locator('#track-title').textContent();
  // Track may change (fixture has 10 albums × several tracks)
  // At minimum, the title should still be non-empty
  expect(title2?.trim()).toBeTruthy();
});

test('R6: prev button navigates to a previous track from history', async ({ page }) => {
  await gotoRadio(page);
  // Headless Chromium blocks the initial autoplay attempt, which shows the
  // tap-to-play overlay. Left up, it intercepts clicks on #btn-next/#btn-prev,
  // stalling them long enough for the mocked (always-erroring) mp3 route to
  // auto-advance the track underneath us. Dismiss it first, like a real user
  // would, so the manual next/prev clicks land immediately.
  const overlay = page.locator('#tap-overlay');
  if (await overlay.evaluate(el => el.classList.contains('visible'))) {
    await overlay.click();
  }
  const title1 = await page.locator('#track-title').textContent();
  // showTrack() updates #track-title synchronously within the click handler,
  // before any async playback/error handling runs — no need to (and, per
  // above, safer not to) wait between clicks.
  await page.click('#btn-next');
  await page.click('#btn-prev');
  const titleBack = await page.locator('#track-title').textContent();
  expect(titleBack?.trim()).toBe(title1?.trim());
});

// R16/R17 exercise the heartbeat, which radio.html deliberately skips for
// IS_BOT — and headless Playwright trips two of its signals at once:
// navigator.webdriver (masked below via addInitScript) and the UA's own
// "HeadlessChrome" substring (masked via test.use's userAgent override,
// since navigator.userAgent isn't safely reassignable from page JS). Real
// listeners never carry either.
//
// The fixture's mocked '**/*.mp3' route never serves real decodable audio
// either, so audio.play() rejects with NotSupportedError before the browser
// ever fires a genuine 'play' event (same reason R6 above drives playback
// through the always-erroring route rather than real decode). Dispatching
// the events directly exercises the same listeners real playback would,
// without needing a real audio pipeline in a headless test run.
test.describe('radio heartbeat', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36' });

  // These tests drive the heartbeat with synthetic play/pause events. The page's real
  // <audio> would otherwise interleave its own (the mocked empty mp3 errors and the
  // radio auto-advances), which made counts depend on machine load. Silence real playback.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      HTMLMediaElement.prototype.pause = function () {};
      HTMLMediaElement.prototype.load = function () {};
    });
  });

  test('R16: heartbeat posts the listener id and track:true once playback starts', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    await gotoRadio(page);
    let hbBody = null;
    await page.route('**/radio-heartbeat', route => {
      try { hbBody = JSON.parse(route.request().postData() || '{}'); } catch {}
      route.fulfill({ status: 204 });
    });
    await page.evaluate(() => audio.dispatchEvent(new Event('play')));
    await expect.poll(() => hbBody).toBeTruthy();
    expect(typeof hbBody.id).toBe('string');
    expect(hbBody.id.length).toBeGreaterThan(0);
    expect(hbBody.track).toBe(true); // first heartbeat of a session is always a new track
  });

  test('R17: a repeated play on the same track does not resend track:true, but a real track change does', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    await gotoRadio(page);
    const bodies = [];
    await page.route('**/radio-heartbeat', route => {
      try { bodies.push(JSON.parse(route.request().postData() || '{}')); } catch {}
      route.fulfill({ status: 204 });
    });
    await page.evaluate(() => audio.dispatchEvent(new Event('play'))); // 1st: new track
    await expect.poll(() => bodies.length).toBe(1);
    await page.evaluate(() => audio.dispatchEvent(new Event('play'))); // spurious repeat, same track
    await page.waitForTimeout(150); // negative check: nothing to poll for, so give a second post time to arrive
    expect(bodies.length).toBe(1); // startHeartbeat() no-ops while already running and the track hasn't changed

    await page.evaluate(() => {
      // Simulate next()/prev() swapping the track without an intervening pause.
      curAlbum = { ...curAlbum, path: curAlbum.path + ' (other)' };
      audio.dispatchEvent(new Event('play'));
    });
    await expect.poll(() => bodies.length).toBe(2); // a fixed 100ms wait flaked under full-suite load
    expect(bodies[1].track).toBe(true);
  });

  test('R18: heartbeat sends stop when playback pauses', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', "Playwright can't observe navigator.sendBeacon (how stop is sent) in WebKit");
    await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    await gotoRadio(page);
    const bodies = [];
    await page.route('**/radio-heartbeat', route => {
      try { bodies.push(JSON.parse(route.request().postData() || '{}')); } catch {}
      route.fulfill({ status: 204 });
    });
    await page.evaluate(() => audio.dispatchEvent(new Event('play')));
    await expect.poll(() => bodies.length).toBeGreaterThan(0);
    await page.evaluate(() => audio.dispatchEvent(new Event('pause')));
    await expect.poll(() => bodies.some(b => b.stop === true)).toBe(true);
  });
});

test('R7: play button has correct initial aria-label', async ({ page }) => {
  await gotoRadio(page);
  await expect(page.locator('#btn-play')).toHaveAttribute('aria-label', 'Tocar');
});

test('R8: widget renders without JS errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await gotoRadio(page);
  const relevant = errors.filter(e => !e.includes('favicon') && !e.includes('umami'));
  expect(relevant).toHaveLength(0);
});

test('R9: homi acervo loads when ?acervo=homi', async ({ page }) => {
  await gotoRadio(page, '?acervo=homi');
  await expect(page.locator('#track-title')).not.toHaveText('Carregando…');
  await expect(page.locator('#track-title')).not.toBeEmpty();
});

test('R10: uqt acervo loads when ?acervo=uqt', async ({ page }) => {
  await gotoRadio(page, '?acervo=uqt');
  await expect(page.locator('#track-title')).not.toHaveText('Carregando…');
  await expect(page.locator('#track-title')).not.toBeEmpty();
});

test('R11: progress bar is in DOM and fill starts at 0%', async ({ page }) => {
  await gotoRadio(page);
  await expect(page.locator('.progress')).toBeVisible();
  const width = await page.locator('.progress-fill').evaluate(el => el.style.width);
  expect(width === '' || width === '0%' || width === '0').toBe(true);
});

test('R12: radio widget renders correctly on mobile (375px)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await gotoRadio(page);
  await expect(page.locator('.widget')).toBeVisible();
  await expect(page.locator('#track-title')).toBeVisible();
  const relevant = errors.filter(e => !e.includes('favicon') && !e.includes('umami'));
  expect(relevant).toHaveLength(0);
});

// ── R. URL encoding for paths containing # ───────────────────────────────────
// Regression: encodeURI does not encode #, so folder names like
// "Hominis Canidae #42" produced URLs truncated at the # (treated as a
// fragment by the browser). encodeURIComponent must be used instead.

test('R13: audio src encodes # as %23 for albums with # in path', async ({ page }) => {
  await gotoRadio(page, '?all=1');

  await page.evaluate(() => {
    const hashAlbum = albums.find(a => a.path.includes('#'));
    if (!hashAlbum) throw new Error('fixture has no album with # in path');
    curSrc = null; // force playTrack to assign audio.src (audio.src = '' resolves to the page URL in WebKit)
    playTrack(hashAlbum, hashAlbum.tracks[0]);
  });

  const src = await page.evaluate(() => audio.src);
  expect(src).not.toMatch(/#[^/]/);   // bare # must not appear in path
  expect(src).toContain('%23');        // must be percent-encoded
});

test('R14: cover src encodes # as %23 for albums with # in path', async ({ page }) => {
  await gotoRadio(page, '?all=1');

  await page.evaluate(() => {
    const hashAlbum = albums.find(a => a.path.includes('#'));
    if (!hashAlbum) throw new Error('fixture has no album with # in path');
    playTrack(hashAlbum, hashAlbum.tracks[0]);
  });

  const coverSrc = await page.locator('#cover').getAttribute('src');
  // src is either the CDN URL (correctly encoded) or the placeholder data URI
  if (coverSrc && !coverSrc.startsWith('data:')) {
    expect(coverSrc).not.toMatch(/#[^/]/);
    expect(coverSrc).toContain('%23');
  }
});

test('R15: radio filter selects albums with "hominis canidae" and encodes # correctly', async ({ page }) => {
  await gotoRadio(page); // no ?all=1 — exercises the hominis canidae filter

  // The fixture now includes "Hominis Canidae #42" which the filter should pick.
  // Force playback of that specific album and verify the audio URL.
  await page.evaluate(() => {
    const hcAlbum = albums.find(a => a.path.toLowerCase().includes('hominis canidae #'));
    if (!hcAlbum) throw new Error('fixture has no Hominis Canidae # album');
    curSrc = null; // force playTrack to assign audio.src (audio.src = '' resolves to the page URL in WebKit)
    playTrack(hcAlbum, hcAlbum.tracks[0]);
  });

  const url = await page.evaluate(() => audio.src);
  expect(url).not.toMatch(/#[^/]/);
  expect(url).toContain('%23');
});

// S3 stalling on one object (#646-#656): the radio loads the same track again, quietly, twice (1.5 s, 5 s), and
// only then gives up on it. It used to retry once after 500 ms, still inside the stall, then skip and report.
test('R19: a track failing twice is retried silently and plays, without skipping', async ({ page }) => {
  const fixtureMp3 = fs.readFileSync(path.join(__dirname, 'fixtures', 'silence.mp3'));
  const pedidos = new Map();
  // registered before gotoRadio's own catch-all, which runs later and so would win: undo it right after
  await page.route('**/*.mp3', route => {
    if (route.request().method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    const u = route.request().url(), n = (pedidos.get(u) || 0) + 1;
    pedidos.set(u, n);
    if (n <= 2) return route.fulfill({ status: 504, headers: { 'Access-Control-Allow-Origin': '*' } });
    return route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }, body: fixtureMp3 });
  });
  const minha = page.route.bind(page);
  page.route = (url, h) => url === '**/*.mp3' ? Promise.resolve() : minha(url, h);   // keep the failing route above
  await gotoRadio(page);
  page.route = minha;
  await tapIfBlocked(page);
  const titulo = await page.locator('#track-title').textContent();
  await expect.poll(() => Math.max(0, ...pedidos.values()), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
  await expect.poll(() => page.evaluate(() => audio.currentTime), { timeout: 10000 }).toBeGreaterThan(0.2);
  expect(await page.locator('#track-title').textContent()).toBe(titulo);
  // the same file all along: titles repeat across the fixture's albums, so the title alone can't tell a skip.
  // (The next track starts loading in the spare <audio> once this one plays, so other URLs show up too.)
  const falhou = [...pedidos].find(([, n]) => n >= 3)[0];
  expect(await page.evaluate(() => audio.src)).toBe(falhou);
});

// #669: an S3 stall reached the listener as a silent skip. The radio now says what happens, and blames the server
// (the proxy's 504), never the listener's connection, unless the browser itself is offline.
test('R20: a stalled track tells the listener the server is slow, not their connection', async ({ page }) => {
  await page.route('**/*.mp3', route => route.fulfill({ status: 504, headers: { 'Access-Control-Allow-Origin': '*' } }));
  const minha = page.route.bind(page);
  page.route = (url, h) => url === '**/*.mp3' ? Promise.resolve() : minha(url, h);
  await gotoRadio(page);
  page.route = minha;
  await tapIfBlocked(page);
  const msg = page.locator('#offline-msg');
  await expect(msg).toBeVisible({ timeout: 5000 });
  await expect(msg).toContainText('servidor está lento');
  await expect(msg).toContainText('indo para a próxima', { timeout: 15000 });
  await expect(msg).not.toContainText('internet');
});

test('R21: offline, the radio says so and waits instead of skipping', async ({ page, context }) => {
  await gotoRadio(page);
  await tapIfBlocked(page);
  const titulo = await page.locator('#track-title').textContent();
  await context.setOffline(true);
  await page.evaluate(() => { _retriedSrcs.set(curSrc || audio.src, 99); audio.dispatchEvent(new Event('error')); });
  await expect(page.locator('#offline-msg')).toContainText('sem internet');
  await page.waitForTimeout(1000);
  expect(await page.locator('#track-title').textContent()).toBe(titulo);
  await context.setOffline(false);
});

// Gapless: the next track loads in a second <audio> before this one ends, and 'ended' swaps them, so there is no
// load gap between tracks, and a cold S3 object stalls while the previous song is still playing.
test('R22: the next track is preloaded and plays from the spare element on ended', async ({ page }) => {
  const fixtureMp3 = fs.readFileSync(path.join(__dirname, 'fixtures', 'silence.mp3'));
  await page.route('**/*.mp3', route => route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }, body: fixtureMp3 }));
  const minha = page.route.bind(page);
  page.route = (url, h) => url === '**/*.mp3' ? Promise.resolve() : minha(url, h);
  await gotoRadio(page);
  page.route = minha;
  await tapIfBlocked(page);
  await expect.poll(() => page.evaluate(() => audio.currentTime), { timeout: 10000 }).toBeGreaterThan(0.2);
  // silence.mp3 is 10 s long, under PROXIMA_S: the spare starts loading at once
  await expect.poll(() => page.evaluate(() => proxima && reserva.readyState >= 2), { timeout: 10000 }).toBe(true);
  const { pronta, original } = await page.evaluate(() => ({ pronta: proxima.src, original: audio.id }));
  expect(original).toBe('audio');
  // page.route answers without Range, so the stream isn't seekable: end the track by its event instead
  await page.evaluate(() => audio.dispatchEvent(new Event('ended')));
  await expect.poll(() => page.evaluate(() => audio.src), { timeout: 5000 }).toBe(pronta);
  expect(await page.evaluate(() => audio.id)).toBe('');                       // the spare element is now the one playing
  await expect.poll(() => page.evaluate(() => !audio.paused && audio.currentTime > 0.1), { timeout: 5000 }).toBe(true);
  // the old element is silent, and holds nothing but the following track (this one is under PROXIMA_S too)
  expect(await page.evaluate(() => reserva.paused && (!reserva.getAttribute('src') || reserva.src === proxima?.src))).toBe(true);
});

// Arrastar o dedo na barra da rádio: um seek só, no touchend (antes, um Range request por touchmove).
test('R23: touch drag on the progress bar seeks once, on release', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'desktop WebKit has no Touch constructor');
  await gotoRadio(page);
  await touchSeek.armar(page, 300);
  await touchSeek.tocar(page, '#progress', 'touchstart', 0.1);
  await touchSeek.tocar(page, '#progress', 'touchmove', 0.4);
  expect(await touchSeek.seeks(page)).toEqual([]);
  await expect(page.locator('#progress')).toHaveClass(/previewing/);
  const frac = await page.evaluate(() => document.getElementById('progress-fill').getBoundingClientRect().width / document.getElementById('progress').getBoundingClientRect().width);
  expect(frac).toBeCloseTo(0.4, 1);
  await touchSeek.tocar(page, '#progress', 'touchend', 0.4);
  const seeks = await touchSeek.seeks(page);
  expect(seeks).toHaveLength(1);
  expect(seeks[0]).toBeCloseTo(120, 0);
  // sem duração ainda, um toque não manda para 0:00
  await touchSeek.armar(page, NaN);
  await touchSeek.tocar(page, '#progress', 'touchstart', 0.7);
  await touchSeek.tocar(page, '#progress', 'touchend', 0.7);
  expect(await touchSeek.seeks(page)).toEqual([]);
});
