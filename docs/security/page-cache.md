# Shared page copies

Some public pages can be answered from one stored copy that many visitors get,
built by Vercel's Incremental Static Regeneration (ISR) instead of one render
per visit. The switch is `BLAST_PAGE_CACHE`, a comma-separated list of page
families (`home`, `bonding`, `coin`, `presale`, `competitions`, `profile`,
`post`). It is empty by default: every family is off and every page is built
per visit, as before. An env change is live only after a redeploy.

## Who gets a shared copy

The proxy (`apps/web/src/proxy.ts`, `sharedPageAnswer`) decides. A page request
is anonymous when all of these hold (`isAnonymousPageRequest`):

- the method is GET or HEAD;
- it is a document load: `Sec-Fetch-Dest` is `document` or absent. A client
  navigation or prefetch sends `empty` and always takes the strict page in v1.
  (Next hides `?_rsc=` and its router headers from the proxy, so this header
  is the one that tells them apart. A browser below the floor that sends no
  `Sec-Fetch-Dest` gets the public copy's flight data, which is harmless);
- there is no query string at all;
- there is no `Authorization` header;
- every cookie is on a fixed allowlist: the gate cookie (`__Host-blast_gate`,
  `blast_gate`) and the referral cookie (`__Host-blast_referral`).

Any other cookie, known or not, means the strict page. The rule is an
allowlist on purpose: an unknown cookie may be personal.

An anonymous request for a family that is switched on and has a twin is
rewritten to the twin (`/shared-page/<page>`). The proxy forwards only an
allowlist of request headers to it (`anonymousRequestHeaders`) and answers
with the nonce-free policy. Every other request goes to today's route
untouched, with a fresh nonce.

The twin addresses, and their `.rsc` flight payloads, answer the 404 page to
every request that would not have been sent there anyway (a signed-in visitor,
a query, a client navigation, the switch off, an unknown twin).
An anonymous request that asks for a twin address or its `.rsc` payload
directly gets the same stored copy it would get through the rewrite (Next
drops `.rsc` before the proxy runs). So it does not matter whether a
rewrite re-enters the proxy.

This rests on two things. The proxy runs before Vercel's cache on every
request, and the stored answer has no `Vary: Cookie`: a CDN placed in front of
Vercel again would break the rule. And "signed in" means "has a cookie off
the allowlist".

## The twin

Each cached family gets a twin route inside the same route groups as its
strict page, so the shell and providers are the same layout instances. A twin
sets `dynamic = "force-static"` and `revalidate`. Under `force-static`, Next
gives the render empty headers, cookies and query, so no request can change
what is stored.

A twin has no visitor. Its backend reads sign one fixed address,
`SHARED_RENDER_ADDRESS` (`127.0.0.2`), through `backendSharedPageRead` and
`backendSharedPageServerRead`. All shared-copy renders share that one backend
rate bucket. Only server code that builds a stored copy uses it; no request
can choose it.

Rules for twins (also in `apps/web/AGENTS.md`):

- read no viewer data, cookie, request header or query;
- never store "missing", "not confirmed" or "unavailable" (see the plan's
  hand-over page; needed before a coin, profile or post family goes on). A
  twin throws when its backend read fails or answers "unavailable", so a
  rebuild keeps the last good copy; only the build itself stores an empty
  copy, so an outage never fails a deploy. With no stored copy at all (evicted
  during an outage), that visitor gets an error page until the backend is back;
- share the page body with the strict route; only the input differs.

Twins today:

| Family | Public addresses | Twin | What it shows |
| --- | --- | --- | --- |
| `home` | `/`, `/feed` | `/shared-page/feed` | Home with no query and no Home cookie: Trending, the default sections and rows |
| `bonding` | `/bonding` | `/shared-page/bonding` | the featured curves; the catalogue is read in the browser |

Home's strict page and its twin call the same loader (`loadHome`) with
different readers; the twin waits for every read before the copy is stored.
Saved Home sections or rows live in a cookie, and any query (`?src=`,
`?sort=`, `?ref=`) takes the strict page, so a visitor with their own Home
never gets the shared one. Ours: the launch highlights' shuffle seed is drawn
once per rebuild, so visitors of one copy share an order and the next copy
draws a new one (a seed drawn in the browser would reorder the bar after
first paint). A twin read that answers "missing" (404) for a shown section is
refused like a failure, so no copy is stored without that section's seed. An
empty Trending list that answers 200 is stored, as the strict page shows it.

A twin is prerendered at its twin path while the browser hydrates at the
public path, so components read the address through `usePublicPathname`, which
maps a twin back to its public path; `usePathname` would render a different
shell on each side. A test refuses `usePathname` anywhere else in the app.

A stored copy can be up to `revalidate` seconds old, and older for the first
visitor after a quiet spell. The live numbers on it refetch at once after
load; check the first paint live before switching a family on.

## Content Security Policy

A stored page cannot carry a per-visit nonce. Shared copies get the same
policy as the legal pages: `'unsafe-inline'` in place of the nonce and
`'strict-dynamic'`. Script files still load only from this site, Privy and
Turnstile. Jose accepted this weaker rule on 1 Dec 2026, with sign-in and
signing running in place on a shared copy (see "Signing and shared copies"
for what that costs). Hashes cannot replace it: Next's SRI covers
script files only, not the inline flight scripts every page carries (U7).

## Live numbers on a shared copy

A shared copy can be up to the revalidate window old, and older when a family
has been quiet. Three rules keep its numbers honest
(`apps/web/src/components/shared-copy/`).

1. **Old seeds hold their space.** A twin page renders `SharedCopyMark` with
   its build time. A boot script, run before first paint, marks the document
   when the copy is over 60 seconds old. Every seeded number inside a
   `[data-seed]` container (a `.num`, a progress bar, or a figure marked
   `data-seed-num`) then keeps its size but stays hidden until the browser's
   own read replaces it. Ours: the boot script ends the hold after 8 seconds,
   so a failed read or a slow bundle still shows the seed. The script sits at
   the top of the twin's body rather than in the head; it runs before every
   number after it paints.
2. **No soft refresh.** `router.refresh()` on a shared copy would fetch the
   strict route and swap the whole tree. Code that refreshes the page uses
   `useSoftRefresh`, which skips the refresh on a shared copy; live reads
   carry the numbers instead.
3. **A kind flip loads the strict page.** When the live stream reports a
   lifecycle other than the page's own (a curve that graduated, a round that
   settled), a shared copy sets the `blast_strict` session cookie and
   replaces the same address. The proxy sends that browser strict pages from
   then on, so the new kind renders from a fresh server read. An opening
   round that runs out on this device's clock asks for one fresh read the
   same way (a refresh on a strict page, this load on a shared copy). Every
   tab reaches the end on the same second, so the first ask is spread over
   5 s; a hidden tab waits until it is shown. A read still before the end
   asks again just after the time it says is left; an ask with no answer is
   repeated after 15 s, doubling to 2 min, each gap jittered; asks from
   the views of one round stay at least half a gap apart.

What each kind of coin reads live after load:

| Kind | Price, market cap | Holders | Volume 24h | Kind change |
| --- | --- | --- | --- | --- |
| Bonding curve | trade stream | `coin_stats`, then Home's read | `coin_stats`, Home's read | rule 3 |
| Opening round | round stream | n/a | n/a | rule 3; "ended" needs the server read; past the end on this device's clock it says "reading Sui again" and reads Sui until the end is read |
| Presale | sale poll | sale poll | sale poll | sale poll |
| Sale with a pool | pool stream | `coin_stats`, Home's read | Home's read | rule 3 |
| Graduated | pool stream | `coin_stats`, then Home's read | Home's read | n/a |

Every seeded section with numbers marks its seed: Home's Discover list, launch
highlights and PnL leaderboard, and `/bonding`'s featured curves. Home's posts
carry no held figure; they are only re-read. Each re-reads an
old seed once on load: Home's Discover list and posts when their seed is over
60 s old (a strict Home load does not make these reads), the highlights,
leaderboard and featured curves because their seed is past its stale time
(10 to 15 s). The `/bonding` twin passes no
catalogue seed, so its catalogue is read in the browser as before.

Still read only at render, to fix before the coin and presale families turn
on: a curve's raised amount and progress move only on a new trade, the
opening round's pot moves only on a new bid, identity (name, logo, links)
waits for the next build, a trading sale's "Since launch" figure does not
poll, and the trade panel's "Try again" still calls `router.refresh()`.
A kind flip in a browser that refuses cookies keeps the old-kind copy
silently (no reload loop, no notice), and an opening round's end there keeps
saying "reading Sui again" with no read going out: settle what both show
before the coin family turns on.

## Signing and shared copies

Sign-in, wallet connect and signing run in place on a shared copy, with no
reload (Jose, 1 Dec 2026: a reload reads as a blink). What keeps signed-in
visitors on strict pages:

- `blast_member=1` (`components/social/member-cookie.ts`). The session layer
  sets it at hydration when Privy's token is stored (before Privy's SDK
  starts), and whenever a session is live, fresh or restored; each write
  restarts its year, so a browser cap on script-set cookies (Safari: 7 days)
  never drops a daily visitor. Sign-out clears it. It is not on the
  allowlist, so every later page load of that browser gets the strict page
  (client navigations are never served a shared copy). Not a secret, and no
  server render reads it. A session that ends without our sign-out (token
  expiry, another tab) leaves the cookie: that browser keeps getting strict
  pages, which costs cache share only.
- The header swaps from Sign in to the profile in place: a twin's header has
  no server session, so the browser's own session read fills it.
- No soft refresh on a shared copy (`useSoftRefresh`, PR 3): numbers and
  balances there come from live reads until the next navigation.
- Every raw-HTML sink in the web app and core is listed, with why it is
  safe, in `apps/web/src/lib/web-security/raw-html-sinks.test.ts`, which
  fails when one is added. React's escaping is the first defence on a copy
  that runs under `'unsafe-inline'`.

Limit, stated plainly: a script injected into a shared copy could still ask a
signed-out visitor's wallet to connect on that page, and a first sign-in and
any trade before the next navigation happen on the looser script rule.
The router cache (`staleTimes.dynamic`) can also keep anonymous payloads it
prefetched before an in-place sign-in for up to 30 s; strict pages with an
in-place wallet sign-in already behave this way.

With no reload, there is no list of signing entry points to guard (the plan's
first design): every one runs in place. Before a family turns on, check by
hand in Chrome on the dev build: on a shared copy, sign in, trade, navigate;
the page does not remount, the header keeps its size, and the next full load
is strict (`blast_member` set). The check script sends made-up cookies only,
so it cannot cover this.

## Gate cookie

No change. The proxy runs on every request, hit or miss, and adds a freshly
signed gate cookie to the answer.

## Counter

`page_cache.eligible` (one-line JSON log, sampled at 10%) records each request
for a public page in a family: `family`, `eligible` (anonymous by the rule
above), and `kind` (`document`, or `rsc` for a client navigation or prefetch, which is
never anonymous in v1). It runs with the switch off, so the
real anonymous share is known before any family is on.

## Switch values

An unknown name in `BLAST_PAGE_CACHE` throws when the config is read. The
build prerenders the twin through that config, so a typo fails the deploy, not
the live site.

## Rollback

- Fastest: Vercel Instant Rollback. Stored copies belong to a deployment, so a
  rollback serves the older deployment's own copies, which can be old until
  their first rebuild (expected from how copies are stored; not run, see U12).
- Switch: remove the family from `BLAST_PAGE_CACHE` and redeploy. With the
  switch off the proxy never sends anyone to a twin.

## Check

`node scripts/check-page-cache.mjs --origin <site> --family <name>` prints one
pass or fail line per check and exits with the number of failures:

- U1: a second anonymous request is served from the stored copy, with no nonce
  and no `Vary: Cookie`;
- U2: a request with a cookie off the allowlist is never a stored copy and
  keeps its nonce; the twin address (Home: `/shared-page/feed`) and its
  `.rsc` payload answer 404 to a
  signed-in visitor; an anonymous
  request for the twin's `.rsc` gets the public flight data (pinned, so a Next
  upgrade that changes it shows);
- U3: two stored answers carry two different gate cookies, and each opens the
  API: the feed refuses a request without one (401, `X-Blast-Gate`) and lets
  the same request with it past the gate (no gate error, 403 or 429);
- U4 (request rule only): a client navigation is never a stored copy;
- U5: a query string always takes the strict page;
- U8: request headers (`referer`, `sec-purpose`, `x-nonce`,
  `content-security-policy`, `x-blast-profile-rewrite`, odd `accept` and
  language values, `x-forwarded-host`, and the router header `rsc: 1`) never
  reach a later visitor's copy, which stays `text/html`:
  once against a fresh copy, then once per header on a request that starts a
  rebuild (`STALE`), read back from the rebuilt copy (`HIT`). Pass the twin's
  `--revalidate` if it is not 10. Each poisoned request is timed from the
  copy's `age` to arrive just after it goes stale, and is retried up to three
  times when another visitor starts the rebuild first; a line that still fails
  with `trigger=HIT` and `leaked=false` lost that race, not a leak. On a busy
  site a `STALE` trigger can also join a rebuild another visitor started, so a
  production pass shows that no visitor got the headers, not that the poisoned
  request drove the rebuild. The quiet dev-build run below is the proof of that.

A full run sends more requests than the production firewall allows one address
per minute. The script waits out each firewall refusal (429 with
`x-vercel-mitigated: deny`) and asks again, and the last line says how often.

Before a family goes on, the releasing session runs it against the dev
build's own `vercel.app` address (dev.blast.fun's password page answers
`no-store`) for that family and pastes the output in the PR: U2, U3, U5 and U8 must pass.
It runs again after every production deploy that touches `proxy.ts`,
`next.config.ts` or a twin route.

## Spike results (PR 2, dev.blast.fun)

Each item is pass or fail. A failed U2 or U8 with no fix stops the work.

`check-page-cache.mjs` ran against the dev build's own address
(`blast-v2-<id>-interest-protocol.vercel.app`): dev.blast.fun sits behind a
password, and its answers carry `no-store`, so it cannot show stored copies.
Result: 0 failures.

| Item | What | Result |
| --- | --- | --- |
| U1 | Rewrite to a `force-static` twin is a `HIT` on the second request; does the rewrite re-enter the proxy | **pass** (1 Dec 2026, dev build `e14c13ba`, `BLAST_PAGE_CACHE=bonding`). `x-matched-path: /shared-page/bonding`, `HIT`, nonce-free policy. Re-entry: not determined, and it does not matter: direct twin requests are judged by the same rule (U2). |
| U2 | Signed-in answers never a `HIT`, carry a nonce; twin HTML has no session marker | **pass**. Three off-list cookies: `MISS` with a nonce. Twin and its `.rsc` payload: 404 with a nonce to a signed-in request. Session marker in the twin HTML: not checked by the script; holds by construction (`force-static` renders with no request). An anonymous `rsc: 1` request without `Sec-Fetch-Dest` gets the twin's flight data: public, like the anonymous `.rsc` case. An anonymous `.rsc` request gets the public copy's payload (Next drops `.rsc` before the proxy), which is what anonymous visitors get anyway. |
| U3 | Gate cookie differs on two hits and verifies | **pass**. Two stored answers carry distinct gate cookies; the feed answers 401 with `X-Blast-Gate: required` without one, and gets past the gate with each of the two (dev's feed backend answered 503 to server requests; production 200). |
| U4 | Client navigation and prefetch; tree flip on a new cookie; sign in and trade on a shared copy, then navigate: no remount before the navigation | Request rule **pass**: a navigation (`Sec-Fetch-Dest: empty`) is never a stored copy and carries no twin segment. Browser part **not run**: it needs a sign-in and a trade on dev, which only Jose can do. |
| U5 | Any query string takes the strict page | **pass**. `?ref=x` and a random `?q=`: `MISS` with a nonce. |
| U6 | A Firewall `log` rule counts hits | **not run**. The Firewall is project-wide (production too); counting comes from `x-vercel-cache` in request logs instead. |
| U7 | SRI build: CSP violations in a browser | **fail** (1 Dec 2026, Next 16.4.6, local build, Chromium). With `experimental.sri` and `script-src` without `'unsafe-inline'`: 6 violations, the page never hydrates. SRI adds `integrity` to script files only; the two inline flight scripts (`self.__next_f.push`) carry no hash. Control with `'unsafe-inline'`: 0 violations, hydrates. Shared copies keep `'unsafe-inline'`. |
| U8 | Poisoning headers never reach a clean answer | **pass**. First run: 8 headers against a fresh copy: 0 leaks. Each header again on a request that started a rebuild (`STALE`), read back from the rebuilt copy (`HIT`, age 1 s): 0 leaks. Second run (1 Dec, same build) adds `rsc: 1`: 9 headers, 0 leaks, the rebuilt copy stays `text/html`. |
| U9 | Anonymous to strict and back: zero CSP reports | **not run**: needs a signed-out browser and a sign-in (Jose). |
| U10 | Failed backend read keeps the last good copy; no stored 404 | **not run live** (needs a backend outage on dev). Code: the twin throws on a failed or unavailable read and Next keeps the stale copy on a throwing rebuild ([Next ISR guide](https://nextjs.org/docs/app/guides/incremental-static-regeneration#handling-uncaught-exceptions)). |
| U11 | ISR write units and function runs over 24 h | **pending**: read the Vercel usage for dev on 2 Dec 2026. |
| U12 | Purge steps and how long they take | Redeploy **pass**: a redeploy drops the stored copies; a dev redeploy took 126 s. Instant Rollback: **not run** (it serves the older deployment's own copies). A purge without a redeploy (`vercel cache purge`): **not run**. An env change needs a redeploy started after the variable is saved; a build started 7 s after saving did not see it. |
| U13 | Cookies a first-time visitor holds after one page and after ten minutes | After one page: only `__Host-blast_gate` (HttpOnly, 2 h). After ten minutes in a browser: **not run** (needs a signed-out browser). |
