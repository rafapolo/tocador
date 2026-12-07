// Tocador service worker — instant repeat loads + offline app shell.
//
// Strategy: network-first for pages, stale-while-revalidate for same-origin
// static assets and for the acervo catalogs (*.json.gz, cross-origin on GitHub
// raw). A page must never be older than the scripts it gets: pages from before
// a deploy lack the tags of files added since, and the new scripts crash on the
// missing globals. Audio and covers
// (cdn.tocador.cc) are never intercepted so Range requests pass straight
// through to the proxy untouched.
//
// tocador.cc's deploy rewrites the CACHE literal below with the commit SHA, so
// every deploy changes sw.js, installs a fresh worker and drops the old caches
// (no hand-bumping). The uqt/hominiscanidae mirrors copy sw.js unstamped and keep
// this literal; bump it there if the shell changes in a way that must invalidate.
const CACHE = 'tocador-v5';
// Needed for the app to start offline.
const SHELL = ['./', './index.html', './assets/player.css', './js/reporter.js', './js/acervo-format.js', './js/util.js', './js/faixas-indisponiveis.js', './js/som-abas.js', './js/atlas-data.js', './js/virtual-lists.js', './js/ui.js', './js/url-meta.js', './js/browse.js', './js/acervo-features.js', './js/explorar.js', './js/album-view.js', './js/playback.js', './js/player-visor.js', './manifest.json'];
// Best effort: radio.html isn't deployed to the mirrors at all, and a 404 here
// must not fail the install.
const EXTRAS = ['./radio.html', './js/radio.js', './assets/radio.css', './3d.html', './js/3d.js', './assets/3d.css', './atlas.html', './js/atlas-data.js', './js/atlas-grafo.js', './js/atlas-receitas.js', './js/atlas-som.js', './js/atlas-visor.js', './js/atlas.js', './js/atlas-tour.js', './js/atlas-sim.js', './assets/atlas.css', './data/resumo-acervo.json'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL).then(() => Promise.allSettled(EXTRAS.map(u => c.add(u)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Serve from cache immediately when available; refresh the cache from the
// network in the background. Falls back to cache when offline.
async function staleWhileRevalidate(cacheKey, request, offlineKey = cacheKey) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(cacheKey);
  const network = fetch(request)
    .then(resp => {
      if (resp.ok) cache.put(cacheKey, resp.clone());
      return resp;
    })
    .catch(async () => {
      const copia = cached || await cache.match(offlineKey);
      // No copy either: the page gets the same network error, without an uncaught "Failed to fetch" logged from here.
      return copia || Response.error();
    });
  // Com a cópia do cache servida, a falha da atualização em segundo plano (offline, deploy no meio) não é erro de
  // ninguém: sem este catch ela vira "Uncaught (in promise) TypeError: Failed to fetch" no console.
  if (cached) { network.catch(() => {}); return cached; }
  return network;
}

// What a page the worker can't fetch and never cached gets, instead of Response.error() ("The FetchEvent for
// https://tocador.cc/homi/<album>/ resulted in a network error response", seen 2026-11-15 on a flaky connection,
// which leaves the browser's own error page). Self-contained: offline, no stylesheet or script would load.
const SEM_REDE = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>♪ Tocador · sem conexão</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#141210;color:#e8e0d4;font:16px system-ui,sans-serif;text-align:center">
<main style="padding:24px"><p style="font-size:2rem;margin:0">♪</p><h1 style="font-size:1.2rem;font-weight:500">Sem conexão</h1>
<p style="color:#a89f92">Esta página ainda não foi guardada para uso offline.</p>
<button onclick="location.reload()" style="font:inherit;padding:10px 20px;border-radius:999px;border:0;background:#c9a06b;color:#141210;cursor:pointer">Tentar de novo</button>
<script>addEventListener('online', () => location.reload())</script></main></body></html>`;

async function networkFirst(cacheKey, request) {
  const cache = await caches.open(CACHE);
  try {
    const resp = await fetch(request);
    if (resp.ok) cache.put(cacheKey, resp.clone());
    return resp;
  } catch {
    const copia = await cache.match(cacheKey);
    if (copia) return copia;
    if (request.mode !== 'navigate') return Response.error();
    // A blip (a mobile network switching, a request cut short) often clears in a moment: one more try.
    await new Promise(r => setTimeout(r, 600));
    try { return await fetch(request); } catch { /* offline de fato */ }
    return new Response(SEM_REDE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
}

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  const sameOrigin = url.origin === self.location.origin;
  const isCatalog = url.pathname.endsWith('.json.gz');
  if (!sameOrigin && !isCatalog) return; // audio, covers, fonts, analytics: network only

  // ?album=/?q=/?acervo= variants are all the same SPA shell — key by pathname
  // so one cached copy serves every deep link.
  // Perf opt 8: pages now use stale-while-revalidate too — instant from cache, revalidate in background.
  // Safe because: (1) CACHE changes per commit so a deploy installs fresh, (2) scripts are stamped
  // ?v=<sha> so a stale page gets its own matching scripts until activate clears the old cache.
  if (request.mode === 'navigate') { e.respondWith(staleWhileRevalidate(url.pathname, request, url.pathname)); return; }

  // deploy.yml stamps ?v=<sha> on scripts and styles: that is part of the file's
  // identity, or a page would get whatever build of the file was cached last. The
  // bare path is what install precached, the copy to use offline.
  const versao = sameOrigin && url.searchParams.has('v');
  const cacheKey = !sameOrigin ? request : versao ? url.pathname + url.search : url.pathname;
  // fetch(url, { cache: 'reload' }) asks for the network on purpose (features rejected as older than the catalog,
  // js/explorar.js): answering it from the cache would hand back the same stale copy.
  if (request.cache === 'reload' || request.cache === 'no-store') { e.respondWith(networkFirst(cacheKey, request)); return; }
  e.respondWith(staleWhileRevalidate(cacheKey, request, sameOrigin ? url.pathname : request));
});
