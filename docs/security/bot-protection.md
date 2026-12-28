# Bot protection

The API gate is explained in `apps/web/src/lib/web-security/api-gate.ts`, and the normal
rotation of its secret in `apps/web/.env.example`.

**A leaked `BLAST_GATE_SECRET`:** set a new one, leave `BLAST_GATE_SECRET_PREVIOUS` empty and
redeploy. That revokes every cookie at once. Open tabs refresh on their own.

**Coins before sign-in:** with `BLAST_GUEST_COIN_READS=on` the iPhone app reads the coin list, a coin, its candles, trades and
holders without the cookie. The questions are bounded (`guest-coin-reads.ts`), and all guests of a site together share
`guest_coin_read_global` on top of the limits per address.

- Before switching it on: the API that knows that limit is live (an older one counts guests by address only), and the limit was
  measured against what the indexer and Redis have to spare. Only production needs it; every site has a count of its own.
- Before the API goes back to an older version: switch it off first.
- To stop it: set `off` and redeploy, or, at once, deny `/api/launchpad/market/pads/` in the firewall. The firewall rule also
  stops the coins of signed-in people in the app.

**Under attack:** turn on Attack Mode in the Vercel dashboard, or run
`vercel firewall attack-mode enable`.

## Vercel Firewall rules

These live only in the Vercel dashboard. The app's own limits are the precise ones; these stop
floods at the edge. Add a rule as `log`, read its traffic, then enforce it. Order matters:

1. **Bypass Vercel Cron:** path `/api/mission-control/maintenance/cleanup`, user agent contains
   `vercel-cron`, `authorization` present.
2. **Bypass link previews:** `GET` on `/api/presale/receipts/`, `/card/` and `/api/og`. A
   preview bot cannot pass a challenge.
3. **Managed rulesets:** Bot Protection and AI Bots. Partner reads and their browser preflights
   under `/api/v1/` must still get through.
4. **Deny exploit probes** for an hour: `/wp-admin`, `/wp-login.php`, `/.env`, `/.git/config`,
   `/phpmyadmin`, `/xmlrpc.php`, `/server-status`, and paths ending in php, asp, aspx, jsp or cgi.
5. **Challenge** `POST` under `/api/presale/sponsor`.
6. **Rate limits per IP.** For pages prefer `challenge` to `deny`: many phones and offices share
   one address.

   | Path | Limit |
   | --- | --- |
   | `/api/` | 1,200 a minute |
   | `/api/social/trades/quote` | 60 a minute |
   | `/api/social/search`, `/api/launchpad/search` | 120 a minute |
   | `/api/launchpad/discovery` | 240 a minute |
   | `/api/gate`, `/api/social/me/app-session` | 30 in 10 minutes |
   | `/api/presale/sponsor` | 60 in 10 minutes |
   | `/api/presale/allowlists` with `x-blast-api-key` | 300 a minute |
   | `/api/presale/receipts/` | 120 a minute |
   | `/card/` | 600 a minute, never a challenge |
   | `/coin/`, `/@`, `/crew/`, `/p/`, `/presale` | 300 a minute each |
   | every other page | 1,200 a minute |
