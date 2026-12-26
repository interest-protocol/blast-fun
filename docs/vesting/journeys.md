# Vesting on Blast dev

## Journeys

| Person | Entry | Decision | Finish |
| --- | --- | --- | --- |
| Trader | Coin → Holders → Vested, Coin → Vestings or Vesting → Explore | How much remains locked? Who created each schedule, who receives it and can it be canceled? | Open the public schedule, inspect the curve, verify the Sui object and share the link or card. |
| Recipient | Profile → Vesting or Notifications → unlock | Check the active wallet, available amount and next release. | Open schedule → Claim → review → sign → confirmed payout. Recover a pending digest before another attempt. |
| Creator | Left rail or phone Profile → Vesting → Create | Choose coin, exact amount, recipient, linear release or dated amounts and cancellation rights. | Review total, dates, addresses and gas → sign → copy public link. Track in Created. |
| Visitor | Phone Profile → Vesting → Explore | Search a ticker, full Sui coin type, wallet or schedule ID. | Inspect publicly. Sign in only for personal schedules and transactions. |

## Page design

    Desktop rail → Vesting                      [+ Create]
                    [ My vestings | Explore ]
                    [ Receiving | Created | History ]
                    [ Ready · 1 ]  2 vestings

    NOVA   ◆ Irrevocable    Total   Locked    Paid   Ready    Next unlock
    DEV 0x33…333 → You       100K      75K      5K     20K    in 1 week      [Claim]
                             15d elapsed  ━━━╸────── 45d left / 2mo

    Phone Profile → Vesting                    [+ Create]
                    [ My vestings | Explore ]
                    [ Coin, wallet or ID ]     [Search]
                    All · Irrevocable · Cancelable
                    Canceled · Next 7d · DEV
                    NOVA    ◆ Cancelable          [›]
                    0x44…444 → DEV 0x33…333
                    Total    Locked    Paid     Ready
                      50K       25K     15K       10K
                    3mo elapsed ━━━╸─── 3mo left / 6mo
                    Next unlock in 1 month        +5K

- Explore applies one schedule filter plus an independent DEV toggle to loaded matches. Each filter change updates the shareable URL. A pending page keeps Load more available even with zero visible rows. Count and coin totals refer to matching schedules. Multi-page coin amounts wait for the last page.
- My vestings puts payable schedules first. Ready narrows Receiving to the active wallet’s current claims. Created and History keep their own views. A DEV tag sits beside each matching wallet when the index identifies the launch creator.
- Total is the original deposit. Locked has yet to unlock, Paid has reached the beneficiary, and Ready can be claimed now. A canceled row replaces Ready with the amount refunded. A time bar tracks elapsed time since deposit when known. A missing deposit date falls back to the linear start. Dated releases without a deposit date show only the remaining time. Cancellations retain the planned term because the list has no cancellation timestamp.
- The next unlock uses the first increase in vested units, including cliffs and rounding. The list shows approximate time and compact token amounts. Open the schedule to check exact values before signing.

- A single list stacks its figures on phones. A coin can have several schedules and several recipients. Never sum different tokens. Selecting a coin pins the full type in the URL.
- The lock in Holders opens the coin’s Vestings tab. Pools with only Trades also get Vestings. Both tabs use the same paginated query. A lock beside a holder marks a recipient with tokens still locked. Until all pages load, the strip reports how many schedules the marks cover. The allocation bar divides the outstanding amount into locked and ready. Creator attribution uses the indexed launch wallet. Dev created and Dev receives are independent. Unknown attribution stays unknown. Historical or cancelable schedules never imply a permanent lock.
- Each schedule opens at `/vesting/[scheduleId]`. The verified recipient sees Claim when funds are ready. Verify opens the schedule object on Suiscan. Share copies the public URL or saves a timestamped PNG with short wallet addresses and a QR code for the same URL. Contract details keeps the full ID available to inspect and copy. Open the link to check current amounts.
- Profile shows an owner-only shortcut and ready claims. Keep allocations out of liquid balance and PnL. In-app unlock alerts lead to the schedule. Continuous unlocks need one initial reminder and one final reminder, not one per atom.
- Current scope is indexed Blast schedules. Other lockers, arbitrary team wallets, automatic claims and off-site delivery are outside this version.
- Distinguish loading, unavailable, no matches and incomplete results. An unavailable index cannot prove zero supply. Signing requires an explicit reviewed wallet action.

## Design comparison

| Before | After | Why |
| --- | --- | --- |
| A rule against the tinted lock summary | Space between schedules on the coin page | The DEV mark and token balances stay together. |
| Two pink markers and a faint key | Pink circle for current progress, solid green diamond and date for the next release | The dot can fall between weekly payouts. The diamond identifies the step that pays next. |
| A gap below contract details | Aligned timing and claim panels with the date beside the next amount | Guests can check the payout without opening contract details. |
| UTC dates and an action word per row | Relative time, a progress bar and a chevron | Traders can compare waiting times without converting dates. |
| Cancellation rights in small print | A shield beside the ticker or a red canceled symbol | A possible cancellation and an actual refund are different outcomes. |
| Creator, recipient and developer in separate fields | A wallet arrow and a DEV marker on the matching side | Traders can see who funded the lock and who gets paid. |
| Dev has an ID lookup inside Claims | Direct navigation and an Explore search | Traders often know the coin but lack a schedule ID. |
| Claims links to a schedule | Amount available and next release next to the action | A recipient can decide when to open it. |
| A schedule ID above a list of transaction fields | Token, payout, creator → recipient and gas payer | The amount and destination stay visible before confirmation. |
| Custom pixel artwork | Shared coin and portfolio card artwork, Inter type and the schedule’s release curve | The snapshot looks like other Blast shares and preserves the actual unlock steps. |
| A line of text beside trading activity | A lock, holder marks and a dedicated Vestings tab | Traders can see outstanding amounts without adding them to liquid balances. |
| Schedule looked like a receipt | Live claim amount, next release, wallet arrow, public link and share card | A recipient can review a claim and anyone can check the same schedule. |

Compared the signed-out entry points of Streamflow and Sablier in Chromium at 1414 and 390 px. Streamflow exposes Vesting in navigation. Sablier separates viewing owned streams from starting a stream. Authenticated balances and signature flows were unavailable for comparison. Blast dev and production returned 403 to the automated baseline browser.

## Release checks and limits

- DP-17 and DP-51 keep token amounts, recipient and next release visible beside the action. DP-08 and DP-36 reserve action space as rows stack. DP-29 and DP-30 keep amounts prominent and exact identifiers available to copy.
- Check dark and light, 390 and 1414 px. Use distinct creator and recipient wallets. Check unlock links, no claim on outgoing schedules, canceled and fully claimed states, the active wallet after switching, and recovery after refresh. A pending creation stores only its request ID and digest under its wallet. An expired unused sponsor reservation can be closed only if submission has not won the transition.
- Check the QR code against the copied link. Open it signed out, check Verify against the full schedule ID and confirm that a different wallet cannot claim. Test holder tags before and after loading a second page.
- The personal list and in-app reminders cover the latest 200 schedules. A tab checks on focus and every two minutes while visible. Continuous releases notify at first accrual and completion. Browser storage deduplicates reminders. The app does not send push notifications.
- Exact coin search includes a full developer-role summary for coins spanning pages. In this case the coin page displays the total unclaimed, which includes locked units. Explore shows locked and claimable separately after all pages load. A last claim or cancellation can take time to reach the index.
- One shared wallet read per signed-in visible tab every 120 seconds gives about 83 requests per second at 10,000 tabs, plus initial visits and stale refocuses. Public lookup runs on submit or coin-view entry, loads 50 per page and caches matching reads for ten seconds. Cache misses use a coverage check and a page query, plus a total query for multi-page coin types. These are estimates. Origin capacity and production index performance remain unmeasured.
- Ship the additive API first. Confirm the vesting projection, coin metadata, creator mapping and runtime grants before enabling the UI. Local browser fixtures cover the presentation. Live signing, real balances and deployed routes need a separate check.
