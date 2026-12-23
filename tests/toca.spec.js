// O tocador toca? Em cada caminho que leva ao ▶, num iPhone e num Android, e a medida é o som andando: currentTime
// avança, na faixa que a barra diz. Até 2026-12-23 os testes olhavam o src, a classe do botão ou _playRequested, e o
// player foi para produção mudo com tudo verde: ?play=1 numa página de álbum matava a inicialização (#683), e o HTML
// guardado de antes de um deploy não trazia o script novo que o ui.js passou a chamar.
// Um caminho novo que faça som (botão, link, atalho) entra aqui.
const { test, expect, devices } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { gotoWithFixture } = require('./helpers');
const { playerTemplate, albumPage } = require('../script/build-album-pages.js');

const RAIZ = path.join(__dirname, '..');
const catalogo = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'albums.json'), 'utf8'));
const indexHtml = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const scriptsDaPagina = [...indexHtml.matchAll(/<script src="js\/([\w.-]+)"/g)].map(m => m[1]);

// defaultBrowserType não pode mudar num test.use(): quem escolhe o motor é o projeto (chromium, webkit).
const { defaultBrowserType: _, ...celular } = devices['iPhone 14'];
const { defaultBrowserType: __, ...android } = devices['Pixel 7'];
// Sem segunda chance, nem no CI: um ▶ que só toca às vezes é defeito.
test.describe.configure({ retries: 0 });
test.use({ ...celular, userAgent: undefined, serviceWorkers: 'block' });
test.beforeEach(async ({ page, browserName }) => {
  if (browserName === 'chromium') await page.setViewportSize(android.viewport);
  page.erros = [];
  page.on('pageerror', e => page.erros.push(e.message));
});

const estado = page => page.evaluate(() => {
  const a = document.getElementById('audio');
  return { t: a.currentTime, paused: a.paused, src: a.src, pedida: currentTrack ? `${BASE_URL}/${currentTrack.file}` : null };
});
// O som anda, e é o da faixa que o player mostra.
async function esperaTocar(page) {
  await expect.poll(async () => (await estado(page)).t, { message: 'o som não andou', timeout: 8000 }).toBeGreaterThan(0.2);
  const antes = await estado(page);
  expect(antes.paused).toBe(false);
  expect(antes.src).toBe(antes.pedida);
  await expect.poll(async () => (await estado(page)).t).toBeGreaterThan(antes.t);
  await expect(page.locator('#btn-play')).toHaveClass(/playing/);
  expect(page.erros).toEqual([]);
}
const abrir = (page, url = '/?acervo=uqt') => gotoWithFixture(page, url, { ranges: true });
const tocarAlbum = (page, i) => page.locator('.album-item').nth(i).tap({ position: { x: 12, y: 12 } });
async function fecharGaveta(page) {
  await page.locator('#drawer-close').tap();
  await expect(page.locator('#mobile-track-drawer')).not.toHaveClass(/open/);
}
async function abrirPaginaDeAlbum(page, resto = '') {
  const slugs = globalThis.albumSlugs(catalogo.albums);
  const template = playerTemplate(indexHtml);
  await page.route(/\/uqt\/[a-z0-9-]+\/(\?.*)?$/, r => {
    const i = slugs.indexOf(new URL(r.request().url()).pathname.split('/')[2]);
    return r.fulfill({ status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
      body: albumPage({ template, alias: 'uqt', meta: catalogo.meta || {}, album: catalogo.albums[i], slug: slugs[i] }) });
  });
  await abrir(page, `/uqt/1971-chico-buarque-construcao/${resto}`);
}

test.describe('a visita comum', () => {
  test('▶ da barra, sem escolher nada antes', async ({ page }) => {
    await abrir(page);
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
  });

  test('▶ da barra pausa e volta a tocar de onde parou', async ({ page }) => {
    await abrir(page);
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
    await page.locator('#btn-play').tap();
    await expect.poll(async () => (await estado(page)).paused).toBe(true);
    const { t } = await estado(page);
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
    expect((await estado(page)).t).toBeGreaterThanOrEqual(t);
  });

  test('▶ sobre a capa', async ({ page }) => {
    await abrir(page);
    await page.locator('.album-item .card-play').nth(1).tap();
    await esperaTocar(page);
  });

  test('toque numa faixa da gaveta', async ({ page }) => {
    await abrir(page);
    await tocarAlbum(page, 1);
    await page.locator('#drawer-track-list .track-item').first().tap();
    await esperaTocar(page);
  });

  test('aleatório, com nada tocando', async ({ page }) => {
    await abrir(page);
    await page.locator('#btn-shuffle-mobile').tap();
    await esperaTocar(page);
  });

  test('próxima e anterior', async ({ page }) => {
    await abrir(page);
    await page.locator('.album-item', { hasText: 'Construção' }).locator('.card-play').tap();
    await esperaTocar(page);
    const primeira = (await estado(page)).src;
    await page.evaluate(() => playNext());
    await expect.poll(async () => (await estado(page)).src).not.toBe(primeira);
    await esperaTocar(page);
    await page.evaluate(() => { audio.currentTime = 0; playPrevious(); });
    await expect.poll(async () => (await estado(page)).src).toBe(primeira);
    await esperaTocar(page);
  });
});

test.describe('link de álbum', () => {
  // #683. Sem gesto o navegador pode recusar o play(); aí o ▶ tem de funcionar, que é o que o ouvinte faz.
  for (const resto of ['?play=1', '?play=1#t2', '#t2&play=1', '#t2', '']) {
    test(`/uqt/<álbum>/${resto} e o ▶`, async ({ page }) => {
      await abrirPaginaDeAlbum(page, resto);
      await page.waitForTimeout(400);
      if ((await estado(page)).paused) {
        await fecharGaveta(page);
        await page.locator('#btn-play').tap();
      }
      await esperaTocar(page);
      if (resto.includes('t2')) expect((await page.evaluate(() => currentTrack.num))).toBe(2);
    });
  }

  test('?album=&play=1, a forma dos espelhos', async ({ page }) => {
    await abrir(page, `/?acervo=uqt&album=${encodeURIComponent(catalogo.albums[0].path)}&play=1`);
    await page.waitForTimeout(400);
    if ((await estado(page)).paused) {
      await fecharGaveta(page);
      await page.locator('#btn-play').tap();
    }
    await esperaTocar(page);
  });
});

test.describe('o que dá errado no meio do caminho', () => {
  test('a faixa preparada não carregou (sem sinal) e o ▶ vem depois, com rede', async ({ page }) => {
    await abrir(page);
    let semSinal = true;
    await page.route('**/*.mp3', r => (semSinal ? r.abort() : r.fallback()));
    await tocarAlbum(page, 1);
    await expect.poll(() => page.evaluate(() => !!audio.error)).toBe(true);
    semSinal = false;
    await fecharGaveta(page);
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
  });

  test('a rede cai com a faixa pedida: ela volta sozinha quando o servidor responde', async ({ page }) => {
    await abrir(page);
    let falhas = 1;
    await page.route('**/*.mp3', r => (falhas-- > 0 ? r.abort() : r.fallback()));
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
  });

  test('a faixa pedida falhou e a rede voltou: um toque no ▶ basta', async ({ page }) => {
    await abrir(page);
    let semSinal = true;
    await page.route('**/*.mp3', r => (semSinal ? r.abort() : r.fallback()));
    await page.evaluate(() => { RETENTATIVAS_MS.fill(60000); });   // sem a nova tentativa automática no meio
    await page.locator('#btn-play').tap();
    await expect.poll(() => page.evaluate(() => !!audio.error)).toBe(true);
    await page.waitForTimeout(300);
    semSinal = false;
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
  });

  test('voltar no histórico, parado: o ▶ toca o álbum da tela, não o que ficou carregado', async ({ page }) => {
    await abrir(page);
    await tocarAlbum(page, 1);
    const pedida = (await estado(page)).pedida;
    await fecharGaveta(page);
    await tocarAlbum(page, 2);
    await fecharGaveta(page);
    expect((await estado(page)).pedida).not.toBe(pedida);
    await page.goBack();
    await expect.poll(async () => (await estado(page)).pedida).toBe(pedida);
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
  });

  test('voltar no histórico, tocando: a música segue e a barra diz o nome dela', async ({ page }) => {
    await abrir(page);
    await tocarAlbum(page, 1);
    await fecharGaveta(page);
    await page.locator('.album-item .card-play').nth(2).tap();
    await esperaTocar(page);
    const tocando = await estado(page);
    await page.goBack();
    await page.waitForTimeout(300);
    expect((await estado(page)).src).toBe(tocando.src);
    await esperaTocar(page);
  });

  test('a primeira faixa do álbum é um arquivo sabidamente quebrado: ▶ toca a seguinte', async ({ page }) => {
    await abrir(page);
    await page.evaluate(() => {
      const a = albums.find(x => x.tracks.length > 1);
      a.tracks[0].indisponivel = true;
      selectedAlbum = a;
    });
    await page.locator('#btn-play').tap();
    await esperaTocar(page);
    expect(await page.evaluate(() => currentTrack === selectedAlbum.tracks[1])).toBe(true);
  });

  test('?play=1 num álbum em que nenhum arquivo presta não derruba o player: os outros tocam', async ({ page }) => {
    await page.route('**/js/faixas-indisponiveis.js', async r => {
      const js = fs.readFileSync(path.join(RAIZ, 'js', 'faixas-indisponiveis.js'), 'utf8');
      await r.fulfill({ contentType: 'text/javascript', body: `${js}
        { const antes = faixaIndisponivel; faixaIndisponivel = (b, p, f) => /Construção/.test(p.normalize('NFC')) || antes(b, p, f); }` });
    });
    await abrirPaginaDeAlbum(page, '?play=1');
    expect(await page.evaluate(() => selectedAlbum.tracks.every(t => t.indisponivel))).toBe(true);
    await fecharGaveta(page);
    await page.locator('.album-item .card-play').nth(2).tap();
    await esperaTocar(page);
  });

  for (const modo of ['setItem recusa', 'o próprio acesso recusa']) {
    test(`armazenamento bloqueado (navegação privada, ${modo}) não impede de tocar`, async ({ page }) => {
      await page.route(u => u.pathname === '/', async r => {
        const recusa = modo === 'setItem recusa'
          ? `Storage.prototype.setItem = () => { throw new DOMException('negado', 'QuotaExceededError'); };`
          : `for (const n of ['localStorage', 'sessionStorage']) Object.defineProperty(window, n, { configurable: true, get() { throw new DOMException('negado', 'SecurityError'); } });`;
        await r.fulfill({ status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: indexHtml.replace('<head>', `<head><script>${recusa}</script>`) });
      });
      await abrir(page);
      await page.locator('#btn-play').tap();
      await esperaTocar(page);
    });
  }
});

test.describe('rádio', () => {
  const abrirRadio = async page => {
    const { fixtureGz, rangedMp3 } = require('./helpers');
    await page.route('**/*-albums.json.gz', r => r.fulfill({ status: 200, headers: { 'Content-Type': 'application/gzip' }, body: fixtureGz }));
    await page.route('**/capa-m*.jpg', r => r.fulfill({ status: 404 }));
    await page.route('**/{report-error,radio-heartbeat}', r => r.fulfill({ status: 204 }));
    await page.route('**/*.mp3', rangedMp3);
  };
  const andou = page => expect.poll(() => page.evaluate(() => audio.currentTime), { timeout: 12000 }).toBeGreaterThan(0.2);

  test('abre e toca, sozinha ou com um toque', async ({ page }) => {
    await abrirRadio(page);
    await page.goto('/radio.html');
    await expect.poll(() => page.evaluate(() => !!curTrack)).toBe(true);
    await page.waitForTimeout(500);
    if (await page.evaluate(() => audio.paused)) await page.evaluate(() => startPlay());
    await andou(page);
    expect(page.erros).toEqual([]);
  });

  test('▶ depois de uma faixa que falhou carrega de novo, em vez de ficar mudo', async ({ page }) => {
    await abrirRadio(page);
    let semSinal = true;
    await page.route('**/*.mp3', r => (semSinal ? r.abort() : r.fallback()));
    await page.goto('/radio.html');
    // As novas tentativas automáticas saem do caminho: uma delas tocando no instante do toque faria o toque pausar.
    await page.evaluate(() => { RETENTATIVAS_MS.fill(60000); });
    await page.waitForTimeout(2000);
    await expect.poll(() => page.evaluate(() => !!curTrack && !curSrc)).toBe(true);
    semSinal = false;
    // onde o autoplay é recusado (o WebKit do CI, um iPhone de verdade), a página inteira é o "Clique para ouvir"
    await page.locator(await page.locator('#tap-overlay.visible').count() ? '#tap-overlay' : '#btn-play').tap();
    await andou(page);
  });
});

// O HTML de antes de um deploy (cache de 10 min do Pages, aba que o celular restaura) com os scripts de depois dele.
// Tirar uma tag por vez cobre qualquer script que venha a ser criado, sem lembrar de escrever um teste.
test.describe('HTML guardado, scripts novos', () => {
  const OBRIGATORIOS_NO_HTML = ['reporter.js', 'ui.js'];   // o primeiro não toca nada; o segundo é quem pede os outros
  for (const nome of scriptsDaPagina.filter(s => !OBRIGATORIOS_NO_HTML.includes(s))) {
    test(`sem a tag de ${nome} o player ainda toca`, async ({ page }) => {
      await page.route(u => u.pathname === '/', r => r.fulfill({
        status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: indexHtml.replace(new RegExp(`.*js/${nome.replace('.', '\\.')}".*\\n`), ''),
      }));
      await abrir(page);
      expect(await page.locator(`script[src$="js/${nome}"]`).count()).toBe(1);   // pedido pelo ui.js, uma vez
      await page.locator('#btn-play').tap();
      await expect.poll(async () => (await estado(page)).t, { timeout: 8000 }).toBeGreaterThan(0.2);
    });
  }

  test('todo script do index.html está em SCRIPTS_DO_PLAYER, no sw.js e no minify do deploy', () => {
    const ui = fs.readFileSync(path.join(RAIZ, 'js', 'ui.js'), 'utf8');
    const lista = ui.slice(ui.indexOf('const SCRIPTS_DO_PLAYER'), ui.indexOf('async function garantirScripts'));
    const sw = fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8').match(/const SHELL = \[.*\]/)[0];
    const deploy = fs.readFileSync(path.join(RAIZ, '.github', 'workflows', 'deploy.yml'), 'utf8');
    for (const s of scriptsDaPagina) {
      if (!OBRIGATORIOS_NO_HTML.includes(s)) expect(lista, `${s} em SCRIPTS_DO_PLAYER`).toContain(`'${s}'`);
      expect(sw, `${s} no SHELL do sw.js`).toContain(`./js/${s}`);
      expect(deploy, `${s} no minify do deploy.yml`).toContain(`js/${s}`);
    }
  });
});
