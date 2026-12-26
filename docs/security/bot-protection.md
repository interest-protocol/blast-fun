# Bot protection: operator steps

Why the API gate exists and how it works is in the header of
`apps/web/src/lib/web-security/api-gate.ts`; tests in
`apps/web/src/lib/web-security/api-gate.test.ts` pin its rules. Rate-limit
buckets and their limits live in `packages/core/src/lib/web-security/rate-limits.ts`.
Partners use the [partner read API](partner-read-api.md) instead of the gate.

## Environment

| Variable | Notes |
| --- | --- |
| `BLAST_GATE_SECRET` | Server only, never `NEXT_PUBLIC_`. At least 32 characters (`openssl rand -base64 48`). Required in production: the build fails without it, and a hosted preview without it answers every gated call 503 `gate_unavailable`. |
| `BLAST_GATE_SECRET_PREVIOUS` | Optional. Verified, never used to sign. |
| `PRESALE_SPONSOR_DAILY_CAP` | Optional, whole number 1 to 10,000,000, default 20,000. A malformed value makes the sponsor route answer 503. |
| `PRESALE_SPONSOR_EXEC_DAILY_CAP` | Optional, same bounds, default 5,000. |
| `RATE_LIMIT_SUBJECT_PEPPER` | Required by `/api/gate` and every rate-limit bucket. |

## Rotate `BLAST_GATE_SECRET`

1. Set `BLAST_GATE_SECRET_PREVIOUS` to the current value and
   `BLAST_GATE_SECRET` to a new one.
2. Redeploy.
3. Remove `BLAST_GATE_SECRET_PREVIOUS` after two hours (the cookie lifetime).

Without the previous value a rotation is still safe: open tabs get one 401,
refresh through `/api/gate` and retry. To revoke every cookie at once (a leaked
secret), rotate without `BLAST_GATE_SECRET_PREVIOUS`.

## Vercel Firewall rules

Set these in the Vercel dashboard. The project runs in one region (`iad1`), so
rate counters are not multiplied across regions. Add each rule with action
`log` and a generous limit, review its traffic, then switch it to
`rate_limit`, `challenge` or `deny`. Rules run top to bottom.

1. **Bypass Vercel Cron** (first): path equals
   `/api/mission-control/maintenance/cleanup` AND `user-agent` contains
   `vercel-cron` AND `authorization` exists. Action `bypass` (the app still
   checks the bearer).
2. **Managed rulesets:** turn on Bot Protection and AI Bots. Keep
   `/api/presale/receipts/`, `/api/v1/lst/receipts/`, `/card/` and `/api/og`
   reachable for link previews and wallets: if Bot Protection challenges them, add a `bypass` rule for `GET`
   on those paths above it.
3. **Block exploit probes:** path in `/wp-admin`, `/wp-login.php`, `/.env`,
   `/.git/config`, `/phpmyadmin`, `/xmlrpc.php`, `/server-status` (or regex
   `\.(php|asp|aspx|jsp|cgi)$`). Action `deny` for 1 hour.
4. **Challenge sponsorship:** method `POST` and path starts with
   `/api/presale/sponsor`. Action `challenge`.
5. **Rate limits per path family** (per IP, 60 s window unless noted):

   | Rule | Condition | Limit |
   | --- | --- | --- |
   | API ceiling | path starts with `/api/` | 1,200 / 60 s |
   | Quote | path `/api/social/trades/quote` | 60 / 60 s |
   | Search | path `/api/social/search` or `/api/launchpad/search` | 120 / 60 s |
   | Discovery | path `/api/launchpad/discovery` | 240 / 60 s |
   | Gate refresh | path `/api/gate` | 30 / 600 s |
   | Sponsor | path starts with `/api/presale/sponsor` | 60 / 600 s |
   | Coin pages | path starts with `/coin/` | 300 / 60 s |
   | Profiles | path starts with `/@` or `/crew/` | 300 / 60 s |
   | Posts | path starts with `/p/` | 300 / 60 s |
   | Presale pages | path starts with `/presale` | 300 / 60 s |
   | All pages | path does not start with `/api/` or `/_next/` | 1,200 / 60 s |
   | Receipt images | path starts with `/api/presale/receipts/` | 120 / 60 s |
   | Deposit receipts | path starts with `/api/v1/lst/receipts/` | 600 / 60 s, action `rate_limit`, never `challenge` (wallets cannot pass one) |
   | Card images | path starts with `/card/` | 600 / 60 s, action `rate_limit`, never `challenge` (link previews cannot pass one) |
   | Agent API keys | path starts with `/api/presale/allowlists` AND `x-blast-api-key` exists | 300 / 60 s |

   The app's own buckets are the precise limits; these are ceilings that stop
   floods at the edge, where denied traffic is not billed. For pages, prefer
   `challenge` over `deny`, since many phones and offices share one IP.
6. **Attack Mode** is the emergency switch during an attack: the dashboard, or
   `vercel firewall attack-mode enable`.
