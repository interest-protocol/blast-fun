# How the new website joins the live servers

`scripts/release-v2/release.sh <dev sha> [main sha]` does everything in about 11 seconds: it joins both sides,
rewrites the generated files and commits. It needs an unchanged folder and pushes nothing.

`node scripts/release-v2/merge.mjs --dev <sha>` is its first half: it rebuilds this branch from two commits: `main` (what the live
servers run) and `dev` (the new website). It decides file by file, so new work on either side comes in by running
it again. `--plan <file>` writes the decision for every file that differs; `--commit` writes the merge.

| Area | Rule |
| --- | --- |
| `apps/web/` | `dev`'s version. What `main` deleted stays deleted unless the new website loads it. |
| `apps/web/analytics/`, `loadtest/`, `scripts/partner-api-live/`, `scripts/defillama-publish.ts`, `test/partner-api/` | `main`'s: they belong to live services. One line is `dev`'s: `partner-api-live/runtime.mjs` treats dev.blast.fun as a page-only build, which never holds a database address or operator token. |
| `apps/backend-api/`, `apps/workers/`, `apps/db-backup/`, migrations, workflows, `render.yaml`, release scripts | `main`'s version. |
| `packages/`, file the website does not load | `main`'s version. |
| `packages/`, file only one side changed | That side's version. |
| `packages/`, file both sides changed | A version made by hand in `hand/`: `main`'s behaviour for the servers, plus what the website needs. |
| `packages/`, one name with two meanings | Split (`split` in `rules.json`): the website keeps the old path, the servers' copy gets its own path and their imports follow. |
| Tests | Follow the file they test. For a file made by hand, and those under `both` in `rules.json`, both sides' tests run (`*.website.test.ts` holds `dev`'s). |
| Website tests that run the servers' code (`apps/web/src/modules/social/`) | `main`'s, like the code they test. |
| Docs and guides | Both sides' changes; on the same lines `main` wins, except for the design system. |
| Library versions | The servers' own package files are `main`'s. The website's are `dev`'s. The two that both load are named below. |

Hand versions carry the ending `.hand`, so no check runs or lints them where they lie. A stored hand version records the two files it was made from. When a side moves, the script applies that side's
change to it and lists it under "Look at these"; when the change does not apply, it stops under "Not settled".
Edit a file in `hand/` freely while neither side moved. After a side moved, also write the two new blob hashes in
`rules.json`, or that side's change is applied twice.

`node scripts/release-v2/servers.mjs --diff` shows every file the live servers load that is not `main`'s text.

`main`'s website fixes that `dev` did not have, carried here by hand:

- The visitor picks which address signs in when a Sui wallet shares several (#346, #586): `components/sign-in/`.
- A coin nobody has traded shows its opening market cap on its page and chart (#392): `chart-live-price.ts`,
  `trade-figures.ts`, `BondingCoinScreen.tsx`.
- The page cache check knows the new site's stored copies: `scripts/check-page-cache.mjs`.
- Plain words on screen and no share picture for one single coin (#295): `coin-view.ts`, `CoinSlots.tsx`,
  `discovery-model.ts`, `provenance.ts`, `search-model.ts`, `opening-round-facts-model.ts`, `VestingDetail.tsx`,
  `BuyerVestingCard.tsx`, `BondingCoinScreen.tsx`, `share.ts`. Its error codes in those sentences are not carried.
- A visitor who comes back still gets the ready copy of Home (#271, visitor cookie): `page-cache.ts`.
- Closing the sign-in sheet stops the open attempt, and a refused one keeps the wallet app remembered before (#346):
  `components/sign-in/`, `WalletSession.tsx`.
- A reload waits for a withdrawal that is being sent and keeps its receipt, also when another tab changes the session
  (#346): `withdraw-attempt.ts`, `withdraw-flow.ts`, `browser-session.ts`, `SocialSession.tsx`.
- Money screens may not pick a signer from the list of linked wallets (#341): `scripts/eslint/non-web.mjs`. Two
  signer adapters and four files that only check or list addresses are named there as exceptions.

- Two sentences that still named our own systems, on the trading box and under the highest market cap:
  `CoinExecution.tsx`, `coin-view.ts`, `coin-header-facts.tsx`.

Fixed here so that `main`'s code rules hold without an exception:

- Which coins count as one dollar comes from the coin list (`quote-price.ts`, now every listed stable).
- The four comments that switched a design rule off are gone, fixed on dev (`claude/shared-controls`): `CreateVesting.tsx`,
  `VestingDetail.tsx`, `Tag.example.tsx`, `HoldersTape.tsx`. Until that is in dev,
  the branch is built from `claude/release-dev-side`: dev and those commits.
- Screen words: three vesting entries are gone from `ui-language-legacy.json`, and its ceiling goes from 14 to 11. The words
  themselves are fixed on dev (`claude/shared-controls`).

The branch may be built from a commit on top of `dev`. After switching, write the new blob hashes in `rules.json`.
POP stays listed (Jose, 24 December).

`lint:ui` runs without `node scripts/lint-ui-kit.mjs` in this release, with Jose's yes. That check counts styling that is not on the
base branch, so against `main` it finds 399 old leftovers of `dev`; against `dev` it finds none. It returns with the first pull
request after `dev` restarts from `main`. All the other parts of `lint:ui` stay.

Three contract addresses are on the coin rule's list, `identityDeclarations` in `scripts/eslint/asset-identity-legacy.json`:
`LIMIT_ORDER_PACKAGE`, `DCA_ORDER_PACKAGE` and `RETARDIO_VAULT_PACKAGE`. None is a coin. The list has 54 entries, its limit stays 55.

The lock file starts from `main`'s, so nothing moves that no package file asks for. npm added the website's packages, then
two picks that neither branch had used went back (`ws` to 8.23.1, one `@noble/hashes` to 2.4.0). Every version in it is one
that `main` or `dev` already ran. When a package file changes, make it again the same way.

Library versions the servers share with the website:

- `@mysten/sui` is 3.2.0 for all (live: 3.0.1). The website's wallet kit (`@mysten/dapp-kit-core` and
  `slush-wallet` 2.0.6) asks for 3.2.0 or newer, and `packages/core` hands transactions to both sides, so the tree can
  hold only one. The servers get it with their next deploy, not with the website.
- `ws` is 8.23.1 (live: 8.21.x), a security fix `dev` already took; `ethers` is 6.18.0 (live: 6.17.0), which only the
  Bridge loads. Both fit the ranges in `main`'s package files.
- Cetus stays at `main`'s 1.7.3 everywhere, the website's estimate included, so the estimate and the server's quote ask
  the same way. Mayan is 16.1.0 on the servers and 16.2.0 on the website, each with its own copy; the Bridge is off.

Already right on `dev`, so not carried: #600 (the menu never offers "Add Blast account"), #325 (the launch page was
rebuilt), #783 (main wallet), #1098 (its search is not used by a trader search), #1534 (the switch is gone),
#354, #611 and #333 (launch recovery and reset), #498 (unlink), #511 (fee split), #512 (post-quantum), #603 (Cetus
pause), #729 (the four launch coins), #1021 (short links), #1128 (cancelled wallet reads), #341 (a wallet switch
stops the old account's work). #475 does not apply: the new site keeps trade amounts on the device only.

Added for the release, in neither side:

- `next.config.ts` sends the old addresses `/bonding` and `/portfolio/*` to Home or Claims.
- Where the Bridge is off, the wallet shows no Bridge button, tab or link (`WalletTabs` in `wallet-tab.ts`).
- The site offers two explorers, Suiscan and SuiVision: the live database refuses the other two of `dev`.
- `socialHomeHoldersPath` takes named options everywhere, as on `main`.

`dev`'s behaviour that waits for the servers: `hint-frames.ts` (trades before their checkpoint) and `home-lanes.ts`
are split, because tabs opened before the release still read the servers' version.

Settled after the first run of all checks on GitHub (24 December):

- Every use of the embedded key goes through `load-privy-key.ts`, as `main`'s rule wants: Telegram buys, the offline
  signer, unlinking a wallet and recovering one. No file was added to the rule's list.
- The scripts ask Git through `scripts/eslint/git-env.mjs`; `dev`'s own `scripts/git-env.mjs` is gone.
- Settings says "Mouse glow", because `main`'s language rule refuses "cursor".
- `web-security.test.ts` expects the servers' rate list; `settings-client.test.ts` expects the live answer whole.
- `commits.integration.test.ts` is `main`'s, with `dev`'s "held Blast" test, which follows the website's payment step.
- The live servers refuse `trade_fees`, so a coin's trades show without their fee until the indexer and the API send it.
  `activity-client.test.ts` proves both: today's servers, and servers that pass it on.
- `home.integration.test.ts` counts verified community coins as community coins, as `community-trending.ts` does.
- The document lists lost every entry that is gone or linked, and their limit went down with them.
- `cetus-route.test.ts` is `main`'s only: `dev`'s differs by the newer Cetus library, which the release does not take.

Settled with the one coin list (#1603 on `main`, #1616 on `dev`):

- The shared coin list code (`packages/core/.../social/coins/`) is `dev`'s, the newer one. On the servers only `listed-route.ts` is `dev`'s:
  `main`'s `wallet.ts` and `route.ts` are newer (fresh prices only, no test coins).
- `coin-text-policy.ts` and `minimum-raise.ts` are `dev`'s, so the website and the servers refuse the same names and say the same sentence.
- `main`'s tests of real coins run on the made-up coins of `listed-coins.ts`; `raise-type.ts` and every coin list in the code are gone.

Two checks, for this release only, with Jose's yes (24 December). Both go with the first pull request after `dev` restarts from `main`:

- The React check (`contributor.yml`) compares #1606 and its queue run with the `dev` commit the release was made from. No other pull request is touched.
- The list check (`ledger-growth.test.mjs`) still compares all six lists with `main`, and names the 15 entries this release brings: 3 contracts, 12 drawings.

Delete this folder after the release is merged.

## Settled with the first review

Added to the servers, because the new website needs it. No page on `main` sends these requests:

- `launch/route.ts`, `store.ts`, `routed-payment.ts`: a saved launch step remembers which coins pay it, and how much.
  A request that pays another way, or over 3% less, never gets those bytes to sign. Without this, a launch resumed on another device could spend another
  coin than the one on screen.
- `launch/route.ts`: `launch_progress=1` answers the saved steps' digests, so another device can finish a paid launch.

Moved out of the servers:

- "This allowlist cannot reach the target" is asked in the website before the first signature (`allowlistReachIssue`),
  never by the server: a coin already published must always be able to finish.
- The 3 second limit on the indexer's status read is the browser's only (`statusTimeoutMs`).

Accepted as they are:

- A refused launch or presale can name its issues in the website's words and number. It is refused in the same cases.
- A share picture says "50%" where it said "50.00%".
- `NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED` is on in production and stays on. The live servers rank by relevance, the
  website asks for volume, so it takes no order from the socket (`homeRankKind`): Trending's order loads over HTTP.
- `trade_presets` and the other settings an account kept for the old layout are not copied to a new device.

## Settled with the second review

- `profile-page.integration.test.ts` is `main`'s: it asks the live servers, where a Season Zero member may change their name.
- `coin-route.integration.test.ts` follows today's pages, and the servers that refuse `trade_fees`.
- `api-gate-client.ts`: a sign-in closed while the gate refreshes is not sent again.
- `withdraw-attempt.ts`: a receipt the browser cannot store goes to its cookie at once, not only before a forced reload.
- `buy-amount-text.ts`: the Buy button cuts less than 1% off an amount ("1.09", not "1"), still in five characters.
- `launch-publish-flow.ts`: a launch signed here is found after another device replaced it.
- Hidden amounts: the airdrop page no longer says the balance, and "Bought" names no coin that did not pay.

Left for after the release: a second, harmless question to sign when two devices finish one launch in the same three seconds;
Enter held while Space is pressed loses that press; a presale whose minimum times its wallets has cents, if the servers go
back; the Bridge's new price without a quote (the Bridge is off).

## Settled with the third review

- `withdraw-flow.ts`, `OpenWallet.tsx`, `CoinsHost.tsx`: a sponsored withdrawal's digest is saved before the send, so a page
  reloaded before the answer settles it and never sends it twice. A refusal takes it away again.

Left for after the release: a launch opened on a second device within 20 seconds can cost about 6% more than reviewed, not
3%; a sign-in closed while its last request is on its way still signs in (so on `main` today); a receipt kept only in the
cookie does not stop an account switch after a reload; a hidden balance can show an own trade before the wallets load.
A withdrawal whose send never left the browser stays "Still confirming" for that coin, amount and address in that tab. The
way out must use the node's own time and the reservation's expiry, as `social/promotions/chain-payment.ts` does.
If the API goes back, the website goes back with it.
