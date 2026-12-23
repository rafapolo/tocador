# Deploying (moved from CLAUDE.md)

### Deploying

**Site (GitHub Pages)**: `deploy.yml` runs on every push to `main`, daily and by hand. It calls `test.yml`
first (unit, e2e chromium and e2e webkit in parallel jobs) and publishes only if all pass, the daily run
included. `cdn.spec.js` hits the live CDN, so an outage there blocks the site too; to publish anyway:
`gh workflow run deploy.yml -f pular_testes=true`.
After publishing, the `toca` job plays real music on tocador.cc as an iPhone and an Android (`tests/producao/`, by hand:
`npx playwright test --config=playwright.producao.config.js`); a failure turns the run red and goes to Telegram.
It also plays the two mirrors (`espelhos.spec.js`). They publish the player their `tocador` submodule points at, so a player fix reaches them only after bumping it in
`../uqt` and `../hominiscanidae` (`git -C tocador checkout <sha>`, commit, push).

**Proxy**:

Automatic: pushing to `main` with changes to `proxy.js`, `package*.json`, `Dockerfile`,
or `haloy.yaml` triggers `.github/workflows/deploy-proxy.yml`, which runs `haloy deploy`
using GitHub-stored secrets and then gates on a real audio fetch through the proxy
(`/health` alone can't be trusted — see Troubleshooting) before calling the run green.
A separate scheduled workflow, `.github/workflows/cdn-health-monitor.yml`, re-checks
every 30 minutes and auto-triggers one redeploy plus a tracking GitHub issue if the CDN
is failing real fetches.

Manual (break-glass fallback only — normal deploys should go through the push above):

```bash
set -a; . .env; set +a; haloy deploy   # requires HALOY_API_TOKEN + AWS creds in .env
```
