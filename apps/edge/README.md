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
| `BLAST_CLOUDFLARE_SECRET` | The same value as the Vercel ingress secret and the zone's request header rule. Required before the page Worker serves production traffic. |

Without the edge and gate secrets the Worker forwards each request without
sharing the page. With the ingress binding set, it authenticates both shared
and pass-through requests to the HTTPS page origin. The Worker uses Cloudflare's
visitor address for both paths and returns a 502 if it cannot validate that
address.

## Cutover

The Worker's routes only run on a proxied (orange-cloud) hostname.
Releasing carries out the steps after Jose approves the isolated check
and any production changes.

1. Merge and deploy the web app. Nothing changes yet.
2. After Jose approves the test setup, use an isolated HTTPS hostname within
   the `blast.fun` zone. Use a separate Worker and Vercel deployment from
   the same code with fresh staging secrets. Set `BLAST_PAGE_ORIGIN` to
   the staging hostname's HTTPS origin and scope the Worker route and rules
   to that hostname.
3. Follow [Client IP](../../docs/security/bot-protection.md#client-ip) for
   the HTTPS header rule, the foreign Worker block and the Vercel ingress
   check. Confirm that a cache miss and a pass-through page send the visitor
   address to the origin, and that a direct request uses Vercel's address.
   Keep www DNS-only until Releasing records these checks as passed.
4. After Jose approves production cutover, set the production secrets and
   redeploy the web app and page Worker from Git. Scope the verified HTTPS
   header and WAF rules to the intended production origin. Set bot and rate
   rules for the page routes, since a cache hit bypasses the Vercel Firewall.
5. Check the zone's SSL/TLS mode is **Full (strict)**: under Flexible the
   Worker's request to Vercel, and the edge key on it, travel as plain HTTP.
   Then orange-cloud `www.blast.fun`. Check: an anonymous `curl -sI -H 'accept:
   text/html' https://www.blast.fun/` shows `cf-cache-status` (MISS, then
   HIT), a different `'nonce-…'` on every request, and a `__Host-blast_gate`
   cookie; the page loads with no CSP errors; a signed-in visit shows
   `cf-cache-status: DYNAMIC`. Worker logs should show no `edge.page.*`. A preview of a coin link in a
   chat app still shows its title and image.
   Confirm that the origin sees the trusted visitor address for a cache miss
   and a pass-through page. Check a direct Vercel visit separately.
6. To back out at once: grey-cloud www, or remove the Worker routes. Unsetting
   `BLAST_EDGE_SECRET` on Vercel also works, but only after a redeploy: the
   running deployment keeps the value it started with. Each alone restores
   today's behaviour.
