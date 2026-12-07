// Canônicas das URLs de filtro do player (Search Console, 2026-12-07: 372 "o Google escolheu outra canônica" e 126
// "rastreada, mas não indexada"). ?artista= se declarava canônica de si mesma, embora a página do artista seja noindex
// por escolha: milhares de cópias finas da grade. ?genero= caía em ?acervo=, quando há uma página de gênero indexável.
const { test, expect } = require('@playwright/test');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const { fixtureGz } = require('./helpers');

test.use({ serviceWorkers: 'block' });

const paths = JSON.parse(zlib.gunzipSync(fixtureGz)).albums.map(a => a.path.normalize('NFC'));
const indice = { v: 2, g: ['Latin---Samba', 'Jazz---Jazz-Funk'], a: Object.fromEntries(paths.map((p, i) => [p, i === 0 ? [0, 1] : [0]])) };
const gz = body => ({ status: 200, headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' }, body });

async function abrir(page, url) {
  await page.route(/-albums\.json\.gz|example\.com\/x\.json\.gz/, r => r.fulfill(gz(fixtureGz)));
  await page.route('**/*-genres.json.gz', r => r.fulfill(gz(zlib.gzipSync(JSON.stringify(indice)))));
  await page.route('**/capa-m*.jpg', r => r.fulfill({ status: 404 }));
  await page.route('**/report-error', r => r.fulfill({ status: 204 }));
  await page.goto(url);
  await page.waitForSelector('.album-item');
}
const canonica = page => page.locator('link[rel="canonical"]').getAttribute('href');
const ogUrl = page => page.locator('meta[property="og:url"]').getAttribute('content');

test('um filtro de artista aponta para o acervo, não para si mesmo', async ({ page }) => {
  await abrir(page, '/?acervo=uqt&artista=' + encodeURIComponent('Chico Buarque'));
  const origem = new URL(page.url()).origin;
  expect(await canonica(page)).toBe(`${origem}/?acervo=uqt`);
  expect(await ogUrl(page)).toBe(`${origem}/?acervo=uqt`);
});

test('um filtro de gênero aponta para a página do gênero', async ({ page }) => {
  await abrir(page, '/?acervo=uqt&genero=' + encodeURIComponent('Latin---Samba'));
  expect(await canonica(page)).toBe('https://tocador.cc/uqt/genero/latin-samba/');
  expect(await ogUrl(page)).toBe('https://tocador.cc/uqt/genero/latin-samba/');
  // a de nível de cima também
  await abrir(page, '/?acervo=uqt&genero=Jazz');
  expect(await canonica(page)).toBe('https://tocador.cc/uqt/genero/jazz/');
});

test('com um álbum na URL, a página do álbum vence o filtro de gênero', async ({ page }) => {
  await abrir(page, `/?acervo=uqt&genero=Latin&album=${encodeURIComponent(paths[0])}`);
  await expect.poll(() => canonica(page)).toMatch(/^https:\/\/tocador\.cc\/uqt\/[^/]+\/$/);
  expect(await canonica(page)).not.toContain('/genero/');
});

test('um acervo de terceiros com ?genero= não inventa página no tocador.cc', async ({ page }) => {
  await abrir(page, '/?acervo=' + encodeURIComponent('https://example.com/x.json.gz') + '&genero=Latin');
  expect(await canonica(page)).not.toContain('/genero/');
});

test('a rádio tem canônica, como as outras páginas do sitemap', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'radio.html'), 'utf8');
  expect(html).toContain('<link rel="canonical" href="https://tocador.cc/radio">');
});
