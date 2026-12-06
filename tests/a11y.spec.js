const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const path = require('path');
const fs = require('fs');

const fixtureGz = fs.readFileSync(path.join(__dirname, 'fixtures', 'albums.json.gz'));

async function open(page, url) {
  await page.addInitScript(() => localStorage.setItem('tocador-browse-collapsed', 'true'));
  await page.route('**/uqt-albums.json.gz', route => route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/gzip', 'Content-Encoding': 'identity' },
    body: fixtureGz,
  }));
  // Nothing reaches the live CDN: an unrouted <audio> here was the source of the WebKit
  // "Version/27.2 ref=http://localhost" hotlink refusals in production's /metrics.
  await page.route('**/*-genres.json.gz', route => route.fulfill({ status: 404 }));
  await page.route('https://cdn.tocador.cc/**', route => route.fulfill({ status: 404 }));
  await page.goto(url);
  await page.waitForSelector('.album-item');
}

// meta-viewport is off on purpose: the owner chose to block pinch zoom on phones (2026-12-06), see A11Y3.
const scan = page => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).disableRules(['meta-viewport']).analyze();

test('A11Y1: album grid has no axe violations', async ({ page }) => {
  await open(page, '/?acervo=uqt');
  const { violations } = await scan(page);
  expect(violations.map(v => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});

test('A11Y2: an open album (header + tracklist) has no axe violations', async ({ page }) => {
  await open(page, '/?acervo=uqt');
  // the grid's entrance animation (.appearing) can outlast the click's stability wait on a slow CI runner
  await expect(page.locator('.album-item.appearing')).toHaveCount(0, { timeout: 10000 });
  await page.locator('.album-item').first().click();
  await page.waitForSelector('#track-list [data-track-idx]');
  const { violations } = await scan(page);
  expect(violations.map(v => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});

test('A11Y5: the browse panel (artist list) has no axe violations', async ({ page }) => {
  // open() collapses the panel; this test wants it expanded.
  await page.addInitScript(() => localStorage.setItem('tocador-browse-collapsed', 'false'));
  await open(page, '/?acervo=uqt');
  await page.waitForSelector('#browse-list .browse-item');
  const { violations } = await scan(page);
  expect(violations.map(v => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});

test('A11Y6: the keyboard-shortcuts modal has no axe violations', async ({ page }) => {
  await open(page, '/?acervo=uqt');
  await page.locator('#btn-shortcuts').click();
  await page.waitForSelector('[role=dialog]:visible, .shortcuts-modal:visible');
  const { violations } = await scan(page);
  expect(violations.map(v => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});

test('A11Y7: the mobile layout (drawer + browse toggle) has no axe violations', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/?acervo=uqt');
  await page.locator('.album-item').first().click();
  await page.waitForSelector('#drawer-track-list [data-track-idx]', { state: 'attached' });
  const { violations } = await scan(page);
  expect(violations.map(v => `${v.id}: ${v.nodes.length} nodes`)).toEqual([]);
});

// Was "pinch-zoom is not disabled" (WCAG 1.4.4) until the owner asked to block it on 2026-12-06: the player is an
// app screen. The rest of the blocking (touch-action, iOS gesture events) is in "no pinch zoom" in tests/ux.spec.js.
test('A11Y3: pinch-zoom is disabled by the viewport meta (owner\'s call)', async ({ page }) => {
  await open(page, '/?acervo=uqt');
  const content = await page.locator('meta[name=viewport]').getAttribute('content');
  expect(content).toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/);
});

test('A11Y4: grid DOM order matches visual order after scrolling down and back up', async ({ page }) => {
  await open(page, '/?acervo=uqt');
  const grid = page.locator('#albums-list');
  await grid.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(150);
  await grid.evaluate(el => { el.scrollTop = 0; });
  await page.waitForTimeout(150);
  const idx = await page.$$eval('.album-item', els => els.map(e => Number(e.dataset.albumIdx)));
  expect(idx.length).toBeGreaterThan(0);
  expect(idx).toEqual([...idx].sort((a, b) => a - b));
});
