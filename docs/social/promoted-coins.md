# Promoted coins

Someone pays SUI and their coin holds one of Trending's paid spots for a day.
This is the second way to pay us for attention, and it is not a Boost: nothing
is borrowed and nothing is leveraged. It is an ordinary purchase of an ordinary
row in an ordinary list.

## What a trader sees

Spot 1 on Trending is never for sale. The coin at the top is always the one
that earned it. Money reaches spots 2, 3, 4 and 5, and four coins can hold a
paid spot at once.

A promoted coin is the same card every other coin gets. It carries one small
gold star and a gold edge, beside the helmet and the verified check the row
already uses, and nothing else: no separate card, no label across the row, no
word. A trader who wants to know taps the star. The order of everything else is
untouched, and the rows a promoted coin passes each move down one.

The mark is the approved design and is not on screen yet: the buying, the
payment and the placement ship first, and the star, the edge and the buy control
on the coin page ship with the coin registry work. Until then a promoted coin
takes its paid spot without a mark.

A promoted coin that already ranks inside the first five on its own keeps the
place it earned. It is never moved down and never shown twice, and the spot it
holds is not sold to anyone else.

Paid spots apply to the list Home opens on and nothing else. Sort by anything,
filter by anything, open Graduating or New, and the order is the one the trader
asked for. A paid spot never overrides a trader's own choice.

They are bound to whatever Home opens on, not to the word Trending, and that is
deliberate: if the default list ever changes, the paid spots follow it, because
what was sold is the attention of a trader who has just arrived.

We do not watch the buyer's wallet. If they sell, they sell; they can sell
anywhere. The day they paid for runs its course.

## What it costs

25 SUI for 24 hours, four spots at a time. The price, the number of spots and
the length of a day are configuration (`BLAST_PROMOTION_PRICE_SUI`,
`BLAST_PROMOTION_SPOTS`, `BLAST_PROMOTION_HOURS`), so the price can move without
a deploy. Every order records which price list it was bought from, so changing
the price never rewrites what an old order cost. The spots setting can only
narrow what the product allows; it can never add a spot, and never spot 1.

`BLAST_PROMOTION_TREASURY` is the Sui address every payment is sent to. While it
is unset, nothing can be bought: a deployment with nowhere to be paid never
sells a promotion.

## Which coins can be promoted

Paying does not buy an exception to anything. A coin can hold a paid spot only
if Trending would show it anyway:

- Home has to know the coin. Nobody can promote a coin that does not exist.
- It is not Blast dust — the same $1,000 line Home already applies — so money
  cannot put an empty coin in front of traders.
- It is not a Test SUI launch, which Home hides from everyone.
- It is not promoted already, and nobody else is paying for it right now.
- It passes the same content policy as the automatic highlight: no slur, no
  founder name, nothing sexual.

A coin that already holds a spot cannot be bought again until its day ends.

One limit worth stating plainly: a paid spot can only lift a coin the list
already holds. Eligibility checks the coin against the 24-hour window, which is
the one Home opens on, so a promoted coin always sits in that list. In a
narrower window a quiet coin can fall under the dust line Home applies to every
list, and there it keeps no spot — the day still runs, and the spot is there in
the window the trader arrives on.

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

There is one case where a payment arrives and no day can be given: the hold
lapsed, the buyer came back later, and by then all four spots were taken. A
fifth paid day would be a spot we cannot show, so the order stays as it is and
the operator list flags it. Either a spot frees and settling works, or the
buyer is refunded. This is rare by construction — a hold lives as long as its
payment can execute — but it is money we hold, so it is visible rather than
silent.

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

Before any of that, the buyer's own read says what a spot costs today, how long
a day lasts, how many spots there are, how many are taken and when the next one
frees up, together with the promotions they have bought. While promotions are
closed there is no offer in that answer, which is how the Promote control knows
not to offer one.

Because the payment is the buyer's own coins going to one address and nothing
else, it is shaped exactly like a withdrawal, and the gas pool checks it with
the withdrawal policy — a second check on bytes the server itself built.

## Rolling it out

The reads have a switch of their own, `BLAST_PROMOTED_SPOTS_READ=1`, and it is
off until the migration is on the database that service reads. Code reaches a
deployment before a migration does, and Home does not read the database our
migrations run on: Home's reads go to the read replica, and the Dev Home
publisher reads a replica migrated from `main`. A read of a table that is not
there fails inside Home's transaction, which takes its whole snapshot down —
not just the paid spots. So selling and showing are separate switches, and the
order is: migrate, then turn the read on, then set a treasury and sell.

Nothing is sold while the read is off, even with a treasury set and a price in
place: a deployment that takes 25 SUI for a spot it cannot display is selling
nothing. The buying route answers `closed`, exactly as it does while
promotions are paused. Days already paid for are not affected — settling a
payment that already happened never asks this, and placement begins the moment
the read is on.

## Load

Placement costs one database read per window for the whole fleet, shared the
same way Home's other public reads are, not one read per tab. The read returns
at most a handful of rows. Buying reads one coin's facts and dry-runs one
payment, which is why those checks live on the buying route and never on the
list. Four promotions a day cannot add a measurable request rate.

## Operating it

`BLAST_PROMOTIONS_PAUSED=1` stops selling. Nothing more can be bought, and the
days already paid for keep running, because the money arrived and the day is
owed.

To stop one of those, an operator pulls it with a reason, at
`/api/admin/promotions`: `GET` lists the live promotions and the recent orders,
and `POST` with a promotion id and a reason ends one. The day stops in the
database immediately, and leaves the lists within the ten seconds a shared Home
read is cached for — not instantly, but within one refresh. The reason is what
the buyer is shown. At most four run at a time, so stopping the product
completely is the switch plus up to four pulls.

What is owed back after a pull is sent by hand. No route moves money out of the
treasury.

The `GET` list also carries, for every recent order, what the gas pool recorded
for its payment. An order the gas pool recorded as a success that never became
a day is money we hold with nothing to show for it, and the list flags it. That
is the one thing on this page to act on without being asked: settle it if a
spot is free, or refund it.

## Known follow-ups

- The star, the gold edge and the Promote control, with the coin registry work.
- What a spot costs is public information behind a signed-in read today. Once
  the Promote control ships on every coin page, split the offer out so it is a
  cached public read rather than two primary queries per signed-in page.

## Where it lives

- The rules, the shapes and the ordering: `packages/core/src/modules/social/contracts/promotions.ts`.
- The orders table: migration `0185_promoted_coins`.
- Which lists the spots apply to: `promotedLift` in
  `packages/server/src/modules/social/home/coins.ts`. The same function decides
  it for the HTTP page and for the live rank the browser re-orders by, so the
  two cannot disagree.
- Buying, settling and a buyer's own list: `packages/server/src/modules/social/promotions/`.
- Placement on Trending: `promotedOrder` in the contract, applied by `pageOf`.
- The payment that reaches the gas pool: the `promote` intent in
  `packages/core/src/modules/sponsor/intents.ts`.
