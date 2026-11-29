# @blast/edge: the page Worker

A Cloudflare Worker in front of `www.blast.fun` that lets Cloudflare cache
public pages for anonymous visitors while each visitor gets their own CSP
nonce. Design and safety argument: `docs/security/edge-pages.md`.

- `src/worker.ts`: which requests are shared, the origin fetch, fail-closed
  checks, the gate cookie.
- `src/stamp.ts`: the streaming nonce replacement.
- `wrangler.jsonc`: name, routes (the cache allowlist), `nodejs_compat`.

Only Git deploys it. Never edit or deploy the Worker from the dashboard.

## Checks

```bash
npm test -w @blast/edge
npm run typecheck -w @blast/edge
```

## Secrets

Set on the Worker with `npx --yes wrangler@4.169.0 secret put <NAME>` from
this directory (Cloudflare account access required):

| Secret | Value |
| --- | --- |
| `BLAST_EDGE_SECRET` | 32+ random characters; the same value as `BLAST_EDGE_SECRET` on the Vercel project. |
| `BLAST_GATE_SECRET` | The same value as Vercel's `BLAST_GATE_SECRET`. |
| `BLAST_GATE_SECRET_PREVIOUS` | Only during a gate rotation, as on Vercel. |

Without both required secrets the Worker forwards every request untouched.

## Cutover

The Worker's routes only run on a proxied (orange-cloud) hostname, so each
step below is safe on its own and can stop at any point. Jose runs steps 3
and 5: the Worker takes no production traffic until he has been told and
says go.

1. Merge and deploy the web app. Nothing changes yet.
2. Set `BLAST_EDGE_SECRET` on Vercel (Production), redeploy. Still nothing
   changes: no request carries the key.
3. Put the three secrets on the Worker and run `npm run deploy -w @blast/edge`.
   Still idle: www is grey-clouded.
4. Before proxying, settle the two gaps in "Once Cloudflare proxies www"
   (docs/security/bot-protection.md): fix the client address (the app's rate
   limits read `x-vercel-forwarded-for`, which becomes a Cloudflare address),
   and give the Worker's routes Cloudflare bot and rate rules, because a cache
   hit never reaches the Vercel Firewall.
5. Check the zone's SSL/TLS mode is **Full (strict)**: under Flexible the
   Worker's request to Vercel, and the edge key on it, travel as plain HTTP.
   Then orange-cloud `www.blast.fun`. Check: an anonymous `curl -sI -H 'accept:
   text/html' https://www.blast.fun/` shows `cf-cache-status` (MISS, then
   HIT), a different `'nonce-…'` on every request, and a `__Host-blast_gate`
   cookie; the page loads with no CSP errors; a signed-in visit shows
   `cf-cache-status: DYNAMIC`. Worker logs should show no `edge.page.*`. A preview of a coin link in a
   chat app still shows its title and image.
6. To back out at once: grey-cloud www, or remove the Worker routes. Unsetting
   `BLAST_EDGE_SECRET` on Vercel also works, but only after a redeploy: the
   running deployment keeps the value it started with. Each alone restores
   today's behaviour.
