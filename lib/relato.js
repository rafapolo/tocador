// What a "not playable" report is worth, once the proxy itself has asked for the file (POST /report-error).
// Pure, so tests/relato.test.js covers it without a network.

// `check` is the proxy's own HEAD: { status, type, length }, or null when it got no answer at all.
//   'tocavel'     the file is there and is audio: the failure was on the listener's side
//   'passageiro'  5xx, 429 or no answer: says nothing about this file. S3 stalls 3-27 s on ~5% of first reads, and every
//                 track of #646-#681 filed on an answer like these decoded whole when fetched later. A CDN that is
//                 really down is cdn-health-monitor.yml's job (every 30 min, with a redeploy and one issue).
//   'defeito'     missing, empty, refused or not audio: file it
export function veredictoDaFaixa(check) {
  if (!check || check.status >= 500 || check.status === 429) return 'passageiro';
  const ok = check.status >= 200 && check.status < 300;
  return ok && (check.type || '').startsWith('audio/') && check.length > 10_000 ? 'tocavel' : 'defeito';
}
