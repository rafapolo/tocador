// Os espelhos no GitHub Pages (rafapolo.github.io/uqt e /hominiscanidae) tocam? Cada um publica a versão do player que
// o submódulo dele aponta, então um deploy do tocador.cc não os conserta nem os quebra: roda junto para alguém olhar.
const { test, expect } = require('@playwright/test');

const tempo = page => page.evaluate(() => document.getElementById('audio').currentTime);
const parado = page => page.evaluate(() => document.getElementById('audio').paused);

for (const [espelho, pasta] of [['uqt', 'uqt'], ['hominiscanidae', 'indie']]) {
  const url = `https://rafapolo.github.io/${espelho}/`;
  const abrir = async (page, resto = '') => {
    page.erros = [];
    page.on('pageerror', e => page.erros.push(e.message));
    await page.goto(url + resto);
    await page.waitForSelector('.album-item', { timeout: 30000 });
    await page.waitForTimeout(1000);
  };
  const toca = async page => {
    await expect.poll(() => tempo(page), { message: 'o som não andou', timeout: 35000 }).toBeGreaterThan(1);
    expect(await page.evaluate(() => document.getElementById('audio').src)).toContain(`https://cdn.tocador.cc/${pasta}/`);
    expect(page.erros).toEqual([]);
  };

  test(`espelho ${espelho}: ▶ da barra`, async ({ page }) => {
    await abrir(page);
    await page.locator('#btn-play').tap();
    await toca(page);
  });

  test(`espelho ${espelho}: faixa da gaveta`, async ({ page }) => {
    await abrir(page);
    await page.locator('.album-item').nth(1).tap({ position: { x: 12, y: 12 } });
    await page.locator('#drawer-track-list .track-item').first().tap();
    await toca(page);
  });

  test(`espelho ${espelho}: link com ?album=&play=1`, async ({ page }) => {
    await abrir(page);
    const album = await page.evaluate(() => albums[1].path);
    await page.goto('about:blank');
    await abrir(page, `?album=${encodeURIComponent(album)}&play=1`);
    if (await parado(page)) await page.locator('#drawer-track-list .track-item').first().tap();
    await toca(page);
  });
}
