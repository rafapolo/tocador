// Album slugs that existed in a published catalog since the album pages began (2026-09-17) and exist no more, each
// mapped to the album that replaced it: the one with the same tracklist in today's catalog (ties broken by artist).
// A rename (an ETL giving a slug folder its real name, a fixed title, a "-2" collision suffix going away) used to turn
// an indexed album page into a 404 (Search Console, 2026-12-07: 65 not found). script/build-album-pages.js writes a
// redirect page for each one. Albums removed on purpose have no successor and stay 404.
//
//   node script/build-slugs-antigos.js            # reads ../uqt and ../hominiscanidae git history, merges into the map
//   node script/build-slugs-antigos.js --dry-run  # prints what it would add
//
// Entries are only ever added (an old link stays old); build-album-pages.js follows chains and skips any slug that
// is in use again.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), vm = require('vm');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const MAPA = path.join(RAIZ, 'data', 'album-slugs-antigos.json');
const ACERVOS = [['uqt', '../uqt', 'data/uqt-albums.json.gz'], ['homi', '../hominiscanidae', 'data/homi-albums.json.gz']];
const DESDE = '2026-09-15';

const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', 'acervo-format.js'), 'utf8'), ctx);
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const assinatura = a => (a.tracks || []).map(t => norm(t.title)).sort().join('|');
const decodificar = buf => ctx.decodeAcervo(JSON.parse(zlib.gunzipSync(buf)));

function sucessores(repo, arquivo) {
  const atual = decodificar(fs.readFileSync(path.join(RAIZ, repo, arquivo)));
  const slugsAtuais = ctx.albumSlugs(atual.albums), atuais = new Set(slugsAtuais);
  const porAssinatura = new Map();
  atual.albums.forEach((a, i) => { const k = assinatura(a); if (!porAssinatura.has(k)) porAssinatura.set(k, []); porAssinatura.get(k).push(i); });
  const versoes = execFileSync('git', ['-C', path.join(RAIZ, repo), 'log', '--format=%H', `--since=${DESDE}`, '--', arquivo]).toString().split('\n').filter(Boolean);
  const sumidos = new Map();
  for (const sha of versoes) {
    let d;
    try { d = decodificar(execFileSync('git', ['-C', path.join(RAIZ, repo), 'show', `${sha}:${arquivo}`], { maxBuffer: 1 << 28 })); } catch { continue; }
    const sl = ctx.albumSlugs(d.albums);
    d.albums.forEach((a, i) => { if (!atuais.has(sl[i]) && !sumidos.has(sl[i])) sumidos.set(sl[i], a); });
  }
  const mapa = {}, sem = [];
  for (const [slug, a] of sumidos) {
    let cand = porAssinatura.get(assinatura(a)) || [];
    if (cand.length > 1) { const mesmo = cand.filter(i => norm(atual.albums[i].artist) === norm(a.artist)); if (mesmo.length) cand = mesmo; }
    if (cand.length === 1) mapa[slug] = slugsAtuais[cand[0]];
    else sem.push(`${slug}  (${a.path})${cand.length ? ' ambíguo' : ''}`);
  }
  return { mapa, sem, versoes: versoes.length };
}

if (require.main === module) {
  const seco = process.argv.includes('--dry-run');
  const salvo = fs.existsSync(MAPA) ? JSON.parse(fs.readFileSync(MAPA, 'utf8')) : {};
  for (const [alias, repo, arquivo] of ACERVOS) {
    const { mapa, sem, versoes } = sucessores(repo, arquivo);
    const antes = salvo[alias] || {};
    const novos = Object.keys(mapa).filter(k => !(k in antes));
    salvo[alias] = Object.fromEntries(Object.entries({ ...mapa, ...antes }).sort(([a], [b]) => a.localeCompare(b)));
    console.log(`${alias}: ${versoes} versões; ${Object.keys(mapa).length} slugs antigos com sucessor (${novos.length} novos no mapa), ${sem.length} sem sucessor (ficam 404)`);
    for (const k of novos) console.log(`  + ${k} -> ${mapa[k]}`);
  }
  if (!seco) fs.writeFileSync(MAPA, JSON.stringify(salvo, null, 1) + '\n');
}
