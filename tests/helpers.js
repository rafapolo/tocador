// Shared by the player specs: the albums fixture, a decodable silent MP3 and gotoWithFixture().
const path = require('path');
const fs = require('fs');

const fixturePath = path.join(__dirname, 'fixtures', 'albums.json.gz');
const fixtureGz = fs.readFileSync(fixturePath);
// A real, decodable 10s silence. An empty body made audio.play() reject with
// NotSupportedError, so the 'pause' event stripped the .playing class that
// playTrack() sets optimistically — a race the button-state tests lost about
// one run in three. Long enough that no test outlives it and hits 'ended'.
const fixtureMp3 = fs.readFileSync(path.join(__dirname, 'fixtures', 'silence.mp3'));

// The real CDN answers Range with 206; Chromium can't seek a plain 200 body (empty `seekable`).
function rangedMp3(route) {
  const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
  if (!m) return route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }, body: fixtureMp3 });
  const ini = +m[1], fim = m[2] ? Math.min(+m[2], fixtureMp3.length - 1) : fixtureMp3.length - 1;
  return route.fulfill({ status: 206, body: fixtureMp3.subarray(ini, fim + 1), headers: {
    'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Content-Range': `bytes ${ini}-${fim}/${fixtureMp3.length}` } });
}

async function gotoWithFixture(page, url = '/', { blockAudio = false, ranges = false } = {}) {
  // Clear persisted player state so shuffle/repeat start at defaults
  await page.addInitScript(() => {
    localStorage.removeItem('uqt-shuffle');
    localStorage.removeItem('uqt-repeat');
    localStorage.removeItem('uqt-volume');
    localStorage.removeItem('homi-shuffle');
    localStorage.removeItem('homi-repeat');
    localStorage.removeItem('homi-volume');
    // Live player prefs start at defaults, once per test: a reload inside a test keeps them.
    if (!sessionStorage.getItem('pw-prefs-limpas')) {
      sessionStorage.setItem('pw-prefs-limpas', '1');
      for (const k of Object.keys(localStorage)) {
        if (/^tocador-(shuffle|repeat|volume|rate|position|ordem|sleep)/.test(k)) localStorage.removeItem(k);
      }
    }
    localStorage.setItem('tocador-browse-collapsed', 'true');
  });
  await page.route('**/uqt-albums.json.gz', route => {
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' },
      body: fixtureGz,
    });
  });
  await page.route('**/homi-albums.json.gz', route => {
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' },
      body: fixtureGz,
    });
  });
  await page.route('**/*-genres.json.gz', route => route.fulfill({ status: 404 }));
  // Block audio and image network requests to keep tests fast
  await page.route('**/*.mp3', route => blockAudio
    ? route.abort()
    : ranges ? rangedMp3(route)
    : route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }, body: fixtureMp3 }));
  await page.route('**/capa-m*.jpg', route => route.fulfill({ status: 404 }));
  await page.route('**/report-error', route => route.fulfill({ status: 204 }));
  await page.goto(url);
  // Wait for albums grid to be populated
  await page.waitForSelector('.album-item', { timeout: 8000 });
}

// A tab the app opens (target=_blank, cmd/ctrl + click) has none of the page's routes, so it would load the
// real catalogs from GitHub raw and hit the CDN, which also stalled a test in CI. Call before the click that
// opens it: everything off localhost is aborted for the whole context; the opener's page routes still win.
function keepNewTabsLocal(context) {
  return context.route(u => !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u.href), r => r.abort());
}


// Touch seek (tests/ux.spec.js, tests/radio.spec.js): instrumenta o <audio> que toca e dispara toques na barra.
const touchSeek = {
  armar: (page, duracao) => page.evaluate(d => {
    const a = audio; // the `let audio` of ui.js / radio.js: the element that plays
    window.__seeks = [];
    let t = 0;
    Object.defineProperty(a, 'duration', { configurable: true, get: () => d });
    Object.defineProperty(a, 'currentTime', { configurable: true, get: () => t, set: v => { t = v; window.__seeks.push(v); } });
  }, duracao),
  tocar: (page, sel, tipo, frac) => page.evaluate(([sel, tipo, frac]) => {
    const bar = document.querySelector(sel);
    const r = bar.getBoundingClientRect();
    const x = r.left + r.width * frac, y = r.top + r.height / 2;
    const toque = new Touch({ identifier: 1, target: bar, clientX: x, clientY: y });
    const fim = tipo === 'touchend' || tipo === 'touchcancel';
    bar.dispatchEvent(new TouchEvent(tipo, { bubbles: true, cancelable: true, touches: fim ? [] : [toque], changedTouches: [toque] }));
  }, [sel, tipo, frac]),
  seeks: page => page.evaluate(() => window.__seeks),
};

module.exports = { fixtureGz, fixtureMp3, rangedMp3, gotoWithFixture, keepNewTabsLocal, touchSeek };
