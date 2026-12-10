# Shared page copies

Some public pages can be answered from one stored copy that many visitors get,
built by Vercel's Incremental Static Regeneration (ISR) instead of one render
per visit. The switch is `BLAST_PAGE_CACHE`, a comma-separated list of page
families (`home`, `coin`, `presale`, `competitions`, `profile`,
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
An anonymous request that asks for a twin address directly gets the same
stored copy it would get through the rewrite. So it does not matter whether a
rewrite re-enters the proxy.

## The twin

No family has a twin on `dev`: the `/bonding` twin went with the V1 catalog
page it copied (2026-12-10), and Home's twin lives on `main` (#271). The
spike's remaining items below are parked until a twin is back on the branch
being measured.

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
build reads it through the pages it prerenders (`robots.ts`, `not-found.tsx`,
and a twin while a family has one), so a typo fails the deploy. It matters
that the build reads it: the proxy reads the same config on every request, so
a bad value that got past a build would answer nothing.

`bonding` is no longer a family on `dev` (2026-12-10). It is listed as retired
in `page-cache.ts`, so a value still naming it is ignored rather than failing
the build, and no build waits on the cleanup.

Cleaning the values up is a different question for each, because `main` still
has the page:

- Dev value (`bonding`): any time. The value becomes empty, which is what it
  already amounts to.
- Production value (`bonding,home`): in or after the release that carries the
  removal to `main`, never before. On `main` the family is live and has a
  twin, so dropping the name early switches `/bonding`'s stored copy off and
  every anonymous visit renders per visit. `home` stays switched on
  throughout.

Do not leave the name in a value for good: if a later page ever reuses it, the
stale value switches that family on at its first deploy with nobody deciding
to. Once no environment lists it, drop it from `RETIRED_FAMILIES` too, so a
stray `bonding` fails the build again like any other unknown name. The two
assertions in `page-cache.test.ts` that expect it to be ignored go in the same
change: they become unknown-name assertions, like the one beside them.

### Carrying this to `main`

The release merge conflicts in this module, and the resolution is not
mechanical.

- In `TWINS`, keep `main`'s entries for Home (`/` and `/feed` →
  `/shared-page/feed`) and drop its `/bonding` entry. Taking the `dev` side
  whole leaves `home` switched on with no twin, which quietly drops
  Production Home's stored copy; keeping the `/bonding` entry fails the
  suite, which asserts that `/bonding` has no twin and that
  `/shared-page/bonding` is not a twin address.
- Delete the bonding files again. The `/bonding` twin route and the files
  the removal took with it come back as modify/delete conflicts, and Git
  leaves `main`'s copy in the tree: `shared-page/bonding/page.tsx`,
  `BondingScreen.tsx` and its test, `FeaturedCurve.tsx`,
  `lib/backend-api/bonding.ts`. Kept, the dead twin still builds and is
  prerendered on every deploy.

  None of this is early: the merge that raises these conflicts is the one
  that takes the page away. The Production switch value is the separate
  question, and the Switch values section above answers it.
- In the `page-cache.test.ts` conflict, take `main`'s Home assertions and drop
  its `/bonding` ones. The `dev` side's `twins.length === 0` line merges in
  cleanly and fails once Home's twin route is back; that failure is the
  reminder to restore the twin assertions with Home's twin, as the comments
  there and in `proxy-page-cache.test.ts` say.
- `proxy-page-cache.test.ts`, `scripts/check-page-cache.mjs` and this document
  conflict too; the Switch values section above is inside one of them.

## Rollback

- Fastest: Vercel Instant Rollback. Stored copies belong to a deployment.
- Switch: remove the family from `BLAST_PAGE_CACHE` and redeploy. With the
  switch off the proxy never sends anyone to a twin.

## Check

`node scripts/check-page-cache.mjs --origin <site> --family <name>` prints one
pass or fail line per check and exits with the number of failures:

- U1: a second anonymous request is served from the stored copy, with no nonce;
- U2: a request with a cookie off the allowlist is never a stored copy and
  keeps its nonce; the twin address answers 404 to a signed-in visitor, and
  its `.rsc` payload to everyone;
- U3: two stored answers carry two different gate cookies, and the cookie opens
  the API (a 200 from the feed);
- U4 (request rule only): a client navigation is never a stored copy;
- U5: a query string always takes the strict page;
- U8: request headers (`referer`, `sec-purpose`, `x-nonce`,
  `content-security-policy`, `x-blast-profile-rewrite`, odd `accept` and
  language values, `x-forwarded-host`) never reach a later visitor's copy:
  once against a fresh copy, then once per header on a request that starts a
  rebuild (`STALE`), read back from the rebuilt copy (`HIT`). Pass the twin's
  `--revalidate` if it is not 10. The rebuild pass needs a quiet site: another
  visitor who starts the rebuild first fails the line, so on production read a
  failed rebuild line by its `trigger=` value before treating it as a leak.

Before a family goes on, the releasing session runs it against dev.blast.fun
for that family and pastes the output in the PR: U2, U3, U5 and U8 must pass.
It runs again after every production deploy that touches `proxy.ts`,
`next.config.ts` or a twin route.

## Spike results (PR 2, dev.blast.fun)

Each item is pass or fail. A failed U2 or U8 with no fix stops the work.

| Item | What | Result |
| --- | --- | --- |
| U1 | Rewrite to a `force-static` twin is a `HIT` on the second request; does the rewrite re-enter the proxy | pending |
| U2 | Signed-in answers never a `HIT`, carry a nonce; twin HTML has no session marker | pending |
| U3 | Gate cookie differs on two hits and verifies | pending |
| U4 | Client navigation and prefetch; tree flip on a new cookie; sign in and trade on a shared copy, then navigate: no remount before the navigation | pending |
| U5 | Any query string takes the strict page | pending |
| U6 | A Firewall `log` rule counts hits | pending |
| U7 | SRI build: CSP violations in a browser | **fail** (1 Dec 2026, Next 16.4.6, local build, Chromium). With `experimental.sri` and `script-src` without `'unsafe-inline'`: 6 violations, the page never hydrates. SRI adds `integrity` to script files only; the two inline flight scripts (`self.__next_f.push`) carry no hash. Control with `'unsafe-inline'`: 0 violations, hydrates. Shared copies keep `'unsafe-inline'`. |
| U8 | Poisoning headers never reach a clean answer | pending |
| U9 | Anonymous to strict and back: zero CSP reports | pending |
| U10 | Failed backend read keeps the last good copy; no stored 404 | pending |
| U11 | ISR write units and function runs over 24 h | pending |
| U12 | Purge steps and how long they take | pending |
| U13 | Cookies a first-time visitor holds after one page and after ten minutes | pending |
