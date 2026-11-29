# Bridge in with Mayan: plan

Status: approved by Jose 2026-11-26 (`mayan-bridge-in-proposal.md`). The
bridge and token picker are both behind the bridge flag in PR #116.

Update 2026-11-28: the card prices and sends Fast MCTP, MCTP and Blink routes
from these chains to Sui, the same wherever Bridge is on. Jose approved this
"Mayan's way". Production keeps Bridge off. See [Routes](#routes). The 2026-11-26
findings below were made with Blink only.

## Goal

A person on Base, Ethereum, Arbitrum, Optimism, Polygon or Solana holds ETH,
POL, SOL, USDC, BONK or another token Mayan can route. They open Deposit in Blast, pick the chain and
token, type an amount, connect their wallet, sign once (twice for an ERC-20
that needs approval) and soon after SUI or USDC is in their Blast wallet. The
card is Blast's own UI on `@mayanfinance/swap-sdk`; nothing is framed or loaded
from Mayan's CDN. The recipient is always the signed-in person's Blast Sui
address and cannot be typed.

Success: a $2 Base ETH → SUI and a $2 Solana SOL → SUI bridge arrive in a Blast
wallet from the deployed site, the balance updates without a reload, and the
card passes the trader-arcade check in every state.

## What was proven (2026-11-26, scratch scripts, no wallets, no funds)

SDK `@mayanfinance/swap-sdk@16.1.0` (published 2026-11-24, `getSdkVersion()`
= `16_1_0`). Scripts and the scratch Next app are outside the repo.

| Route | Result | Quote time |
| --- | --- | --- |
| Base ETH → SUI | BLINK, 0.01 ETH → 25.23 SUI, min 24.70, auto slippage 2.07%, Mayan ETA 10 s | 0.3–1.3 s |
| Base USDC → SUI | BLINK, 20 USDC → 29.85 SUI | 0.4 s |
| Base ETH → Sui USDC | BLINK, 0.01 ETH → 16.89 USDC | 0.3 s |
| Base USDC → Sui USDC | BLINK, 20 → 19.98 USDC (9 bps); the fee is mostly fixed, about 31 bps at $5 and 3.5 bps at $100 | 0.1 s |
| Solana SOL → SUI | BLINK, 0.2 SOL → 21.15 SUI, Mayan ETA 1 s | 0.4 s |
| Solana BONK → SUI | BLINK | 0.5–0.8 s |
| Arbitrum ETH → SUI | BLINK | 0.5–0.8 s |
| Ethereum ETH → SUI | BLINK | 0.6–0.8 s |
| BSC (BNB, USDT, USDC) → Sui | `ROUTE_NOT_FOUND: invalid src_chain` | — |
| Base ETH, $1 | BLINK, works | 0.6 s |
| Base USDC 1,000 → SUI | BLINK refuses: `AMOUNT_TOO_LARGE`, `data.maxAmountIn` 300 (about 300 USDC, 0.17 ETH, 4.2 SOL). FAST_MCTP quotes it: 1,493 SUI, ETA 35 s | — |

- **BSC is out of v1.** BSC works as a source toward Base and Solana (SWIFT)
  but no route reaches Sui today, although `/v3/chains` lists BSC as active.
- **BLINK alone** (every other route off). The SDK's defaults also allow WH, SWIFT, MCTP and Shuttle.
  Quotes with `{ blink: true }` and every other route `false` worked for Base
  USDC, Arbitrum ETH, Ethereum ETH and Solana BONK. `decodeBlinkQuote(quote.blinkQuote)`
  exposes `orderParams.recipient` (the Sui address) and `orderParams.refundAddress`
  (the source wallet). A bound order expires about 30 minutes after the quote
  (`expiresAt`; `isBlinkQuoteExpired`).
- A BLINK quote is swappable only when fetched with `destinationAddress` and
  `swapperAddress`. Bound and unbound quotes returned the same price.
- Transaction building, unsigned: `getSwapFromEvmTxPayload` built the Base ETH
  deposit (to the Blink escrow, `value` = amount, no approval) and the Base USDC
  deposit (needs an ERC-20 approval). `createSwapFromSolanaInstructions` built
  SOL → SUI for a funded public address (10 instructions, 3 lookup tables); for
  an empty address it refuses with "swap would fail on-chain".
- Browser: a scratch app on the web app's exact versions (Next 16.4.6
  Turbopack, React 19.3.0, `@mysten/sui` 3.0.1, viem 2.57.4) built, type
  checked, and in headless Chromium fetched a Base → Sui quote and built the
  transaction. CORS is open on `price-api`, `blink-api`, `explorer-api`.
- Dependencies: the SDK depends (not peer) on `@mysten/sui@^2.17`, `ethers@6`,
  `@solana/web3.js@1`. npm nests `@mysten/sui@2.39.1` under the SDK beside the
  app's 3.0.1; nothing crosses between them because Sui is only the
  destination. The SDK imports Node's `buffer`; Turbopack resolved it with no
  config. Lazy chunks about 280 KB gzip (SDK 114 KB, ethers 140 KB, rest 27 KB).
- Status and history: `explorer-api.mayan.finance/v3/swap/trx/{sourceTxHash}`
  returns `clientStatus` (`INPROGRESS`, `COMPLETED`, `REFUNDED`) and `toAmount`.
  `/v3/swaps?trader={sui address}&limit=N` lists the swaps an address sent or
  received; the card keeps those with `destChain` 21 (Sui) and `destAddress`
  equal to the Blast address. `destAddress=` refuses a Sui address
  (checked 2026-11-26). History needs no Blast server.

## Where the card lives

Jose, 2026-11-26: its own **Bridge** button, beside Deposit and Withdraw.

- Order everywhere (Jose, 2026-11-26): Deposit, Withdraw, Bridge. Deposit
  stays primary; Bridge is a secondary button with an arrow-into-wallet icon,
  label "Bridge".
- Places, all opening the coin sheet on the new `bridge` screen through a
  new shell action `openBridge` (`firstScreen("bridge")` in `coin-model.ts`):
  - Portfolio header on desktop (`PortfolioView.tsx` `actsD`) and the
    "Funding" row on phones (`actsM`), plus the loading skeleton
    (`PortfolioLoading.tsx`) so the row does not jump.
  - Settings wallet card (`WalletCard.tsx`, `onBridge`).
  - A coin's screen in the sheet (`CoinSheet.tsx` `quietActs`), beside
    Deposit and Withdraw.
  - The Fund screen (`depositScreen(true)`, opened by `openFund`): today it is
    the address plus a Withdraw button. It becomes the address, then
    Withdraw, then Bridge, so Fund offers all three ways.
- Deposit stays as it is: address, QR, "Send coins on the Sui network only."
  That note is right for Deposit, because Deposit is only for coins already on
  Sui. No bridge row inside Deposit.
- `bridge` is a new `CoinScreen` kind (`parseCoinScreen`, `SCREEN_LABEL`
  "Bridge to Sui"), so it survives the OAuth restore like the others. Back
  from the screen closes the sheet when it was opened by the Bridge button.
- With the flag off, no Bridge button anywhere.
- Check the phone row with three large buttons at 320 px wide; if labels
  wrap, the phone row uses icon-over-label buttons for all three.

## Source tokens

Each chain starts with its native coin and canonical USDC. The picker loads
Mayan's verified ERC-20, SPL or Token-2022 catalog for the selected chain and
searches by name, symbol or address. It opens over the bridge as a centered
desktop dialog and a bottom sheet on phones. Selecting a token still requires a
route for the amount and destination. A route may swap on the source chain; the
SDK chooses the approval spender.

## Card layout and states

From the top, only what a deposit needs (redesigned 2026-11-28). Loading,
errors and wallet changes use places that are already there, so nothing is added
or moved as they come and go. A narrow phone or a long recent-bridge list can
make the card taller.

1. **From**: the box header holds the chain menu and, once a source wallet is
   connected, the [wallet menu](#wallet-flow-privy). The wallet chip shows the
   short address, or its last four on a narrow phone. Then the amount with the
   token picker, the balance, and 25%, 50%, 75% and Max. The shortcuts are
   always shown, disabled until there is a balance, and keep gas back for native
   tokens. The balance is short and never rounded up ("9.3M", "25,416.1"); Max
   fills the exact amount. If the balance read fails, "Try again" takes the
   shortcuts' place.
2. **To**: "You get on Sui", the amount, SUI or USDC, and "Your Blast wallet"
   with the shortened address through `CopyAddress`. Never an input.
3. **Fee and Arrives**: both rows are always laid out, with "—" until there is a
   quote. Arrives is Mayan's `etaSeconds` ("About 35 s"). Slippage is Mayan's
   auto value, folded into the receive amount.
4. **One message line**, in a space kept for it. It shows one thing at a time,
   in this order: an error, the wallet step, a send that may have gone out, a
   note, then the receive amount ("At least 19.98 USDC." or "About 19.98 USDC."). Errors and
   "Not enough …" are red; "Not enough …" is announced politely, because it comes
   and goes while the person types. A held send's warning keeps the line when a
   price or balance read fails too. Errors with a diagnostic code or reference
   show it in muted text for support.
5. **One button**, always in the same place: Sign in, Connect wallet, Switch to
   a chain, Approve and Bridge are its main labels. When it cannot act it stays,
   disabled but focusable. While something is loading, it shows the spinner.
   After a failed send it reads "Try again": that press only clears the error, so
   the press that sends has the money sentence above it. A new amount, coin or
   wallet clears the error too. A chain the wallet reports in the middle of a
   step changes the button only when the step ends.
6. **Last line**: "Powered by Mayan" until there is a recent bridge. Then the
   newest of the last 5 from the explorer for the Blast address, with the rest
   behind "+N more". Long names and amounts wrap inside the row. A narrow phone drops
   the row's logo and shows "+N". Read on open, and again for a short time after a send the
   explorer has yet to list
   ([Pending state](#pending-state-across-reloads)).

Bridge opens with Sui as the destination. On dev, the direction button keeps the selected chain and makes Sui the source. Every transfer pairs Sui with one other chain. The reverse direction uses Blast gas sponsorship and asks the destination wallet to sign the transfer terms before the Sui wallet signs the transaction.

| State | Shown |
| --- | --- |
| Signed out | Inputs live (unbound quotes are public); button "Sign in" |
| No source wallet | Unbound preview quote; button "Connect wallet" |
| Wrong network (EVM) | Button "Switch to {chain}" (`switchChain`) |
| Quoting | Skeleton amount, spinner in the button ("Getting a price"); previous numbers dimmed |
| Quote error | `ROUTE_NOT_FOUND` → "No route for ARB. Try USDC." (for USDC, "Try another chain."); network or server errors → "Couldn’t get a price." after backoff; a 429 → the same line at once, and the button becomes "Try again". After a refusal Bridge stays disabled, with no spinner |
| Too large or small | `AMOUNT_TOO_LARGE` → "Maximum is 300 USDC." (Mayan's `maxAmountIn`); `AMOUNT_TOO_SMALL` → "Minimum is …"; `BRIDGE_LIMIT_EXCEEDED` or `ALLOWANCE_TOO_LOW` → "Max right now: 75.94 ETH." when Mayan's message gives a number, else "Try a smaller amount."; the button stays disabled |
| SDK outdated | `fetchQuote` code 9999 "Swap SDK is outdated!" or `SDK_VERSION_TOO_OLD` → "Paused. You can still deposit on Sui."; the inputs lock, the wallet menu stays open so a wallet can be disconnected; logs an error so we upgrade |
| Insufficient balance | "Not enough {symbol}." (native includes source gas) |
| Approval needed | "Approve {symbol}" (approve tx), then "Bridge" |
| Signing | Spinner in the button; the line says "Confirm in your wallet." |
| Rate changed | The fresh quote at click is below the shown minimum: show new numbers, button "Bridge at new rate" |
| Wallet or chain changed | Source account or chain changes after binding: drop the bound quote, re-quote |
| Blast session changed | Sign-out or account switch: close the card's quote and pending state, return to Deposit |
| Send with no clear answer (EVM) | "Maybe sent. Check {chain}, cancel what’s pending." with the button "I checked, start over" ([send guard](#wallet-flow-privy)). No new price is asked while it holds |
| Send failed | "Didn’t start. Check your wallet first." with the button "Try again" |
| Pending Solana send | "Last Solana send is pending." with "View on Solana"; button "Check Solana transfer" |
| On the way | Row "On the way · ≈ {amount}", "View on Mayan" |
| Arrived | Row turns "Arrived · 25.2 SUI"; balances refresh; one quiet toast |
| Refunded | MCTP and Fast MCTP: "Refunded as USDC to Blast". Blink: "Refunded to your wallet" (the row's title names the chain). Both with the explorer link |
| History read failed | "Try again" on the last line |
| Wallet rejected | Back to the Bridge button, no error banner |

## Wallet flow (Privy)

People sign in to Blast with X or Google; their Blast Sui wallet is Privy's
embedded wallet. The source wallet is a separate external one. **Nothing in
`apps/web/src` connects an external EVM or Solana wallet for a signed-in person
today**, so this is new. Before writing code, verify in
`node_modules/@privy-io/react-auth` 3.52:

- the connect-only hook (`useConnectWallet` or its 3.x name) does not link the
  wallet to the account and does not change `user.wallet`
  (`SocialSession.tsx:45` passes `privy.user?.wallet` to `useRestorePrivyWallet`);
- the option that opens only EVM or only Solana wallets;
- `useWallets` (EVM) and `@privy-io/react-auth/solana` `useWallets` /
  `useSignTransaction`, and the signer's byte format;
- `supportedChains` must include Base, Arbitrum and Ethereum for `switchChain`.

**Verified in `node_modules` (Privy 3.52.0, 2026-11-26):**

- `usePrivy().connectWallet({ walletChainType, walletList? })` (also
  `useConnectWallet`) opens the connect-only screen. That screen has no SIWE
  and no link step; `linkWallet` is the separate SIWE link flow. `user.wallet`
  comes from linked accounts, so connect-only leaves it unchanged.
- The chain filter is `walletChainType: "ethereum-only" | "solana-only" |
  "ethereum-and-solana"`.
- EVM `useWallets()` gives `ConnectedWallet` with `address`, `chainId`
  (`"eip155:8453"`), `switchChain(0x… | number)` and
  `getEthereumProvider(): Promise<EIP1193Provider>`.
- `@privy-io/react-auth/solana` `useWallets()` gives `{ ready, wallets }`;
  `useSignTransaction().signTransaction({ transaction: Uint8Array, wallet })`
  returns `{ signedTransaction: Uint8Array }`. So `sign` serializes the
  web3.js transaction to bytes and deserializes the signed bytes.
- No `supportedChains` is set in our config, so Privy uses
  `DEFAULT_SUPPORTED_CHAINS` from `@privy-io/js-sdk-core`, which includes
  Ethereum (1), Arbitrum One (42161) and Base (8453). No config change.
- `PrivySessionProvider` wraps every page while `PRIVY_APP_ID` is set, for
  both Privy and Slush Blast accounts; the bridge shows only when
  `usePrivySessionMounted()` is true.

The wallet list: `PrivyAuthProvider` with `deferWalletPicker` lists only
detected wallets until `usePreparePrivyWalletPicker(true)` runs, which today
happens only for signed-out people (`SignIn.tsx:271, 325`). The bridge screen
calls it while open so WalletConnect QR and Coinbase show.

**Changing the source wallet (2026-11-28).** Only the non-Sui wallet changes;
the Blast wallet that receives never does. EVM and Solana are picked apart. The
wallet menu switches between connected wallets, connects another, or
disconnects the current one. Privy's embedded wallets are never listed. On EVM
the newest connection pays until the person picks one, and the pick is kept in
this browser (`blast:bridge-wallet:<kind>`). The wallet chosen in Privy's picker
is the one that pays (`useConnectWallet`'s `onSuccess`). A pick or a disconnect made in
another tab applies to an open card too. Privy marks
`disconnect()` experimental and says some wallets, MetaMask and Phantom among
them, ignore it
([connecting external wallets](https://docs.privy.io/wallets/connectors/usage/connecting-external-wallets.md),
and its type docs). So Bridge itself stops using a disconnected wallet until the
person connects it again.

**EVM send guard (our check; Mayan's docs and SDK say nothing on this).** An EVM
wallet signs and sends in one step, and can send a transaction yet answer with
an error, or never answer. A second press could then bridge twice. So:

- the card records the send in this browser before it asks the wallet
  (`eth_sendTransaction`);
- a transaction hash, or the person's "no" in the wallet (EIP-1193 code 4001, or
  "user rejected" and the like), clears the record;
- anything else keeps it, across reopens and tabs, until the person presses "I
  checked, start over". That clears the displayed record and the amount. If a newer
  record has appeared in another tab, it stays held. The warning asks the person
  to cancel any pending request in the wallet before starting over;
- one browser lock per wallet (Web Locks) stops two tabs asking at once. If the
  lock is busy, the card asks the person to close other Bridge tabs and reload.
  If Web Locks are unavailable, the card asks them to check pending sends before
  trying another browser;
- approvals are not held: a second approval moves no coins and costs only gas.

Checking a pending Solana send has a 60-second deadline (our limit). Closing
the sheet or reaching the deadline stops the read. The saved signature remains
available for the next check.

Solana has its own guard, because a signed transaction can be checked on chain
until its blockhash expires.

- **EVM:** the SDK builds the request with `getSwapFromEvmTxPayload(..., {
  evmProvider })` on Mayan's RPC for that chain; the wallet sends it through its
  EIP-1193 provider (viem wallet client). Approvals use `getEvmSwapApproveTxs`
  only. No permits in v1: `Erc20Permit` is `{v, r, s}`, which smart-contract
  wallets (Coinbase Smart Wallet, Base Account) cannot produce. Never set
  `allowBlinkEvmDirectTransfer`. After an approval confirms, re-quote and run
  `isEvmSwapAllowanceEnough` on the fresh quote before the deposit (slow
  Ethereum approvals can outlive the price).
- **Solana:** `swapFromSolana(quote, swapper, dest, null, sign, connection,
  ...)`. Always pass our `Connection` (on Mayan's
  Solana RPC); without it the SDK falls back to `rpc.ankr.com`. `sign` serializes the SDK's web3.js
  transaction, has Privy sign the bytes, and deserializes it.
  Our signer callback records the signature at once so the pending row
  exists even if sending is slow.
- **Recipient and refund guard** (Blink; see [Routes](#routes) for the MCTP
  routes): one synchronous check before any wallet
  call. A quote without a Blink order (`hasBlinkQuoteHash`) is refused, and `decodeBlinkQuote(quote.blinkQuote).orderParams.recipient` equals the
  Blast address and `refundAddress` equals the connected source wallet
  (`sameBlinkAddress`). The SDK's own `resolveBlinkOrder` checks the order
  against the quote; ours checks it against the Blast session, which the SDK
  cannot know.
- `destinationAddress` comes only from the sheet's `wallet.address` (Blast
  session). That works for both Blast account kinds: a Privy account (its
  embedded Sui wallet, created on first use in `CoinsHost.tsx`) and a Sui
  wallet account such as Slush (`wallet.signer` is not `"privy"`). The bridge
  never signs on Sui, so the Sui signer kind does not matter; wait for
  `wallet.address` to be non-null (Privy may still be creating it). Slush is
  Sui-only, so it is never the source wallet; the source is always an EVM or
  Solana wallet connected through Privy. Tests and the live check cover a
  Privy account and a Slush account.

## Dependencies and loading

- Add `@mayanfinance/swap-sdk` exact `16.1.0`, `ethers@^6`,
  `@solana/web3.js@^1` to `apps/web` (our code constructs `JsonRpcProvider`,
  `Connection`, `VersionedTransaction`; same ranges as the SDK so npm dedupes).
- Supply chain: 16.1.0 was published two days before this plan and handles
  user funds. Before the flag goes on, read the diff from the previous minor
  (`npm diff`), and keep the lockfile integrity hashes. Upgrades are explicit
  PRs; an "outdated" refusal (9999 or `SDK_VERSION_TOO_OLD`) is the signal to make one.
- The `bridge` screen body is a `React.lazy` boundary; nothing from these
  packages enters any route's first-load JS. Compare the build route table
  before and after.

## Configuration

Read on the server (`lib/web-config.ts`) and passed to the client as a
boolean:

- `NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1` shows the Bridge buttons off production
  (ship dark). Production keeps them off ([Routes](#routes)).
- RPCs: Mayan's own, `https://front-rpc.mayan.finance/<chain>`, the one its
  widget uses when `rpcs` is not set (read in the widget 1.8.0 bundle on
  2026-11-26; open CORS, no key). Jose's ruling 2026-11-26: no custom RPCs and
  no RPC variables, so every chain is always shown. Mayan's docs differ: they
  ask for `options.evmProvider` on your own RPC and never mention this one
  ([Where we differ](#where-we-differ-from-mayans-docs)).
- Chains: Base, Ethereum, Arbitrum, Optimism, Polygon and Solana. Each has a
  route to Sui (checked against live quotes 2026-11-26). On that day Unichain,
  Linea, Avalanche and Monad quoted only FAST_MCTP; they are not listed. BSC has
  no route.
- Referrer fee: **0%, Jose's ruling 2026-11-26.** v1 sends no referrer and has
  no fee setting. If a fee is wanted later, Mayan's `ChainReferrers` needs an
  `evm` address (Base, Ethereum, Arbitrum, Optimism, Polygon sources) and a `solana` address,
  passed identically to `fetchQuote` (`QuoteOptions.referrers`, without
  `referrerBps`) and to the swap call.

## Content Security Policy

CSP is built per request in two places: `apps/web/src/proxy.ts` and
`apps/web/src/lib/web-security/partner-response.ts`, both through
`securityHeaders` in `browser-policy.ts`. Add a `bridgeConnectSources`
input beside `presaleConnectSources`, set in both, only while the flag is on:

- `https://price-api.mayan.finance` (quotes, token lists)
- `https://blink-api.mayan.finance` (BLINK orders, Solana instructions)
- `https://explorer-api.mayan.finance` (status, history, Jito submit)
- `https://front-rpc.mayan.finance` (balances, gas, the Solana send)
- Exactly the further hosts the SDK reaches on our paths, captured from a
  browser run of EVM ETH, EVM USDC and Solana SOL. No wildcards.

Chain and pinned coin logos are local files in `public/blast-ui/`. The picker
loads other tokens' logos over HTTPS, which `img-src` already allows.
Test both builders, flag on and off, in `web-security.test.ts`.

## Quotes and the Scale rule

- Quotes go from the browser to Mayan through the SDK. No Blast route.
- TanStack Query, key `[from chain, token, amountIn64, to token, swapper,
  destination]`. Debounce 400 ms after typing. **No interval refresh**: each
  bound quote creates an order at Mayan. Re-quote when the input changes, when
  the screen becomes visible again after 60 s, and once at click.
- `fetchQuote` takes no `AbortSignal` and is a POST: stale responses are
  ignored by key, not cancelled, and count in the RPS figures. Network and
  server errors retry with backoff; a 429 is never retried (see
  [Routes](#routes)).
- At click: fresh bound quote; run the guard, which refuses an expired quote;
  compare with the shown minimum; then sign.
- Source balance: one RPC read per (wallet, chain, token) change and after a
  submit. Not polled.
- Status: poll `swap/trx/{hash}` every 2 s (Mayan's docs) while pending and visible; stop on
  `COMPLETED` or `REFUNDED`; after 30 min stop and show "Still going. Check
  Mayan."
- On `COMPLETED`: `useBalancesContext().changed()` (`coins/balances.tsx`),
  which invalidates the wallet, portfolio, presales and transactions reads
  through `invalidateAfter`. These four reads are the only Blast-origin
  requests this feature adds, once per completed bridge.

PR line (to be filled with measured values):

| Path | Per active card | 10,000 visible tabs, 1% typing | All 10,000 typing |
| --- | --- | --- | --- |
| Blast origin | 0; 4 reads per completed bridge | ~0 rps | ~0 rps |
| price-api.mayan.finance | ≤ 2.5 rps while typing (debounced), 0 at rest | ≤ 250 rps bursts, ~0 at rest | unmeasured |
| explorer-api (status and history) | 0.5 rps per pending bridge, plus 0.2 rps for up to a minute while this tab waits for a recently submitted hash to be indexed, or after an EVM send with no clear answer (calculated) | bridges in flight × 0.5, plus 0.2 per tab waiting for the index | one pending bridge per tab: ≤ 5,000 rps of status and 2,000 rps of history, from the users' own IPs |
| Source RPC (Mayan's `front-rpc`) | balance reads per input change; Solana send + SDK retries (`submitTransactionWithRetry`) per bridge | per committed action | — |

Mayan's rate limits are per IP and their size is unmeasured. Their docs
recommend starting without an API key and asking for one on rate limits, so we
send none.

## Pending state across reloads

The explorer is the record. In memory, the card keeps the just-signed source
hash (from our Solana signer callback or the EVM send) until `/v3/swaps?trader=`
lists it, so the pending row shows at once. For a reload before indexing, the
tab keeps only submitted hashes and timestamps in account-scoped session
storage. While the tab is visible it checks history every five seconds until
Mayan lists those hashes or one minute has passed since submission. Mayan
supplies all amounts and status.

A held EVM send has no hash to wait for. The card then reads history every five
seconds for one minute after the wallet was asked: at most 12 reads, 0.2 per
second per such tab (calculated).

This rule holds for Mayan because the explorer finds every order by its Sui
destination address, which is always the Blast address: an EVM hash lost to a
reload during a wallet hand-off still shows up. A Blast-run CCTP route would
need one narrow record instead (its burns are minted only once Blast hears the
hash); Jose ruled on 2026-11-26 that Blast does not run its own CCTP, so no
such record exists.

Activity gap: Mayan bridges are not in Blast's transaction log, so the
Activity list does not show them. Release 1 accepts this; the card's recent
bridges and the arrival toast cover it.

## USDC and Circle

Mayan carries every bridge, USDC included (Jose, 2026-11-26). Blast does not
run its own CCTP: its Sui relayer was deleted and only minted CCTP V1, so it
is not ready to come back. The server-side CCTP code stays untouched and
unlinked. When From is USDC, To defaults to USDC (the person can still pick
SUI). Large USDC amounts reach Circle CCTP V2 through Mayan's FAST_MCTP.

## Routes

Jose, 2026-11-28: "Yes, follow the Mayan way, please." The card works the same
wherever Bridge is on.

- **One request.** `fetchQuote` with `blink`, `fastMctp`, `mctp` and
  `fullList`; every other route is `false`.
- **Three routes (our limit, not Mayan's).** Mayan's SDK asks every route unless
  told not to. We ask Fast MCTP, MCTP and Blink. Reason: these are the routes
  whose quote fields the card checks. For MCTP and Fast MCTP the spender, the
  recipient and the refund wallet follow one rule each; a Blink order is read in
  full. SWIFT, Wormhole, Shuttle and mono-chain are off. In
  the 2026-11-28 checks of why pairs had no route, none of 8 inputs was offered
  SWIFT, Wormhole or Shuttle.
- **Our order, not Mayan's.** The card takes the first quote that passes its
  check: Fast MCTP, then MCTP, then Blink. Mayan's docs say its default answer
  lists the quickest first and then the best return, and the README quickstart
  takes the first. Our choice can differ from that. In the four recorded answers,
  our pick was the first quote. Why this order:
  - Fast MCTP before MCTP: in live quotes on 2026-11-28 ($1 and $5 of Base USDC,
    0.01 Base ETH) it gave more, and said about 35 s against 20 minutes from
    Base. MCTP said 15 minutes from Ethereum and 60 s from Solana. At $100,000
    of USDC, MCTP gave about 0.01% more, which we judge not worth the wait.
  - Blink last: it quoted on 2026-11-26 but gave no quote in the 2026-11-28
    runs (172 coins, then 72 quotes), so this card's Blink send has no live
    test. On an EVM swap the card also cannot check what the deposit locks (see
    below).
- **What we check (ours).** The quote that comes back matches what we asked:
  chains, source coin and amount, coin on Sui, no referrer, no gas drop, not
  gasless, a minimum no higher than the estimate, and slippage of at most 500 bps
  (the most Mayan's price API documents for `slippageBps`). For MCTP and Fast
  MCTP, also:
  - the quote's `bridgeFee` is 0. On EVM the SDK can take it in the source
    chain's own coin, and the Fee row leaves it out;
  - for an auction order, the coin ID the SDK signs is the chosen coin's: MCTP
    signs `toToken.verifiedAddress` (the coin's metadata object on Sui), Fast
    MCTP signs `toToken.currencyId`. Neither is `toToken.contract`, so the card
    pins both IDs for SUI and USDC (read from Sui mainnet, 2026-11-28). SDK
    16.1.0;
  - at least 60 seconds are left before the quote's deadline (a Blink order:
    before its `expiresAt`);
  - what the SDK signs covers the quote's minimum and the minimum on screen,
    counted in whole atoms and cut as the SDK cuts them. An auction order signs
    `minAmountOut` to at most eight places, so a SUI minimum loses its ninth.
    For an auction order, the quote's decimals for the coin must also be the
    coin's own. Without an auction the coin on Sui must be USDC. The estimated
    receipt is the lower of Mayan's quoted payout and the amount bridged (or the
    signed floor of the source-chain swap) after signed fees and the quoted
    protocol fee. The actual protocol fee can change before redemption.
    This follows SDK 16.1.0's code; check it again on each upgrade;
  - on EVM, the SDK's transaction goes to Mayan's Forwarder contract.

  The check runs on a fresh quote at each press, and again after the allowance
  and price reads, right before the send. Before an approval or a send, the card
  also stops if it has closed or another wallet is now connected. "Closed" starts
  when the sheet starts closing, not when its close motion ends: no new wallet
  request goes out for that press, even if the sheet is opened again.

  Known limit: this refuses the MCTP backup for a native coin into USDC on the
  five EVM chains. In two samples its shown minimum was about 0.001 USDC above
  the signed one: the gap equals 0.5% of the redeem fee. In 72 live quotes on
  2026-11-28 (about $0.90, $20 and $5,000 on all 24 pairs), Fast MCTP was
  offered, passed and was picked every time, and every EVM transaction went to
  the Forwarder.

  The destination we give the SDK is the signed-in Blast Sui address.
- **How we send: Mayan's way.** The SDK builds the transaction
  (`getEvmSwapApproveTxs`, `getSwapFromEvmTxPayload`, `swapFromSolana`).
  Approvals are signed as the SDK returns them, one receipt at a time: an old
  Ethereum USDT allowance takes two. No permits.
- **What the card reads of that transaction.** Very little:
  - MCTP and Fast MCTP: the card checks quote fields and the recipient, then
    sends the SDK's transaction unread, with one exception. On EVM it must go to
    Mayan's Forwarder.
  - Blink: the card reads the whole order, but not the transaction the SDK builds
    from it, and does not check where that transaction goes. The SDK does. The
    "Blink" section of its 16.1.0 README says it checks the order hash, the
    amounts, the recipient, the refund address and the referrers against the
    quote and the swap inputs, and every contract it touches against a
    guardian-signed Blink contract manifest, before it builds the deposit. EVM
    Blink deposits do not go through the Forwarder. On an EVM swap, the swap
    data, the coin locked and the least amount locked come from a second Mayan
    reply; in 16.1.0's code the SDK checks the swap router against that contract
    list. The card checks none of these itself.
  - Solana, every route: the card reads only the blockhash and the signature, to
    track a pending send.
- **Refunds.** Blink refunds the source wallet. Auction orders refund USDC
  to the Blast wallet on Sui after fees. Direct transfers have no refund order.
  Recent bridges names the wallet for each refund.
- **The card.** The line above the button shows "At least {min}." for a minimum
  or "About {amount}." for a direct USDC estimate. Eligible routes add
  "Refund: USDC to Blast, minus fee." or for Blink, "Refund: {chain} wallet."
  Fee adds Mayan's relayer fee, protocol fee and Circle fee, and shows "—" if
  one is missing (a Blink order states one fee). There is no Route row.
  A quote with no ETA shows "—". A history reply with no list is an error with
  "Try again"; only an empty list means no bridges.
- **Errors.** No route: "No route for ARB. Try USDC." (for USDC, "Try another
  chain."). Too large (`ALLOWANCE_TOO_LOW` too): "Max right now: 75.94 ETH."
  when Mayan's message gives a number, else "Try a smaller amount."
- **Retries.** Only network and server errors, never a 429. The SDK drops the
  HTTP status, so this reads its error shapes in 16.1.0: every refusal has a
  `data` key and Mayan's own 5xx answer has none. Check it again on each SDK
  upgrade; the card tests run the real SDK against a local price API.
- **Loss check (Jose, 2026-11-28).** At the send press the card compares the
  dollars sent with the minimum received, in Blast's own prices. Up to 3%: one
  press. Above 3%: a pop-up names the loss and a second press sends. Nothing is
  blocked. When only the fixed fee puts it above 3%, it says "Send more". A
  price that is missing or more than 120 seconds old also opens the pop-up
  ("Loss unknown"). A receipt estimate with a variable protocol fee also needs
  a second press. Blast has no price for POL or most tokens, so those always
  ask. So does a price read with no answer after 5 seconds (our limit, so a
  press never hangs). Known limit: ETH and SOL are priced from their wrapped
  coins on Sui, so a wrapped coin trading away from the real one skews the
  figure.
- **Requests.** Mayan: one POST per settled amount, at most 2.5 per second for
  a card being typed in; at 10,000 visible tabs with 1% typing, 250 per second
  (calculated). Each POST asks three routes; how Mayan counts that is
  unmeasured. Blast: at most one batched price read per send press, reused for
  10 seconds, with no polling. Per send, only the SDK's chain reads
  (unmeasured). Status polling follows Mayan's docs: every 2 s per pending
  bridge, so 0.5 rps (calculated). We send no API key: Mayan recommends
  starting without one and asking when rate limits are hit.
- **Production is off (our hold).** `lib/web-config.ts` keeps Bridge off when
  the deployment is production, even with the flag set. Before it goes on: one
  small real bridge per call shape, signed by Jose, then a code change that
  lifts the hold. Jose kept Blink on 2026-11-28. It gave no quote that day, so
  whether production can open without a real Blink send is still to be decided.

### Where we differ from Mayan's docs

Checked against all of `docs.mayan.finance/llms-full.txt` on 2026-11-28. Each
item here is our choice, not Mayan's rule.

- **RPC.** The SDK's pages ask for your own RPC for `options.evmProvider`, and
  none mentions `front-rpc.mayan.finance`, so it has no documented limit or
  promise. We use it under Jose's rulings: 2026-11-26, and again on 2026-11-28
  with this gap named. Integrating itself needs no approval or API key: Mayan's technical
  FAQ says there is no whitelist, and a key only lifts the per-IP rate limit.
- **Blink.** `docs.mayan.finance` does not mention it. The README shipped with
  SDK 16.1.0 does, in a "Blink" section: Blink is offered by default; a quote can
  be sent only if it was fetched with the destination and refund addresses; it
  expires 30 minutes after it is issued; and EVM deposits do not go through the
  Forwarder. What this page says about Blink comes from that README, the SDK's
  code and live quotes.
- **Gas for Max.** Max keeps a fixed amount of the native coin per chain,
  because it runs before there is a transaction to estimate. Their docs offer
  `estimateQuoteRequiredGasAprox2`, which needs the quote and the built payload.
- **Chains.** The picker uses eleven peers with live quotes in both directions
  against Sui on 2026-11-29. Mayan says to skip chains that `/v3/chains` marks
  inactive. The card uses its verified list and reports missing routes at the quote.
- **Explorer link.** "View on Mayan" opens Mayan's page for the swap, built from
  the source hash. Their docs say to use `txs[].scannerUrl`, which links each
  transaction on its chain's explorer.
- **Refunds.** The sentence names the refund fee but not its amount. The quote
  carries it (`clientRelayerFeeRefund`). A refunded row names USDC, not the
  amount: their docs name no explorer field for it, and refunded swaps read from
  `/v3/swaps` on 2026-11-28 carried the refund's transaction hash and fee, and no
  refunded amount.
- **Watching.** We stop polling a swap after 30 minutes and point to Mayan.

## Tests

Node test runner (`npm test -w apps/web`), as the coin sheet tests do:

- `bridge-model.test.ts` (pure): amount → `amountIn64`; Max keeps each native coin's gas reserve; quote → rows; `clientStatus` → row state; button label for
  every state above.
- Guard: refuse a route outside the three, a quote that is not what was asked,
  a minimum the signed amounts do not cover, a recipient other than the Blast
  address, an expired quote and, for Blink, a missing order or a refund address
  other than the source wallet; each before any wallet call.
- `BridgeForm.dom.test.tsx` with a fake SDK module and fake wallets: every
  state in the table; paused on 9999 (the model tests also cover
  `SDK_VERSION_TOO_OLD`); wallet rejection; rate changed; allowance
  re-check after approval on a fresh quote; wallet/chain change drops the bound
  quote; arrival calls `changed()` once; a held EVM send survives a reopen and
  stops a second send until "I checked, start over"; a closing sheet takes no
  press; a press after a failed send only clears the error.
- `mayan-sdk.test.ts`, the real SDK against a local price API: what leaves the
  wallet, and the send guard (a hash or the person's "no" frees the next send;
  any other answer holds it; no storage means no wallet call).
- `coin-model.test.ts`: `bridge` parses and restores.
- `web-security.test.ts`: Mayan origins in both CSP builders, only with the
  flag on.
- Build: no Mayan, ethers or `@solana/web3.js` code in any route's first-load
  JS; only the Bridge buttons and the lazy-screen entry (about 1.4 KB gzip on
  social routes). The lazy chunk exists.
- Browser (local, `next dev -H 127.0.0.1`): screenshots of every state, light
  and dark, phone and desktop, via the Blast UI skill and the trader-arcade
  check.
- Live (team access): use a team-funded wallet to verify Base ETH, USDC and
  USDT, and Solana SOL and USDC, each into both SUI and USDC. Record the signed
  source transaction and the destination receipt for all ten routes. Keep the
  public Bridge off and the release out of the merge queue until all ten pass.
  Backup-route activation is a separate decision.

## Out of scope for v1

BSC, transfers between two networks other than Sui, inbound destinations other than SUI and USDC, permits and gasless Mayan orders, slippage editing, gas drop, and a referrer fee. The dev-only reverse direction offers native coins and USDC on Base, Ethereum, Arbitrum, Optimism, Polygon, Solana, Avalanche, Linea, Unichain, HyperEVM and Monad.

## PR shape

PR #116 on `feat/mayan-bridge` includes config, CSP, the bridge card and
buttons, the picker, guards and tests. The PR records request estimates,
Modern Web Guidance, screenshots and bundle measurements.
