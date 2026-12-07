// Primeira visita: o catálogo não espera o config.json, a conexão com o GitHub Pages abre cedo e as fontes vêm daqui.
// Medido em 2026-12-07 (Chromium, 4G lento simulado, CPU 4×): o catálogo só era pedido depois de os 15 scripts
// chegarem e de mais uma ida e volta ao config.json, que no tocador.cc é sempre {}.
const { test, expect } = require('@playwright/test');
const { gotoWithFixture } = require('./helpers');

test.use({ serviceWorkers: 'block' });

test('o catálogo é pedido antes de o config.json responder', async ({ page }) => {
  let configRespondido = null, catalogoPedido = null;
  page.on('request', r => { if (/homi-albums\.json\.gz/.test(r.url()) && catalogoPedido == null) catalogoPedido = Date.now(); });
  await page.route('**/config.json', async route => {
    await new Promise(r => setTimeout(r, 1500));
    configRespondido = Date.now();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await gotoWithFixture(page);
  expect(catalogoPedido).not.toBeNull();
  expect(catalogoPedido).toBeLessThan(configRespondido);
  expect(await page.evaluate(() => activeAcervoKey)).toBe('homi');
});

test('um espelho cujo config.json pede outro acervo carrega esse, sem tratar o pedido adiantado como falha', async ({ page }) => {
  const pedidos = [], avisos = [];
  page.on('console', m => { if (/catalog fetch failed|genres/i.test(m.text())) avisos.push(m.text()); });
  page.on('request', r => { const m = /(uqt|homi)-albums\.json\.gz/.exec(r.url()); if (m) pedidos.push(m[1]); });
  await page.route('**/config.json', async route => {
    await new Promise(r => setTimeout(r, 300));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ acervo: 'uqt' }) });
  });
  await gotoWithFixture(page);
  expect(await page.evaluate(() => activeAcervoKey)).toBe('uqt');
  expect(pedidos).toContain('uqt');
  expect(pedidos[pedidos.length - 1]).toBe('uqt');
  expect(await page.evaluate(() => document.querySelector('#acervo-select')?.value)).toBe('uqt');
  expect(avisos).toEqual([]);
  await expect(page.locator('.album-not-found')).toHaveCount(0);
});

test('um ?acervo= que nem é URL válida mostra o aviso, em vez de deixar o esqueleto na tela', async ({ page }) => {
  await page.route('**/*-genres.json.gz', route => route.fulfill({ status: 404 }));
  await page.goto('/?acervo=' + encodeURIComponent('https://exa mple.com/x.json.gz'));
  await expect(page.locator('.album-not-found')).toBeVisible();
});

test('com ?acervo= na URL, só esse catálogo é pedido', async ({ page }) => {
  const pedidos = [];
  page.on('request', r => { const m = /(uqt|homi)-albums\.json\.gz/.exec(r.url()); if (m) pedidos.push(m[1]); });
  await gotoWithFixture(page, '/?acervo=uqt');
  expect(pedidos).toEqual(['uqt']);
});

test('as fontes vêm do próprio site e a conexão com o GitHub Pages abre cedo', async ({ page }) => {
  const terceiros = [];
  page.on('request', r => { if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) terceiros.push(r.url()); });
  await gotoWithFixture(page);
  expect(terceiros).toEqual([]);
  await expect(page.locator('link[rel="preconnect"][href="https://rafapolo.github.io"][crossorigin]')).toHaveCount(1);
  // sem preload de fonte: com prioridade alta, ela disputava a banda com o player.css e atrasava o primeiro desenho
  await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0);
  // as duas famílias do CSS carregam destes arquivos (latin), e o latin-ext não é baixado para texto em português
  await page.evaluate(() => document.fonts.ready);
  const fontes = await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/"/g, '')));
  expect(fontes).toEqual(expect.arrayContaining(['Inter', 'Playfair Display']));
  const baixadas = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name.split('/').pop()).filter(n => n.endsWith('.woff2')));
  expect(baixadas.sort()).toEqual(['inter-latin.woff2', 'playfair-latin.woff2']);
});

// O índice de gêneros (250 KB no homi) dividia a banda com o catálogo e segurava a grade ~1,2 s no 4G lento. Agora só
// é pedido quando o catálogo chega, salvo num link de gênero, que precisa dele para o primeiro desenho.
test.describe('índice de gêneros', () => {
  const zlib = require('zlib');
  const { fixtureGz } = require('./helpers');
  const paths = JSON.parse(zlib.gunzipSync(fixtureGz)).albums.map(a => a.path.normalize('NFC'));
  const indice = { v: 2, g: ['Latin---Samba', 'Jazz---Jazz-Funk'], a: Object.fromEntries(paths.map((p, i) => [p, i === 0 ? [0, 1] : [0]])) };
  const gz = body => ({ status: 200, headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' }, body });
  // registra quando o catálogo terminou de chegar e quando o índice foi pedido; o índice responde após `atraso` ms
  async function rotas(page, { atrasoCatalogo = 0, atraso = 0 } = {}) {
    const t = {};
    await page.route('**/homi-albums.json.gz', async r => {
      await new Promise(x => setTimeout(x, atrasoCatalogo));
      t.catalogo = Date.now();
      await r.fulfill(gz(fixtureGz));
    });
    return { t, generos: () => page.route('**/*-genres.json.gz', async r => {
      t.generos ??= Date.now();
      await new Promise(x => setTimeout(x, atraso));
      await r.fulfill(gz(zlib.gzipSync(JSON.stringify(indice)))).catch(() => {});
    }) };
  }

  test('sem gênero na URL, é pedido depois do catálogo e a grade não o espera', async ({ page }) => {
    const { t, generos } = await rotas(page, { atrasoCatalogo: 400, atraso: 2000 });
    await page.route('**/report-error', r => r.fulfill({ status: 204 }));
    await page.route('**/capa-m*.jpg', r => r.fulfill({ status: 404 }));
    await generos();
    await page.goto('/');
    await page.waitForSelector('.album-item', { timeout: 1500 });   // bem antes dos 2 s do índice
    expect(t.generos).toBeGreaterThanOrEqual(t.catalogo);
    await expect(page.locator('.browse-tab[data-tab="genres"]')).toBeHidden();
    // chegando, a aba aparece e o filtro funciona
    await expect(page.locator('.browse-tab[data-tab="genres"]')).toBeVisible({ timeout: 5000 });
    await page.evaluate(() => abrirGeneroNoBrowse('Jazz---Jazz-Funk'));
    await expect(page.locator('#search-count')).toHaveText('1 álbum');
  });

  test('um gênero escolhido antes de o índice chegar filtra a grade quando ele chega', async ({ page }) => {
    const { generos } = await rotas(page, { atraso: 1500 });
    await page.route('**/report-error', r => r.fulfill({ status: 204 }));
    await page.route('**/capa-m*.jpg', r => r.fulfill({ status: 404 }));
    await generos();
    await page.goto('/');
    await page.waitForSelector('.album-item');
    // a tag de gênero do acordeão do álbum (que vem das features) pode ser clicada antes
    await page.evaluate(() => abrirGeneroNoBrowse('Latin---Samba'));
    await expect(page.locator('#search-count')).toHaveText(`${paths.length} álbuns`, { timeout: 5000 });
    await expect(page.locator('#browse-list a.browse-item[data-value="Latin---Samba"]')).toHaveClass(/active|selected/);
  });

  test('num link de gênero, é pedido junto com o catálogo e a grade já abre filtrada', async ({ page }) => {
    const { t, generos } = await rotas(page, { atrasoCatalogo: 800 });
    await page.route('**/report-error', r => r.fulfill({ status: 204 }));
    await page.route('**/capa-m*.jpg', r => r.fulfill({ status: 404 }));
    await generos();
    await page.goto('/?genero=' + encodeURIComponent('Jazz---Jazz-Funk'));
    await page.waitForSelector('.album-item');
    expect(t.generos).toBeLessThan(t.catalogo);
    await expect(page.locator('#search-count')).toHaveText('1 álbum');
  });
});
