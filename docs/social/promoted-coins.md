# Boosted coins

Someone pays SUI and a coin holds one of Trending's paid spots for a day. Traders
see the word **Boosted**; the code says promotion. It has nothing to do with the
leverage product called Boosts: nothing is borrowed. It is an ordinary purchase
of an ordinary row in an ordinary list.

## What a trader sees

Spot 1 on Trending is never for sale. The coin at the top is always the one
that earned it. Money reaches spots 2, 3, 4 and 5, and four coins can hold a
paid spot at once.

A boosted coin is the same card every other coin gets, with a **Boosted** tag.
Tapping the tag says that someone paid for the spot and that first place is
always earned (Jose, 2026-12-22). There is no separate card. The rows a paid
coin passes each move down one, in their own order.

A paid coin goes straight to the best free spot: 2, then 3, 4 and 5, earliest
payer first. Paying never costs a coin its place: one that earned third keeps
third even when two people paid before it, and one that earned first keeps
first. No coin is shown twice.

The same day also counts in the coin's own Launches column on Home: New, Bonding
or Graduated (Jose, 2026-12-24). The rule is the same one, `promotedOrder`: spots
2 to 5 of the column, first place always earned, a coin that stands higher on its
own never moved down. When the coin moves on, say from Bonding to Graduated, its
place moves with it.

The coin page has a **Promote** card with both things money buys: the Trending
boost and the coin's own link ([coin names](coin-names.md)). It tells everyone
whether the coin is boosted and until when, what a day costs, and lets anyone pay.

A client asks for paid spots with `promoted=1` (`HOME_PROMOTED_PARAM`), and only
one that shows the tag may send it. A client that does not send it, like the old
site, gets Trending with no paid coin in it, so a paid row never shows up
unmarked.

Paid spots apply to Trending and the Launches columns as Home shows them, and to
nothing else. Sort by anything, filter by anything, and the order is the one the
trader asked for. A paid spot never overrides a trader's own choice.

The Launches board (`GET /api/app/home`) never seats a paid coin itself. Its
columns stay the order coins earned, and one extra list, `promoted`, brings the
paid coins with the end of each day. The site seats them, because only the site
knows whether the trader sorted or filtered that column. So a client that ignores
`promoted` shows no paid coin, and none ever shows unmarked.

`takesPaidSpots` holds that rule: Trending over every stage, in any window, with
no filter. The request also has to list presales and live curves
(`HOME_PRESALES_PARAM`), or a paid curve could outrank the coin that earned first
place, and hold at least five rows, so every paid spot is on the first page. The rows a client leaves out for everyone (coins that did not trade,
majors) are not a trader's choice, so they do not turn the spots off.

We do not watch the buyer's wallet. If they sell, they sell; they can sell
anywhere. The day they paid for runs its course.

## What it costs

25 SUI for 24 hours, four spots at a time. The admin website changes the price
([prices](../admin/prices.md)). Until it sets one, the price is configuration, like
the number of spots and the length of a day (`BLAST_PROMOTION_PRICE_SUI`,
`BLAST_PROMOTION_SPOTS`, `BLAST_PROMOTION_HOURS`). Every order records which price list it was bought from, so changing
the price never rewrites what an old order cost. The spots setting can only
narrow what the product allows; it can never add a spot, and never spot 1.

`BLAST_PROMOTION_TREASURY` is the Sui address every payment is sent to. While it
is unset, nothing can be bought: a deployment with nowhere to be paid never
sells a promotion.

`BLAST_PROMOTION_TEST_BUYERS` limits sales to a list of Sui addresses, for a live
test at a test price. Everyone else is answered as if promotions were closed, and
is not shown an offer. The address is the buyer's Blast wallet. A list the server
cannot read stops it at boot, so a typo never opens a test sale to everyone.

## Which coins can be promoted

Paying does not buy an exception to anything. A coin can hold a paid spot only
if Trending would show it anyway:

- Home has to know the coin. Nobody can promote a coin that does not exist.
- It is not Blast dust — the same $1,000 line Home already applies — so money
  cannot put an empty coin in front of traders.
- It is not a Test SUI launch, which Home hides from everyone.
- It is not a major or a stablecoin, and not a presale that is over, cancelled or
  too far away for Trending to list.
- It is not paid for more than a day ahead, and nobody else is paying for it
  right now.
- It passes the same content policy as the automatic highlight: no slur, no
  founder name, nothing sexual.

## Paying again

Anyone can pay for the next day while this one runs. The new day starts when the
last one ends, so the coin keeps its spot and needs no free one. One day ahead is
the most a coin can hold (`promotionRenewable`): a day opens again as each day
starts, and nobody can take a spot for weeks. A coin holds one spot, however many
days are paid for it, and counts once against the four. Each day is seated by its
own start, so when a renewed day begins the coin follows the ones already running.

The buyer's request carries the end their screen showed (`ends_at_ms`). If someone
paid since, or their own first payment settled while they pressed again, the sale
is refused as `changed` with the new end, and nothing is signed for a day that
starts later than the screen said.

Late payments are the one way past a day ahead: buyers who each paid, closed the
tab and came back after their holds lapsed all get their day, one after the other.

Migration `0228_boost_again` allows it: one open hold per coin at a time, instead
of one hold or paid day.

## A quiet coin

Trending lists only the live curves somebody traded inside the window, and a
quiet coin is exactly the kind whose owner buys a spot. So the paid coins the
list leaves out are read by id and added to its candidates on every read
(`readUnlistedPaidFacts`), and the rule that hides coins without a trade in the
window skips them. The Launches board reads the 40 fullest curves of a column
(and New's five newest), so it takes a paid coin that is not among them from the same list
(`paidLaneCoins`). The live lanes carry a paid coin's numbers in its column
without a place in the order.

One limit stays on purpose: a coin under the $1,000 dust line loses its spot for
as long as it is under it. That includes a graduated coin, which Trending itself
lists down to $500: under $1,000 it keeps only the place it earns. The day keeps running. The sale is refused to a coin
already under the line.

## How the money works

The buyer never tells us they paid. The server builds the payment, and the chain
confirms it.

1. The browser asks for a promotion with the coin's key. The server checks the
   coin, checks a spot is free, and writes the order as a hold.
2. The server builds the payment itself: exactly the price, from the buyer's own
   SUI, to the promotions treasury. Nothing else — no Blast call, no second
   recipient, no fee. The order's row id is the gas pool's reservation id, so
   the order names the exact transaction before any money moves.
3. The browser has the wallet sign exactly those bytes and executes them through
   the sponsor's execute route, as every other Blast payment does. Blast's gas
   pool pays the network fee.
4. The browser asks the settle route. The server reads the reservation it
   registered. If the gas pool already settled it — which is the ordinary case,
   because its execute route settles what it submits — the row itself says
   whether the payment succeeded; otherwise the server asks the chain. Only a
   success turns the hold into a paid day, which starts then and runs for the
   hours the order was sold. A transaction that did not execute moved no SUI,
   so it owes no day.

   Settling can be asked for again safely. A payment that succeeded but whose
   day could not be written is answered from the reservation row the next time,
   so a buyer is never left holding an order they paid for. Settling has its own
   rate allowance, roomier than buying's, because it is the one call a buyer who
   has already paid must get through.

The day a buyer gets is the day they were sold. How long it lasts is written on
the order when the order is made, not read from the setting when the payment
happens to settle. Drop `BLAST_PROMOTION_HOURS` from 24 to 1 and the people who
already bought still get their 24 hours. The price works the same way: the
amount and the price list are written on the order, and asking again for a
promotion you already hold returns the terms that order charges, never today's,
because the bytes waiting to be signed are the ones built at the first ask.

A hold can lapse while its payment is still on its way, and that is not an
edge case to wave away. Two minutes is the hold; the gas pool can spend twenty
seconds executing and more confirming, and the day is only written when
something asks for it. A buyer who signs and closes the tab has no browser left
to ask, so their hold lapses on the timer while their SUI is on chain. That is
why an expired order settles at all, and why the buy path now revives one
before selling anything: the money arrived, so the day is owed whenever they
come back for it.

They do not have to come back. Every minute each API server takes up to ten
payments that were sent and whose time ran out, and whose order still waits
(`settle-unanswered.ts`, shared with coin names). It asks Sui about one that has
no answer: one that landed starts its day, and one that a node ten minutes past
its time does not have is closed as never sent. One that is known to have landed
is tried again for a day after its time. The same pass closes the orders whose
time ran out unpaid.

Sui nodes drop a transaction after about 14 days, so a transaction that is
missing a week past its time no longer proves that nobody paid. If no node
answered for that long, the payment stays open: its buyer cannot buy that boost,
or any name, and `social.sale_payment` counts it as `outcome: "unknown"` every
minute. Look its digest up in an explorer, and only while the reservation is
still `submitted` or `unconfirmed`, set it to `executed` with
`effects_status = 'success'`, its `gas_used` and `completed_at`, or to `expired`
if nobody paid. The buyer's next try then gives them what they paid for, or sells
it. The same count for a few minutes only means that the node is not answering.

What is left after that is the one case where a payment arrives and no day can
be given: the hold lapsed, the buyer came back later, and by then all four
spots were taken. A fifth paid day would be a spot we cannot show, so the order
stays as it is and the operator list flags it. Either a spot frees and settling
works, or the buyer is refunded. It is money we hold, so it is visible rather
than silent.

Three things follow from building the payment on the server. A buyer cannot pay
for a cheap order and claim an expensive spot, because the order and the
transaction are bound together before the money moves. A buyer who asks twice
gets the first answer back rather than paying twice, because the order id is the
reservation id. And one payment can never buy two spots, because the digest is
unique across the orders.

A hold lasts two minutes before the payment exists, and about two minutes more
once it does — exactly as long as the payment itself can still be executed, and
fifteen seconds over. If nobody signs, it lapses and the coin is on sale again.
A buyer may hold two coins at once, and three holds walked away from in ten
minutes means waiting: holding a spot costs nothing, so without that a couple
of wallets could keep every spot, or one rival's coin, off the market for free.

A payment that succeeds is never lost to a lapsed hold. The day is written from
the reservation the server registered, so a buyer who comes back minutes later —
closed tab, dead network, a transaction that confirmed late — still gets the day
they paid for, and a lapsed order stays on their own list rather than vanishing.
The operator list shows what the gas pool recorded for every recent order beside
the order itself, so an order that lapsed while its money arrived is visible and
can be settled or refunded.
Taking a spot happens under the table's own lock, so two buyers asking for the
last one at the same instant can never both be charged: one gets the spot and
the other is told there is none.

Before any of that, `GET /api/launchpad/promotions/:key` tells anyone when the
coin's paid time ends, what a day costs, how long it lasts, how many spots there
are, how many are taken and when the next one frees up. It never reads the
caller, so the edge shares it. While nothing is on sale to everyone it has no
offer. The signed-in read, `GET /api/social/me/promotions`, has the same offer
and the orders this buyer made; a test buyer gets the test offer there and
nowhere else.

Because the payment is the buyer's own coins going to one address and nothing
else, it is shaped exactly like a withdrawal, and the gas pool checks it with
the withdrawal policy — a second check on bytes the server itself built.

## Rolling it out

Three settings, in this order:

1. Migrate, then deploy, and wait until every old instance is gone: older code
   ignores the list of test buyers. `0219_promoted_coins`, `0228_boost_again` and
   `0229_admin_controls` have to be on the database Home reads, and Home's role has to be able to read
   the table. To roll back, unset the treasury first.
2. `BLAST_PROMOTED_SPOTS_READ=1` shows paid spots. Off, Home never reads the table.
   A read that fails costs the spots and nothing else: Home answers without them.
3. `BLAST_PROMOTION_TREASURY` starts selling. For a test, set
   `BLAST_PROMOTION_TEST_BUYERS` and the test price first.

Nothing is sold while the read is off, even with a treasury set: the buying route
answers `closed`. Days already paid for are not affected. Settling a payment that
already happened never asks this, and placement begins when the read is on.

dev.blast.fun reads Trending from the same API as the main site, so it needs no
setting of its own.

## Load

Placement costs one read of the live spots every ten seconds for the whole fleet
(`SHARED_READ_TTL_MS`), not one per tab, and it returns at most a handful of rows.
A paid coin that Trending does not already list adds two reads by id to a cache
fill, and none to a cache hit. The Launches board takes its paid coins from
Trending's own cached list: no read of its own, and at most four more rows in a
build the fleet shares. Buying reads one coin's facts and dry-runs one
payment, which is why those checks live on the buying route and never on the
list. Four promotions a day cannot add a measurable request rate.

A coin page asks for its boost once and keeps the answer for a minute. The edge
shares each coin's answer, and behind it one read of all the spots serves every
coin for ten seconds. At 10,000 visible coin pages that is about 170 requests a
second at the edge and one pair of small queries every ten seconds.

Settling unanswered payments is one small query a minute on each API server, and
one node call for each payment still waiting, ten at most, and two small updates.

## Operating it

`BLAST_PROMOTIONS_PAUSED=1` stops selling. Nothing more can be bought, and the
days already paid for keep running, because the money arrived and the day is
owed.

To stop one of those, an operator pulls it with a reason, at
`/api/admin/promotions`: `GET` lists the live promotions and the recent orders,
and `POST` with a promotion id and a reason takes that coin down, with any later
day already paid for it. The day stops in the
database immediately, and leaves the lists within about half a minute: the shared
read of the spots and the Home answer built from it are each kept for ten seconds,
and a browser asks again on its own refresh. The reason is what
the buyer is shown. At most four run at a time, so stopping the product
completely is the switch plus up to four pulls.

What is owed back after a pull is sent by hand. No route moves money out of the
treasury.

The `GET` list also carries, for every recent order, what the gas pool recorded
for its payment. An order the gas pool recorded as a success that never became
a day is money we hold with nothing to show for it, and the list flags it. That
is the one thing on this page to act on without being asked: settle it if a
spot is free, or refund it. Refund only an order more than two days old: the
job above gives it the first spot that opens for a day after its payment's time.

One hole in that flag, named here because the list is what we would act on: it
reads the gas pool's own record, so a payment the pool never finished recording
— the call timed out and the transaction landed later — is not flagged, and
after a hundred newer orders it is off the end of the list. The buyer settling
their own order still works and still revives the day, so this is money found
by a buyer asking rather than by us noticing. Reconciling the pool's
reservations against the orders table would close it.

## What a buyer is protected from

Each of these was a way to pay and get less than a day. They are listed because
a reader deserves to know which ones are closed by code and which by a person.

- **Paying twice for one day.** A hold lapses on a two-minute timer, while a
  payment lands when the chain lands it. A buyer whose SUI arrived after their
  hold ran out saw an unsold coin, and tapping Promote again opened a second
  order at full price. The buy path now looks for their own lapsed order for
  that coin first and revives the day they paid for. While a payment is still in
  flight it sells nothing at all: signing again is the one thing that must not
  happen there. A payment whose answer was lost gets it within minutes, long
  before a node drops the transaction and it would look as if nobody had paid.
- **A fifth day on four spots.** Settling a lapsed hold that nothing had swept
  skipped the capacity check. Settling now sweeps under the same lock the claim
  takes, so a lapsed order is held to the same count as a new one.
- **A late payment for a coin someone else bought since.** Both payments are
  honoured: the late day starts when the last paid one ends.
- **Bytes for a spot the order no longer holds.** Two asks at once from one
  buyer could race: the second fails and releases the hold while the first is
  still building the payment, and the first then handed over bytes anyway.
  Extending the hold now reports whether the hold was still there, and a hold
  that was extended is never released, so the bytes handed over keep their spot.
- **A spot that does not exist.** The payment is built by the server, for a
  fixed amount to a fixed address, and the gas pool checks it again.

The one case left open on purpose: a payment lands while the buyer is away and
every spot fills before they return. No day can be written — there is nowhere to
show it — so the money sits with the order flagged as owed on the operator list,
to settle when a spot frees or to refund. It is visible rather than impossible.

## Where it lives

- The rules, the shapes and the ordering: `packages/core/src/modules/social/contracts/promotions.ts`.
- The orders table: migrations `0219_promoted_coins` and `0228_boost_again`.
- What a coin page shows anyone: `packages/server/src/private/promotion.ts`.
- Which lists the spots apply to: `takesPaidSpots` in
  `packages/server/src/modules/social/home/coins.ts`.
- Buying, settling and a buyer's own list: `packages/server/src/modules/social/promotions/`.
- Placement on Trending: `promotedOrder` in the contract, applied when a Trending
  traversal starts (`trending-pages.ts`), so its later pages keep the same seats.
- The paid coins of the Launches columns: `paidLaneCoins` in
  `packages/server/src/modules/social/home/app-home-filtered.ts`.
- The payment that reaches the gas pool: the `promote` intent in
  `packages/core/src/modules/sponsor/intents.ts`.
