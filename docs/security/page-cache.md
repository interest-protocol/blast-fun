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

A stored copy can be up to `revalidate` seconds old, and older for the first
visitor after a quiet spell. The live numbers on it refetch at once after
load; check the first paint live before switching a family on.

## Content Security Policy

A stored page cannot carry a per-visit nonce. Shared copies get the same
policy as the legal pages: `'unsafe-inline'` in place of the nonce and
`'strict-dynamic'`. Script files still load only from this site, Privy and
Turnstile. Jose accepted this weaker rule on 1 Dec 2026, with signing kept off
shared copies until PR 4 is live. Hashes cannot replace it: Next's SRI covers
script files only, not the inline flight scripts every page carries (U7).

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
  keeps its nonce; the twin address and its `.rsc` payload answer 404 to a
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
  `--revalidate` if it is not 10. The rebuild pass needs a quiet site: another
  visitor who starts the rebuild first fails the line, so on production read a
  failed rebuild line by its `trigger=` value before treating it as a leak.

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
