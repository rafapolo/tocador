#!/usr/bin/env bun
// Fix an album's title, year or has_cover in a published acervo, without the music volume.
//
//   bun script/fix-album-meta.js ../hominiscanidae/data/homi-albums.json.gz edits.json --dry-run
//   bun script/fix-album-meta.js ../hominiscanidae/data/homi-albums.json.gz edits.json
//
// edits.json: [{ "path": "<album path>", "title"?: "...", "year"?: 2026, "has_cover"?: true, "fonte"?: "..." }]
// Only those fields of the listed albums change. The path (the S3 prefix and the album-page slug) is kept even when
// a v2 payload would otherwise derive it from "<year> - <artist> - <title>"; tracks, every other album, meta and the
// published format are checked to stay exactly as they were, or nothing is written. Set has_cover: true only after
// the cover is in the bucket (resize-cover-images.js skips albums the catalog says have none, so upload with a copy
// of the edited catalog, see CLAUDE.md).

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = join(import.meta.dir, '..');
const fmt = readFileSync(join(ROOT, 'js/acervo-format.js'), 'utf8');
const { decode, slugsOf } = new Function(fmt + '\nreturn { decode: decodeAcervo, slugsOf: albumSlugs };')();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [pubPath, editsPath, outPath = pubPath] = args.filter(a => a !== '--dry-run');
if (!pubPath || !editsPath) {
  console.error('uso: bun script/fix-album-meta.js <publicado.json.gz> <edits.json> [saida.json.gz] [--dry-run]');
  process.exit(1);
}

const CAMPOS = ['title', 'year', 'has_cover'];
const readRaw = p => JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(p))));
const pubRaw = readRaw(pubPath);
const pub = decode(pubRaw);
const edits = JSON.parse(readFileSync(editsPath, 'utf8'));

const canon = (a, semCampos = false) => JSON.stringify({
  title: semCampos ? '' : a.title, year: semCampos ? 0 : a.year || 0, has_cover: semCampos ? null : a.has_cover !== false,
  artist: a.artist, path: a.path,
  tracks: a.tracks.map(t => ({ title: t.title || '', num: t.num ?? null, file: t.file || '', artists: t.artists || a.artist, duration: t.duration || 0 })),
});

const porPath = new Map(pub.albums.map(a => [a.path.normalize('NFC'), a]));
const novos = structuredClone(pub.albums);
const novoPorPath = new Map(novos.map(a => [a.path.normalize('NFC'), a]));
let mudou = 0;
for (const e of edits) {
  const k = e.path.normalize('NFC');
  const a = porPath.get(k);
  if (!a) { console.error(`ERRO: álbum não está no catálogo: ${e.path}`); process.exit(1); }
  for (const c of Object.keys(e)) if (!['path', 'fonte', ...CAMPOS].includes(c)) { console.error(`ERRO: campo não suportado: ${c}`); process.exit(1); }
  const n = novoPorPath.get(k);
  console.log(`${a.path}${e.fonte ? `  (fonte: ${e.fonte})` : ''}`);
  for (const c of CAMPOS) {
    if (!(c in e) || e[c] === a[c]) continue;
    console.log(`  ${c}: ${JSON.stringify(a[c])}  →  ${JSON.stringify(e[c])}`);
    n[c] = e[c];
    mudou++;
  }
  n.path = a.path;   // explicit: the v2 encoder keeps it when it no longer matches the derived form
}
if (!mudou) { console.log('nada a mudar.'); process.exit(0); }

const antes = slugsOf(pub.albums), depois = slugsOf(novos);
if (depois.some((s, i) => s !== antes[i])) { console.error('ERRO: slugs mudariam — nada foi escrito.'); process.exit(1); }
if (dryRun) { console.log(`--dry-run: ${mudou} campos; paths e slugs preservados; nada foi escrito.`); process.exit(0); }

const tmp = mkdtempSync(join(tmpdir(), 'fix-album-meta-'));
const v1Path = join(tmp, 'v1.json.gz'), outTmp = join(tmp, 'out.json.gz');
writeFileSync(v1Path, Bun.gzipSync(Buffer.from(JSON.stringify({ meta: pub.meta, albums: novos })), { level: 9 }));
if (pubRaw.v === 2) {
  const r = Bun.spawnSync(['bun', join(ROOT, 'script/convert-acervo-v2.js'), v1Path, outTmp], { stdout: 'inherit', stderr: 'inherit' });
  if (r.exitCode !== 0) { console.error('ERRO: conversão v2 falhou — nada foi escrito.'); process.exit(1); }
} else writeFileSync(outTmp, readFileSync(v1Path));

const outRaw = readRaw(outTmp), out = decode(outRaw);
const fail = msg => { console.error(`ERRO: ${msg} — nada foi escrito.`); rmSync(tmp, { recursive: true }); process.exit(1); };
if ((outRaw.v || 1) !== (pubRaw.v || 1)) fail('formato mudou');
if (out.albums.length !== pub.albums.length) fail('contagem de álbuns mudou');
if (JSON.stringify(out.meta) !== JSON.stringify(pub.meta)) fail('meta mudou');
if (slugsOf(out.albums).some((s, i) => s !== antes[i])) fail('slugs mudaram');
const editados = new Set(edits.map(e => e.path.normalize('NFC')));
out.albums.forEach((b, i) => {
  const a = pub.albums[i], k = a.path.normalize('NFC');
  if (b.path !== a.path) fail(`path mudou em ${a.path}`);
  if (editados.has(k)) {
    if (canon(a, true) !== canon(b, true)) fail(`mais que título/ano/capa mudou em ${a.path}`);
    if (canon(b) !== canon(novoPorPath.get(k))) fail(`não ficou como pedido em ${a.path}`);
  } else if (canon(a) !== canon(b)) fail(`álbum não editado mudou: ${a.path}`);
});

writeFileSync(outPath, readFileSync(outTmp));
rmSync(tmp, { recursive: true });
console.log(`✓ ${outPath}: ${mudou} campos corrigidos; o resto intacto, paths e slugs preservados`);
