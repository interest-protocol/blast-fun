# Boosted coins

Someone pays SUI and a coin holds one of the paid spots on Trending for a day. Traders
read **Boosted**; the code says promotion. It has nothing to do with the leverage product
called Boosts.

## Jose's rulings

- Spot 1 is never for sale. Money buys spots 2 to 5 only.
- A boosted coin is the same card as every other coin, with a Boosted tag that says
  someone paid. No paid coin is ever shown without the tag.
- Paying never costs a coin its place: a coin that earned a better spot keeps it.
- The same day also counts in the coin's own Launches column.
- A paid spot never overrides a trader's own sort or filter.
- We do not watch the buyer's wallet. They may sell.
- A coin can be paid for at most one day ahead, so nobody holds a spot for weeks.
- A boost buys no exception: a coin Trending would hide stays hidden, and its day keeps running.

## Stop sales, or stop one boost

`BLAST_PROMOTIONS_PAUSED=1` stops new sales. Days already paid for keep running, because
the money arrived and the day is owed.

To pull one boost, use `/api/admin/promotions`: `POST` its `promotion_id` and a `reason`.
The buyer reads the reason. It leaves the lists within about half a minute.

## Refund by hand

No route moves money out of the treasury. An operator sends every refund.

`GET /api/admin/promotions` lists orders that were paid but never got a day first, with
`owes_attention: true`. The usual cause is that every spot was taken when the payment
settled.

**Close the order first, then send the money.** `POST` `{ "action": "refunded",
"promotion_id": …, "note": … }` to the same address. If the answer is an error, send
nothing and read the list again: the order got its day, or `refunded_at` and `refund_note`
say it was closed before. A closed order never becomes a boost, and its buyer can buy
again. One left open can still get a free spot for a day after its payment, and at any
time if its buyer comes back.

## A payment nobody can confirm

`social.sale_payment` with `outcome: "unknown"` for a few minutes means the Sui node is
not answering. If it goes on, a payment is stuck: nodes drop a transaction after about 14
days, so after a week a missing one no longer proves that nobody paid. Until it is
settled, its buyer cannot buy that boost or any coin name.

1. Look the payment's digest up in an explorer.
2. Change its `presale_sponsor_reservations` row only while the row is still `submitted`
   or `unconfirmed`.
3. If it was paid, set `executed` with `effects_status = 'success'`, `gas_used` and
   `completed_at`. If nobody paid, set `expired`.

The buyer's next try then gives them what they paid for, or sells it to them.

## Roll back

Unset `BLAST_PROMOTION_TREASURY` before you roll the API back, so that an older server sells
nothing. While a refund is less than a day old, the older server's job that settles payments
may log an error each minute: the database refuses to turn that order into a boost.
