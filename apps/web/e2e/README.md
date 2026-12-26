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
  stub/chain.ts   the stub chain: Launch objects, simulate and execute (curve buys and sells, gasless transfers)
  stub/home-read.ts  the board's live state: stats per coin, walking, frames for the socket
  stub/social.ts  session, sign-in, health
  stub/reads.ts   Home reads: home, portfolio, notifications, search, feed, following, prices
  stub/trades.ts  wallet, quote, trade create, batch, curve-buy, sponsor (withdraw) and execute, settle, transfers
  stub/fullnode.ts  the Sui node the browser calls (gRPC-web): names, balances, coins, objects, simulate, execute
  home/*.spec.ts  one file per area
  lib/orders.ts   openOrderService(): the limit and DCA service (Aftermath) answered in the spec
  trade/orders.spec.ts  the Trade page with a wallet that signs: buy, sale, limit, cancel, DCA
```

## Start the stack

The stub needs bun. Secrets are throwaway local values: `start.mjs` generates them into 0600 files outside the
repo and never prints them. Nothing in this folder reads a real credential.

```sh
cd apps/web
node e2e/stub/start.mjs --next          # stub on 4518 (walk) and next dev on 3918, wired to it
node e2e/stub/start.mjs                 # the stub alone, to join a next dev already running
node e2e/stub/start.mjs --replace <pid> # restart the stub on the same port
node e2e/stub/start.mjs --next --replace <stub pid> --replace-next <next pid>  # restart both
```

The app runs at `http://localhost:3918`, not `127.0.0.1`: Next reports any loopback host as `localhost` in a route
handler's `request.url`, and the app's relay answers 503 unless that origin is `NEXT_PUBLIC_SITE_URL`
(`packages/server/src/private/relay.ts`). next dev still binds 127.0.0.1 only.

`next dev` gets these variables from `start.mjs` (names only; values are generated or loopback):
`BLAST_BACKEND_API_ORIGIN`, `BLAST_BACKEND_HINTS_ORIGIN` (the stub), `BLAST_BACKEND_GATEWAY_SECRET`,
`BLAST_BACKEND_HINTS_GATEWAY_SECRET` (the stub's secret), `NEXT_PUBLIC_SITE_URL`, `BLAST_SOCIAL_ENABLED`,
`BLAST_TRADING_ENABLED`, `BLAST_LIVE_SCREEN_ENABLED`, `BLAST_REDIS_NAMESPACE=stub`,
`NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1` (Bridge to Sui shows; bridge specs answer its hosts with `page.route`).
State (secret files, logs, pids) goes to `E2E_STATE_DIR` (default `$TMPDIR/blast-e2e`). Point a stub at an existing
secret with `E2E_STUB_SECRET_FILE`.

The stub walks (prices move, trades happen) by default, so a person or agent looking at the dev server sees a live
board. A spec freezes it to the board's first frame and sends each frame by hand; at the end the harness puts it
back to walking. One spec file drives the stub at a time (a lock in `$TMPDIR/blast-e2e-stub.lock`; a waiting run says
so on stderr). The lock is taken in a root `before` hook with its own 10-minute timeout, so waiting for it never counts
toward a test's timeout. The file lets it go in its root `after` hook, and also on exit, SIGINT or SIGTERM, so a timed-out
or killed run never keeps it. A test that times out closes its browser context on its abort signal.

## Run

```sh
npm run test:e2e                                    # every spec, one worker
node --no-warnings --import ../../scripts/test-tsx-hooks.mjs --test --test-concurrency=1 \
  --test-timeout=180000 --experimental-strip-types e2e/home/base.spec.ts
```

`npm test` does not pick these up. Environment: `E2E_BASE_URL` (default `http://localhost:3918`), `E2E_STUB_URL`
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

`stub.trades()` lists the trade routes the app called (`quote`, `create`, `batch` for each trade of a built one, `execute`, `settle`, and `transfer` for a withdrawal); `stub.log()` every
backend call; `stub.portfolioEmpty(true)` empties the viewer's holdings until the next reset.

## Signed in

`signedIn: true` is a real session: the wallet session cookie the stub accepts, the account it answers on
`/api/social/me`, and the stub wallet registered through wallet-standard before the app loads and remembered for the
viewer. A trade raises a real `signTransaction` request with the bytes the stub's trade route built. Sign-in
messages are approved automatically (`wallet.autoApprovePersonalMessages`). On approve the stub's execute route marks
the trade confirmed and sends the viewer's trade frame on the live socket.

The viewer is `VIEWER` in `stub/board.ts`: its key is 32 bytes of `0xe2`, a public test key that holds nothing.

In agent-browser, the same viewer works by hand: set the cookies `blast_active_account=wallet`,
`__Host-blast_wallet=<VIEWER.sessionToken>` and `__Host-blast_wallet_hint=1` on `localhost:3918`. The stub wallet
itself needs `lib/wallet.ts`'s init script and binding, which only a spec has; agent-browser sessions see the
signed-in reads but cannot sign.

## Add stub data

Routes are `{ method, path, handle }` entries (`stub/route.ts`); `:name` matches one path segment. Add a read to
`stub/reads.ts` and validate the body with `checked(schema, body)` against the contract in `packages/core`, so a
stub answer that drifts from the real shape fails loudly. Seed coins live in `stub/board.ts`; add a coin at run time
with `stub.addCoin`. After changing the stub, restart it with `start.mjs --replace <pid>` and say so in the notes.

## The Sui node

The app's node is a constant (`SUI_MAINNET_GRPC_URL`), so the harness answers the browser's gRPC-web calls to
`fullnode.mainnet.sui.io` from `stub/fullnode.ts`, encoded with the SDK's own message types; the real node is never
reached. It takes binary gRPC-web and `grpc-web-text` (base64; the curve read sends it) and answers in the format
asked. Each call is listed in `home.net.fullnode` (`"StateService/GetBalance 0"`, the last number is the gRPC
status). It answers:

- `NameService/LookupName`: `pal.sui` resolves to `SUI_NAMES["pal.sui"]` (0xa1a1…); `outage.sui` (`SUI_NAME_DOWN`)
  fails as an outage does (UNAVAILABLE); any other name is not found. `ReverseLookupName`: no wallet has a name.
- `StateService/GetBalance` and `ListOwnedObjects` (coins): the viewer's wallet coins (`walletCoins` in
  `stub/trades.ts`), one coin object each; USDC sits in the address balance, as a gasless send needs. A sponsored
  withdrawal builds from these: the stub's `POST /api/presale/sponsor` (intent `withdraw`) adds the sponsor's gas,
  the wallet signs, the execute route answers a digest, and `PUT /api/social/me/transfers/:id` records it. A USDC
  withdrawal is gasless: the app builds it from `LedgerService/GetServiceInfo` (chain id) and `GetEpoch` (system
  state), and `ExecuteTransaction` lands it. `stub.trades()` lists sponsor, execute and transfer.
- `StateService/GetCoinInfo`: metadata for SUI, USDC and every board coin.
- `LedgerService/GetObject` and `BatchGetObjects`: the deployment's shared objects and each board coin's `Launch`,
  encoded with the SDK's own BCS types from the core trade fixtures (`stub/chain.ts`). A coin's launch is at
  `launchIdOf(n)`; graduated coins are `Migrated`, the rest `Live`. `GetTransaction` answers what landed.
- `TransactionExecutionService/SimulateTransaction` (built bytes only) and `ExecuteTransaction`: `stub/chain.ts`
  runs the bytes. A curve `launch::buy` or `launch::sell` moves the curve with the SDK's own preview math, emits the
  `Bought` or `Sold` event and moves the wallet; a lifecycle or slippage failure aborts as the contract does (15,
  16). `0x2::balance::send_funds` moves an address balance. Execute checks the sender's signature offline and lands
  each digest once, in its own checkpoint. Nothing else runs.

A sponsored curve trade (quick buy, buy dialog, sell) goes `POST /api/social/trades/curve-buy` (the stub rebuilds the
same kind with the SDK and wraps the sponsor's gas around it), then `POST /api/presale/sponsor/:id/execute`, then
`waitForTransaction` on the node. Use `CURVE_COIN` (MOON) from `stub/board.ts` for curve specs and AUG for a
graduated coin. The curve path needs `next dev` started by `start.mjs --next` from this version (it sets
`BLAST_NETWORK=mainnet` and `BLAST_DEPLOYMENT_FINGERPRINT`); an older `next dev` blocks the trade before it is built.

Graduated coins (AUG) buy and sell through the backend's routed trade (`stub/trades.ts`: quote, create, execute,
settle, both sides); the sale lands the viewer's own fill on the live socket, as a buy does.

The presale coin with a pool is the presale fixtures' first trading sale (Kestrel, `PRESALE_COIN` from
`stub/board.ts`). It has the sale's id and venue, and no curve or launch. A spec adds it to the top of Graduated
with `stub.addCoin({ lane: "graduated", symbol: PRESALE_COIN })`, because desktop draws only a lane's first rows. Its
row links `/presale/<id>`, and it trades on the swap like AUG.

Coin types name the ticker: `coinTypeOf(n, symbol)` is `0x<n+1>::<ticker>::<TICKER>`.

Any other method answers UNIMPLEMENTED and is listed by `GET /__e2e/fullnode`.

## Known gaps

- RELAY: should the app's relay still answer a browser `/api/*` call with 503 `service_unavailable` (a stack started
  with another site origin), the harness answers it from the stub with the same method, path, body and cookies and
  lists it in `net.relayed`. `E2E_RELAY=next` turns this off.
- Graduated coins (AUG) trade through the backend's routed trade (`stub/trades.ts`); their swap reaches no node.
- Bridge: on Home, `useBridge()` needs a mounted Privy session (`PRIVY_APP_ID`) and Privy's real SDK, which needs
  Privy's servers, so the harness checks the Bridge tab on catalog frames instead (`home/bridge.spec.ts`): the live
  panel (`BridgeLive`, its own hooks and Mayan's SDK) on `/dev/ui/frame/bridge-live*`, with a stub in place of Privy
  (`kit/catalog/BridgeLiveFrame.tsx`), and the signing, on-the-way and arrived screens on the board's demo frames.
  The page answers Mayan's hosts (quote, the swap leg, and its Base RPC for balance and gas), so Max and the ask to
  send run for real up to the wallet, which records the ask and refuses it. Nothing is ever sent, so Mayan's live
  status after a send stays todo and is checked on dev.blast.fun with real Privy.
- A routed curve buy (paying with a coin other than SUI, `quote_id`) answers 400.

The header refresh specs run against the standard stub stack. Set `E2E_HEADER_SIGN_IN=1`
for both the stack and the test command to include sign-in, sign-out and switches between
two accounts. This loopback stack substitutes a fixture for the external Privy SDK. The
existing Sui Wallet Standard signer and the local session endpoints still handle the Sui
wallet sign-in and sign-out.
