// O site publicado toca? Ver playwright.producao.config.js. Só o som andando conta.
const { test, expect } = require('@playwright/test');

// O Pages leva um instante para servir o deploy novo em todas as bordas.
test.beforeAll(async ({ request }) => {
  const versao = (process.env.VERSAO || '').slice(0, 8);
  if (!versao) return;
  await expect.poll(async () => (await request.get(`/?v=${Date.now()}`)).text(), { timeout: 50000, intervals: [2000] }).toContain(`js/ui.js?v=${versao}`);
});

test.beforeEach(({ page }) => {
  page.erros = [];
  page.on('pageerror', e => page.erros.push(e.message));
});

const tempo = page => page.evaluate(() => document.getElementById('audio')?.currentTime || document.querySelector('audio')?.currentTime || 0);
async function toca(page) {
  await expect.poll(() => tempo(page), { message: 'o som não andou', timeout: 35000 }).toBeGreaterThan(1);   // S3 frio: até 27 s
  expect(page.erros).toEqual([]);
}
const pronta = page => page.waitForSelector('.album-item .card-play', { timeout: 30000, state: 'attached' });

for (const acervo of ['homi', 'uqt']) {
  test(`${acervo}: ▶ da barra`, async ({ page }) => {
    await page.goto(`/?acervo=${acervo}`);
    await pronta(page);
    await page.locator('#btn-play').tap();
    await toca(page);
  });

  test(`${acervo}: página de álbum com ?play=1`, async ({ page, request }) => {
    const [, slug] = (await (await request.get(`/${acervo}/`)).text()).match(new RegExp(`/${acervo}/((?!genero|artista)[a-z0-9-]+)/"`));
    await page.goto(`/${acervo}/${slug}/?play=1`);
    await pronta(page);
    await page.waitForTimeout(1500);
    if (await page.evaluate(() => document.getElementById('audio').paused)) await page.locator('#drawer-track-list .track-item').first().tap();
    await toca(page);
  });
}

test('▶ sobre a capa', async ({ page }) => {
  await page.goto('/');
  await pronta(page);
  await page.locator('.album-item .card-play').nth(1).tap();
  await toca(page);
});

test('rádio', async ({ page }) => {
  await page.goto('/radio');
  await page.waitForTimeout(3000);
  if (await page.locator('#tap-overlay.visible').count()) await page.locator('#tap-overlay').tap();
  await toca(page);
});
