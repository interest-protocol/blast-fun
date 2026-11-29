# Edge pages: cached HTML, a nonce per visitor

Anonymous page loads of public pages can come from Cloudflare's cache while
every visitor still gets a Content-Security-Policy nonce of their own. The
policy stays strict (`'nonce-…' 'strict-dynamic'`); the nonce simply moves
from the origin to a Cloudflare Worker.

## How a page load flows

1. A visitor's browser asks `https://www.blast.fun/coin/0x…` for HTML. The
   page Worker (`apps/edge`, routes in `apps/edge/wrangler.jsonc`) checks it
   is a **shared page load**: an `https:` GET or HEAD, `Accept: text/html`,
   no RSC router headers or `_rsc` parameter, no `Authorization`, no cookies
   other than the gate cookie and Cloudflare's bot cookies, and not a
   link-preview or search bot that Next renders differently (Next's own
   `shouldServeStreamingMetadata` test).
2. It asks the origin for the page through Cloudflare's cache with
   `x-blast-edge-key: BLAST_EDGE_SECRET` and only two of the visitor's
   headers, `Accept` and `User-Agent` (the Firewall wants a browser's
   `User-Agent`; the bots Next renders differently by it never get here). No other request header is in the
   cache key, so any other one the render read (cookies, `Authorization`,
   validators, a `Sec-Purpose: prefetch` hint, an internal rewrite marker)
   could shape the copy everyone gets. Paths that look like files (a dot in
   the last segment) are not shared: the proxy skips most of them and none is
   a page.
3. The web proxy (`apps/web/src/proxy.ts`) checks the key. With the right key
   it renders the page as always, with a **random nonce of its own**, but sets
   **no** gate cookie, adds `x-blast-edge-page: 1` and, for a 200 page with
   no `Set-Cookie` of its own, `Cloudflare-CDN-Cache-Control: max-age=10,
   stale-while-revalidate=20`. Cloudflare keeps that copy, policy and body
   together, for ten seconds; Vercel and browsers ignore the header, and the
   page's own `Cache-Control` (`private, no-store`) still reaches the browser.
   The proxy runs before the render, so a page that renders a 404 itself (a
   coin that does not exist) still carries the header; the Worker's fetch
   sets `cacheTtlByStatus` so Cloudflare never keeps a redirect or an error.
4. On the way out, hit or miss, the Worker reads that render's nonce from the
   answer's Content-Security-Policy, makes a fresh random one of the same
   length (base64url, 192 bits for the proxy's 32 characters, so the page
   keeps its byte length, which React's flight rows can depend on) and
   replaces every copy of the render's nonce in **every header
   and the whole body**, streaming. It then adds the gate cookie the proxy
   would have set (`pageGateSetCookie`, same rule, same `BLAST_GATE_SECRET`).

Everything else (a visitor with a session, wallet, Home-preference or
referral cookie, RSC navigations, POSTs, API calls, paths outside the routes)
goes to the origin exactly as before, minus any `x-blast-edge-key` the client
sent. Signed-in visitors are not served from the cache: the server renders
their session into the page.

## Why this keeps the policy strict

- **No value is known before the render.** The origin makes a new random
  nonce for every render, cached or not, and the Worker replaces only that
  exact value. Stored or reflected markup was written before the render, so
  it cannot carry the value; markup with a guessed or stale nonce keeps it,
  and the policy never allows it. There is no fixed placeholder to learn.
- **The render's nonce never reaches a browser.** The Worker replaces every
  byte-level copy, including copies split across stream chunks and the
  copies React streams inside inline scripts (server components pass the
  nonce as a prop, so it is in the flight data, not only in `nonce`
  attributes, preload links and script tags). The Worker scans bytes rather
  than rewriting HTML attributes for that reason. The nonce is ASCII, so the
  scan cannot break a multi-byte character. Were one copy ever to escape, it
  would be useless: content written after that render lands in a later
  render, with a different nonce.
- **A miss fails closed.** An edge page whose policy has two nonces, or an
  HTML 2xx edge page with none, becomes a `502` (`no-store`) and logs
  `edge.page.refused`. So does an HTML page whose body never carries the
  policy's nonce: the Worker holds the body until the first copy is
  replaced (Next writes it in the first scripts of `<head>`), so nothing has
  been sent when it refuses. A shared request the origin did not mark (the
  two secrets disagree) logs `edge.page.unmarked` and is passed through with
  the origin's own nonce and gate cookie.
- **A 304 cannot pair old bytes with a new nonce.** Conditional request
  headers are removed and `ETag`, `Last-Modified` and `Content-Length` are
  dropped from the answer.

## Which pages

The Worker's routes are the allowlist: Home (`/`, `/feed`, `/bonding`), coin
pages (`/coin/*`), presales (`/presale*`), competitions (`/competitions*`),
profiles (`/crew/*`, `/@*`) and posts (`/p/*`). Not routed: settings,
sign-in, portfolio, notifications, invites, create, launch, vesting, cards,
`/privacy`, `/terms` (already prerendered and CDN-cached, `PRERENDERED_PAGES`),
`/api` and `/_next`. Never add a zone Cache Rule that makes www pages
cache-eligible outside the Worker: the cached copy holds the render's nonce,
which only the Worker replaces.

## Before Cloudflare proxies www

Nothing changes while `www.blast.fun` is grey-clouded: no request carries
the key, so the proxy renders every page with its own random nonce and sets
the gate cookie as before. With `BLAST_EDGE_SECRET` unset the proxy ignores
the key entirely. The cutover order is in `apps/edge/README.md`.
