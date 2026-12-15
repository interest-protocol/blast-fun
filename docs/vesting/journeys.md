# Vesting on Blast dev

## Journeys

| Person | Entry | Decision | Finish |
| --- | --- | --- | --- |
| Trader | Coin → Holders → Vested, or Vesting → Explore | How much remains locked? Who created each schedule, who receives it and can it be canceled? | Open the public schedule, inspect the curve and share the link. |
| Recipient | Profile → Vesting or Notifications → unlock | Check the active wallet, available amount and next release. | Open schedule → Claim → review → sign → confirmed payout. Recover a pending digest before another attempt. |
| Creator | Left rail or phone Profile → Vesting → Create | Choose coin, exact amount, recipient, linear release or dated amounts and cancellation rights. | Review total, dates, addresses and gas → sign → copy public link. Track in Created. |
| Visitor | Phone Profile → Vesting → Explore | Search a ticker, full Sui coin type, wallet or schedule ID. | Inspect publicly. Sign in only for personal schedules and transactions. |

## Page design

    Desktop rail       Vesting                                   [Create vesting]
    Home               [My vestings | Explore]
    Swap
    Leaderboard        Receiving         Created         History
    Vesting            ---------------------------------------------------------
                       Coin & progress    Locked      Claimable     Next release
                       Token             80,000         12,000       12 Jan    [Claim]
                       Token             20,000              0       24 Jan    [View]

    Phone Profile →    Vesting                  [Create]
                       [My vestings | Explore]
                       [Coin, wallet or ID…]    [Search]
                       Token       Dev created     [View]
                       Locked                    80,000
                       Claimable                 12,000
                       Next release              12 Jan
                       From 0x…  →  To 0x…

- A single list stacks its figures on phones. A coin can have several schedules and several recipients. Never sum different tokens. Selecting a coin pins the full type in the URL.
- Coin activity links directly to the filtered result. Show locked and unlocked but unclaimed separately. Creator attribution uses the indexed launch wallet. Dev created and Dev receives are independent. Unknown attribution stays unknown. Historical or cancelable schedules never imply a permanent lock.
- Profile shows an owner-only shortcut and ready claims. Keep allocations out of liquid balance and PnL. In-app unlock alerts lead to the schedule. Continuous unlocks need one initial reminder and one final reminder, not one per atom.
- Current scope is indexed Blast schedules. Other lockers, arbitrary team wallets, automatic claims and off-site delivery are outside this version.
- Distinguish loading, unavailable, no matches and incomplete results. An unavailable index cannot prove zero supply. Signing requires an explicit reviewed wallet action.

## Design comparison

| Before | After | Why |
| --- | --- | --- |
| Dev has an ID lookup inside Claims | Direct navigation and an Explore search | Traders often know the coin but lack a schedule ID. |
| Claims links to a schedule | Amount available and next release next to the action | A recipient can decide when to open it. |
| Coin activity lists wallets and trades | Adjacent vesting summary links to evidence | Locked allocations have different liquidity from wallet holdings. |

Compared the signed-out entry points of Streamflow and Sablier in Chromium at 1414 and 390 px. Streamflow exposes Vesting in navigation. Sablier separates viewing owned streams from starting a stream. Authenticated balances and signature flows were unavailable for comparison. Blast dev and production returned 403 to the automated baseline browser.

## Release checks and limits

- DP-17 and DP-51 keep token amounts, recipient and next release visible beside the action. DP-08 and DP-36 reserve action space as rows stack. DP-29 and DP-30 keep amounts prominent and exact identifiers available to copy.
- Check dark and light, 390 and 1414 px. Use distinct creator and recipient wallets. Check unlock links, no claim on outgoing schedules, canceled and fully claimed states, the active wallet after switching, and recovery after refresh. A pending creation stores only its request ID and digest under its wallet. An expired unused sponsor reservation can be closed only if submission has not won the transition.
- The personal list and in-app reminders cover the latest 200 schedules. A tab checks on focus and every two minutes while visible. Continuous releases notify at first accrual and completion. Browser storage deduplicates reminders. The app does not send push notifications.
- Exact coin search includes a full developer-role summary for coins spanning pages. In this case the coin page displays the total unclaimed, which includes locked units. Explore shows locked and claimable separately after all pages load. A last claim or cancellation can take time to reach the index.
- One shared wallet read per signed-in visible tab every 120 seconds gives about 83 requests per second at 10,000 tabs, plus initial visits and stale refocuses. Public lookup runs on submit or coin-view entry, loads 50 per page and caches matching reads for ten seconds. Cache misses use a coverage check and a page query, plus a total query for multi-page coin types. These are estimates. Origin capacity and production index performance remain unmeasured.
- Ship the additive API first. Confirm the vesting projection, coin metadata, creator mapping and runtime grants before enabling the UI. Local browser fixtures cover the presentation. Live signing, real balances and deployed routes need a separate check.
