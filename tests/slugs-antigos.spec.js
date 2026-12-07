// Endereços antigos de álbum (Search Console, 2026-12-07: 65 "não encontrado"). Um ETL que renomeia um álbum muda o
// slug, e a página que o Google tinha indexado virava 404. data/album-slugs-antigos.json guarda slug antigo -> novo
// (script/build-slugs-antigos.js) e o build escreve no lugar antigo uma página que redireciona.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { build, resolverSlugAntigo } = require('../script/build-album-pages.js');
require('../js/acervo-format.js');

const fixture = path.join(__dirname, 'fixtures', 'albums.json.gz');
const slugs = globalThis.albumSlugs(globalThis.decodeAcervo(JSON.parse(zlib.gunzipSync(fs.readFileSync(fixture)))).albums);

function construir(mapa) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'slugs-antigos-'));
  const arq = path.join(out, 'mapa.json');
  fs.writeFileSync(arq, JSON.stringify({ uqt: mapa }));
  build({ out, catalogs: [['uqt', fixture]], slugsAntigosFile: arq, genresDir: path.join(out, 'sem-generos') });
  return out;
}
const ler = (out, slug) => { const f = path.join(out, 'uqt', slug, 'index.html'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };

test('um slug antigo vira uma página que redireciona para o álbum de hoje, com canônica', () => {
  const out = construir({ 'nome-velho-do-album': slugs[0] });
  const html = ler(out, 'nome-velho-do-album');
  const destino = `https://tocador.cc/uqt/${slugs[0]}/`;
  expect(html).toContain(`<link rel="canonical" href="${destino}">`);
  expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${destino}">`);
  expect(html).toContain(`location.replace(${JSON.stringify(destino)} + location.search + location.hash)`);
  expect(html).not.toContain('noindex');
});

test('renomeado duas vezes: o mais antigo vai direto para o atual', () => {
  const out = construir({ 'primeiro-nome': 'segundo-nome', 'segundo-nome': slugs[1] });
  expect(ler(out, 'primeiro-nome')).toContain(`https://tocador.cc/uqt/${slugs[1]}/`);
  expect(ler(out, 'segundo-nome')).toContain(`https://tocador.cc/uqt/${slugs[1]}/`);
});

test('um slug antigo que voltou a ser de um álbum não é sobrescrito, e um destino que sumiu não gera nada', () => {
  const out = construir({ [slugs[2]]: slugs[3], 'sumiu-de-vez': 'tambem-nao-existe', 'ciclo-a': 'ciclo-b', 'ciclo-b': 'ciclo-a' });
  expect(ler(out, slugs[2])).not.toContain('http-equiv="refresh"');
  expect(ler(out, 'sumiu-de-vez')).toBeNull();
  expect(ler(out, 'ciclo-a')).toBeNull();
  expect(resolverSlugAntigo({ genero: slugs[0] }, 'genero', new Set(slugs))).toBeNull();
});

test('o mapa publicado não aponta um slug para ele mesmo', () => {
  const mapa = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'album-slugs-antigos.json'), 'utf8'));
  for (const [alias, m] of Object.entries(mapa)) {
    expect(['uqt', 'homi']).toContain(alias);
    for (const [de, para] of Object.entries(m)) expect(de).not.toBe(para);
  }
});
