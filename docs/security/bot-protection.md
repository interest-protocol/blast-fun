# Bot protection

The API gate is explained in `apps/web/src/lib/web-security/api-gate.ts`, and the normal
rotation of its secret in `apps/web/.env.example`.

**A leaked `BLAST_GATE_SECRET`:** set a new one, leave `BLAST_GATE_SECRET_PREVIOUS` empty and
redeploy. That revokes every cookie at once. Open tabs refresh on their own.

**Under attack:** turn on Attack Mode in the Vercel dashboard, or run
`vercel firewall attack-mode enable`.

## Vercel Firewall rules

These live only in the Vercel dashboard. The app's own limits are the precise ones; these stop
floods at the edge. Add a rule as `log`, read its traffic, then enforce it. Order matters:

1. **Bypass Vercel Cron:** path `/api/mission-control/maintenance/cleanup`, user agent contains
   `vercel-cron`, `authorization` present.
2. **Bypass link previews:** `GET` on `/api/presale/receipts/`, `/api/v1/lst/receipts/`, `/card/`
   and `/api/og`. A preview bot or a wallet cannot pass a challenge.
3. **Managed rulesets:** Bot Protection and AI Bots. Partner reads and their browser preflights
   under `/api/v1/` must still get through.
4. **Deny exploit probes** for an hour: `/wp-admin`, `/wp-login.php`, `/.env`, `/.git/config`,
   `/phpmyadmin`, `/xmlrpc.php`, `/server-status`, and paths ending in php, asp, aspx, jsp or cgi.
5. **Challenge** `POST` under `/api/presale/sponsor`.
6. **Rate limits per IP.** For pages prefer `challenge` to `deny`: many phones and offices share
   one address.

   | Path                                             | Limit                           |
   | ------------------------------------------------ | ------------------------------- |
   | `/api/`                                          | 1,200 a minute                  |
   | `/api/social/trades/quote`                       | 60 a minute                     |
   | `/api/social/search`, `/api/launchpad/search`    | 120 a minute                    |
   | `/api/launchpad/discovery`                       | 240 a minute                    |
   | `/api/gate`                                      | 30 in 10 minutes                |
   | `/api/presale/sponsor`                           | 60 in 10 minutes                |
   | `/api/presale/allowlists` with `x-blast-api-key` | 300 a minute                    |
   | `/api/presale/receipts/`                         | 120 a minute                    |
   | `/api/v1/lst/receipts/`                          | 600 a minute, never a challenge |
   | `/card/`                                         | 600 a minute, never a challenge |
   | `/coin/`, `/@`, `/crew/`, `/p/`, `/presale`      | 300 a minute each               |
   | every other page                                 | 1,200 a minute                  |
