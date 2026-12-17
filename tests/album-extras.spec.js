// Os três acordeões sob as faixas ("Gêneros detectados", "Instrumentos detectados", "Soa parecido com") vêm
// preenchidos no HTML de cada página de álbum (script/build-album-pages.js). Search Console, 2026-12-17: as páginas de
// álbum do homi saíram de ~900 impressões/semana (fim de set.) para quase nada a partir de 26/10; o HTML estático era o
// player com ~30 palavras do álbum, e esses acordeões, que dizem algo próprio de cada álbum, estavam vazios.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { build, playerTemplate, albumPage, albumParecidos } = require('../script/build-album-pages.js');

const fixture = path.join(__dirname, 'fixtures', 'albums.json');
const catalogo = JSON.parse(fs.readFileSync(fixture, 'utf8'));
const shell = playerTemplate(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
const album = catalogo.albums[0];
const acordeao = (html, classe) => html.match(new RegExp(`<details class="${classe}" name="album-extra"[^>]*>[\\s\\S]*?</details>`))[0];

test('com dados, os acordeões do painel principal vêm abertos ao rastreador, com links para gênero e álbum', () => {
  const html = albumPage({
    template: shell, alias: 'uqt', meta: {}, album, slug: 'x',
    genres: [{ slug: 'latin-samba', name: 'Samba' }],
    instrumentos: ['violão', 'cuíca'],
    parecidos: ['Cartola', 'Ninguém Aqui'],
    paginaDoArtista: n => (n === 'Cartola' ? 'https://tocador.cc/uqt/1974-cartola-cartola/' : null),
  });
  const g = acordeao(html, 'album-generos');
  expect(g).not.toContain('hidden');
  expect(g).toContain('<a class="album-genero" href="https://tocador.cc/uqt/genero/latin-samba/">Samba</a>');
  expect(acordeao(html, 'album-instrumentos')).toContain('<span class="album-genero">cuíca</span>');
  const p = acordeao(html, 'album-parecidos');
  expect(p).toContain('<a class="album-genero" href="https://tocador.cc/uqt/1974-cartola-cartola/">Cartola</a>');
  expect(p).toContain('<span class="album-genero">Ninguém Aqui</span>');   // sem página: nome sem link
  // A gaveta do celular continua vazia: o mesmo texto duas vezes não ajuda ninguém, e o player a preenche ao abrir.
  expect(html).toContain('<details class="album-generos" name="album-extra-gaveta" hidden><summary>Gêneros detectados</summary><div class="album-generos-tags"></div>');
});

test('sem dados, cada acordeão fica como no index.html: escondido e vazio', () => {
  const html = albumPage({ template: shell, alias: 'uqt', meta: {}, album, slug: 'x', genres: [{ slug: 's', name: 'Samba' }] });
  expect(acordeao(html, 'album-generos')).not.toContain('hidden');
  for (const c of ['album-instrumentos', 'album-parecidos']) {
    expect(acordeao(html, c)).toBe(`<details class="${c}" name="album-extra" hidden><summary>${c === 'album-instrumentos' ? 'Instrumentos detectados' : 'Soa parecido com'}</summary><div class="album-generos-tags"></div></details>`);
  }
});

test('nomes vindos do grafo e do catálogo são escapados', () => {
  const html = albumPage({
    template: shell, alias: 'uqt', meta: {}, album, slug: 'x',
    genres: [{ slug: 'a', name: '<img src=x onerror=alert(1)>' }],
    instrumentos: ['<b>'],
    parecidos: ['"><script>alert(1)</script>'],
    paginaDoArtista: () => 'https://tocador.cc/uqt/a/"onmouseover="x',
  });
  for (const c of ['album-generos', 'album-instrumentos', 'album-parecidos']) {
    const a = acordeao(html, c);
    expect(a).not.toMatch(/<(img|b|script)\b/);
    expect(a).not.toContain('"onmouseover');
  }
});

// Um grafo mínimo no formato de decodeArtistas(): k vizinhos por artista em viz.som.
function grafo(nomes, vizinhos, albuns = {}) {
  const k = vizinhos[0].length, som = new Uint16Array(nomes.length * k);
  vizinhos.forEach((v, i) => som.set(v, i * k));
  const indice = new Map(nomes.map((n, i) => [globalThis.chaveArtista(n), i]));
  return { n: nomes.length, k, nomes, indice, viz: { som }, vizAlbum: (a, id) => albuns[`${a}/${id}`] || null };
}

test('os parecidos seguem a ordem do player: vizinhos de cada artista intercalados, sem repetir nem citar o próprio', () => {
  const A = grafo(['Ana', 'Bia', 'Caio', 'Duda', 'Edu'], [[2, 3], [3, 4], [0, 1], [0, 1], [0, 1]]);
  const disco = { path: 'p', artist: 'Ana', tracks: [{ title: 't', artists: 'Bia' }] };
  expect(albumParecidos(A, 'uqt', disco)).toEqual(['Caio', 'Duda', 'Edu']);
  // "ANA (part: Bia)" é a mesma Ana para o grafo.
  expect(albumParecidos(A, 'uqt', { path: 'p', artist: 'ANA (part: Bia)', tracks: [] })).toEqual(['Caio', 'Duda']);
});

test('sem artista no grafo, vale a linha do próprio álbum; sem nenhuma das duas, nada', () => {
  const id = globalThis.albumShareId('Coletânea X');
  const A = grafo(['Ana', 'Bia'], [[1, 0], [0, 1]], { [`homi/${id}`]: [1, 0] });
  expect(albumParecidos(A, 'homi', { path: 'Coletânea X', artist: '', tracks: [] })).toEqual(['Bia', 'Ana']);
  expect(albumParecidos(A, 'homi', { path: 'Outra', artist: 'Ninguém', tracks: [] })).toEqual([]);
  expect(albumParecidos(null, 'homi', { path: 'Outra', artist: 'Ana', tracks: [] })).toEqual([]);
});

test('o build liga os artistas parecidos ao álbum mais novo deles, preferindo o mesmo acervo', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'album-extras-'));
  const dados = path.join(out, 'dados');
  fs.mkdirSync(dados);
  const gz = f => { const p = path.join(out, f); fs.writeFileSync(p, zlib.gzipSync(fs.readFileSync(fixture))); return p; };
  // Grafo com dois créditos do fixture, vizinhos um do outro; o segundo é um crédito duplo ("Milton Nascimento & Lô
  // Borges"), que no grafo é um nó só.
  const artistas = [...new Set(catalogo.albums.map(a => a.artist).filter(Boolean))];
  const [x, y] = artistas;
  const b64 = u => Buffer.from(new Uint8Array(u.buffer)).toString('base64');
  fs.writeFileSync(path.join(dados, 'atlas-artistas.json.gz'), zlib.gzipSync(JSON.stringify({
    v: 1, k: 1, nomes: [x, y], viz: { som: b64(new Uint16Array([1, 0])) },
  })));
  build({ out, catalogs: [['uqt', gz('uqt.json.gz')], ['homi', gz('homi.json.gz')]], genresDir: dados, slugsAntigosFile: path.join(out, 'nada.json') });
  const slugs = globalThis.albumSlugs(catalogo.albums);
  const i = catalogo.albums.findIndex(a => a.artist === x);
  const deY = catalogo.albums.map((a, j) => [a, slugs[j]]).filter(([a]) => a.artist === y)
    .sort(([a], [b]) => (b.year || 0) - (a.year || 0))[0][1];
  for (const alias of ['uqt', 'homi']) {
    const html = fs.readFileSync(path.join(out, alias, slugs[i], 'index.html'), 'utf8');
    expect(acordeao(html, 'album-parecidos')).toContain(`href="https://tocador.cc/${alias}/${deY}/">${y.replace(/&/g, '&amp;')}</a>`);
  }
});
