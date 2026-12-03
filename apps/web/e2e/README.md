# Home end-to-end specs

Browser specs for the Home screen. They drive the real app (`next dev`) in Chrome against a loopback stub that
serves everything Home reads. Nothing leaves the machine: the harness aborts every request to a non-loopback host
and fails the spec on any. No transaction reaches a chain; the stub wallet signs with a throwaway key.

```
e2e/
  lib/home.ts     openHome(), rowOf(), expectNoDialog(), waitForToast(): the spec's handle on one browser context
  lib/stub.ts     stub.*: the stub's control routes (reset, freeze/walk, emitTrade, tick, addCoin, log, trades)
  lib/wallet.ts   the stub wallet: a wallet-standard Sui wallet; the spec approves or rejects each signing request
  stub/server.ts  the stub (bun): backend routes, the live socket, /__e2e/* controls
  stub/start.mjs  starts the stub (and optionally next dev) in the background with throwaway secrets
  stub/route.ts   the route table type and checked(): validates a stub answer against the packages/core contract
  stub/board.ts   the seed board: the design board's first frame, one coin of each kind (MOON, SNOW, AUG)
  stub/home-read.ts  the board's live state: stats per coin, walking, frames for the socket
  stub/social.ts  session, sign-in, health
  stub/reads.ts   Home reads: home, portfolio, notifications, search, feed, following, prices
  stub/trades.ts  wallet, quote, trade create, sponsor execute, settle
  home/*.spec.ts  one file per area
```

## Start the stack

The stub needs bun. Secrets are throwaway local values: `start.mjs` generates them into 0600 files outside the
repo and never prints them. Nothing in this folder reads a real credential.

```sh
cd apps/web
node e2e/stub/start.mjs --next          # stub on 4518 (walk) and next dev on 3918, wired to it
node e2e/stub/start.mjs                 # the stub alone, to join a next dev already running
node e2e/stub/start.mjs --replace <pid> # restart the stub on the same port
```

`next dev` gets these variables from `start.mjs` (names only; values are generated or loopback):
`BLAST_BACKEND_API_ORIGIN`, `BLAST_BACKEND_HINTS_ORIGIN` (the stub), `BLAST_BACKEND_GATEWAY_SECRET`,
`BLAST_BACKEND_HINTS_GATEWAY_SECRET` (the stub's secret), `NEXT_PUBLIC_SITE_URL`, `BLAST_SOCIAL_ENABLED`,
`BLAST_TRADING_ENABLED`, `BLAST_LIVE_SCREEN_ENABLED`, `BLAST_REDIS_NAMESPACE=e2e`.
State (secret files, logs, pids) goes to `E2E_STATE_DIR` (default `$TMPDIR/blast-e2e`). Point a stub at an existing
secret with `E2E_STUB_SECRET_FILE`.

The stub walks (prices move, trades happen) by default, so a person or agent looking at the dev server sees a live
board. A spec freezes it to the board's first frame and sends each frame by hand; at the end the harness puts it
back to walking. One spec file drives the stub at a time (a lock in `$TMPDIR/blast-e2e-stub.lock`; a waiting run says
so on stderr).

## Run

```sh
npm run test:e2e                                    # every spec, one worker
node --no-warnings --import ../../scripts/test-tsx-hooks.mjs --test --test-concurrency=1 \
  --test-timeout=180000 --experimental-strip-types e2e/home/base.spec.ts
```

`npm test` does not pick these up. Environment: `E2E_BASE_URL` (default `http://127.0.0.1:3918`), `E2E_STUB_URL`
(default `http://127.0.0.1:4518`), `CHROME_PATH` (default: the newest Chrome agent-browser installed),
`E2E_HEADED=1`, `E2E_ARTIFACTS=<dir>` (a screenshot per test), `E2E_RELAY=next` (see below).

The node test runner holds a test's stdout until it ends; print debugging to stderr.

## Helper API

```ts
import { openHome, stub, waitForToast } from "../lib/home.ts";

test("…", async (t) => {
  const home = await openHome(t, { frame: "phone", theme: "dark", signedIn: true });
  await home.row("AUG").waitFor();               // a coin's visible row or card, by ticker
  await home.live();                             // the live socket is open and fresh: frames now reach the page
  await home.quickBuy("AUG");                    // tap that row's quick buy once it is enabled (hovers on desktop)
  const request = await home.wallet.next();      // the signing request it raised
  await home.expectNoDialog();
  await home.wallet.approve();                   // or home.wallet.reject()
  await waitForToast(home.page, /bought/i);
  await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 2 });  // someone's trade: ticker line, row pop
  await stub.tick({ symbol: "SNOW", capPct: 5 });                 // a coin_stats frame
  await home.setReducedMotion(true);
  const copied = await home.readClipboard();
});
```

`openHome(t, options)`: `frame` `phone` (390x844, touch) or `desktop` (1440x900); `theme`; `signedIn`;
`reducedMotion`; `storage` (localStorage before the first load: a returning visitor); `cookies`; `path`;
`stubMode` (`freeze` default); `autoTicker`. It returns `{ page, context, wallet, net, row, buyButton, quickBuy,
live, expectNoDialog, readClipboard, setReducedMotion }` and closes everything when the test ends.

Call `home.live()` before `stub.emitTrade` or `stub.tick`: the page opens its socket a few seconds after the first
row paints, and a frame sent before that is lost. On desktop the quick-buy pill appears on row hover and the row's
link covers it, so use `home.quickBuy(symbol)` rather than clicking `buyButton` directly.

`net.blocked` lists aborted non-loopback requests (the spec fails on any), `net.inert` the dev-only analytics
scripts it aborts without failing, and `net.relayed` the relay calls answered by the stub directly.

`stub.trades()` lists the trade routes the app called (`quote`, `create`, `execute`, `settle`, and `transfer` for a withdrawal); `stub.log()` every
backend call; `stub.portfolioEmpty(true)` empties the viewer's holdings until the next reset.

## Signed in

`signedIn: true` is a real session: the wallet session cookie the stub accepts, the account it answers on
`/api/social/me`, and the stub wallet registered through wallet-standard before the app loads and remembered for the
viewer. A trade raises a real `signTransaction` request with the bytes the stub's trade route built. Sign-in
messages are approved automatically (`wallet.autoApprovePersonalMessages`). On approve the stub's execute route marks
the trade confirmed and sends the viewer's trade frame on the live socket.

The viewer is `VIEWER` in `stub/board.ts`: its key is 32 bytes of `0xe2`, a public test key that holds nothing.

In agent-browser, the same viewer works by hand: set the cookies `blast_active_account=wallet`,
`__Host-blast_wallet=<VIEWER.sessionToken>` and `__Host-blast_wallet_hint=1` on `127.0.0.1:3918`. The stub wallet
itself needs `lib/wallet.ts`'s init script and binding, which only a spec has; agent-browser sessions see the
signed-in reads but cannot sign.

## Add stub data

Routes are `{ method, path, handle }` entries (`stub/route.ts`); `:name` matches one path segment. Add a read to
`stub/reads.ts` and validate the body with `checked(schema, body)` against the contract in `packages/core`, so a
stub answer that drifts from the real shape fails loudly. Seed coins live in `stub/board.ts`; add a coin at run time
with `stub.addCoin`. After changing the stub, restart it with `start.mjs --replace <pid>` and say so in the notes.

## Known gaps

- RELAY: `next dev` answers the browser's `/api/*` calls with 503 `service_unavailable` (server-side reads through
  the same relay work). Until that is fixed the harness answers such a 503 from the stub with the same method, path,
  body and cookies and lists it in `net.relayed`. `E2E_RELAY=next` turns this off.
- Bonding-curve buys and wallet withdraws build their transaction from a Sui fullnode (gRPC), which is not on
  loopback, so they stop before signing. Quick-buy specs use a graduated coin (AUG), whose trade the backend builds.
