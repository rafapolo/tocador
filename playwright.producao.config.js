// Toca música de verdade no site publicado (job "toca em produção" do deploy.yml). À mão:
//   npx playwright test --config=playwright.producao.config.js
// Fora da suíte comum, que nunca encosta na produção.
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/producao',
  timeout: 60000,
  retries: 2,        // rede de verdade e S3 frio: uma leitura lenta não é regressão
  workers: 2,        // o limite por IP do proxy
  use: { baseURL: process.env.SITE || 'https://tocador.cc', actionTimeout: 10000, navigationTimeout: 30000 },
  projects: [
    { name: 'chromium', use: { ...devices['Pixel 7'] } },
    { name: 'webkit', use: { ...devices['iPhone 14'] } },
  ],
  reporter: [['list']],
});
