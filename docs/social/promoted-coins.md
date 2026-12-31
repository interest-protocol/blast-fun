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

Refunding takes three steps, all at the same address. For its first day Blast still tries
to give the order a free spot, and a refund is refused.

1. **Close the order:** `POST` `{ "action": "refund", "promotion_id": …, "note": … }`. Say
   in the note who sends the money. A closed order never becomes a boost, and its buyer
   can buy again.
2. **Send the money,** only after a success. After an error or no answer, send nothing and
   read the list. `refund_started_at` with your own note means that you closed it; with
   someone else's, ask them.
3. **Record it:** `POST` `{ "action": "refund_sent", "promotion_id": …, "digest": … }` with
   the refund's transaction, one transaction for each order. Blast looks it up on Sui: it has
   to have succeeded after the order was made, and to have paid the buyer at least what they
   paid, from another wallet than theirs. This one is safe to repeat. If Sui
   can't be read, nothing changes: try again later, and don't send the money again.

To correct a wrong transaction, send the right one with `"replaces":` the `refund_record`
from the list, or from the refusal you get without it.

`REFUND_MISSING` means that the same buyer was paid back for a coin name before, and nobody
recorded with which transaction. Record that one first, as the message says. Otherwise one
payment could be shown for two orders. Of several, the one closed first comes first.

`REFUND_USED` names the order that already has the transaction. If it isn't that order's,
correct that order with its own transaction, then record this one. If its own is on yet
another order, or its money was never sent, open its refund again first: step 1 with
`"replaces":` its `refund_record`. That frees the transaction, and the answer has the
`refund_record` that step 3 then replaces. Look at the transaction first: once a refund is
opened again, the one it had never counts for that order any more (`REFUND_REJECTED`).

**Send money for it only after your own step 1 succeeded,** as for a first refund. Of several
operators only one gets a success, and `refund_note` says who. Then, before you send, look in
the treasury's transactions whether its money went out already.

**If the person in the note can't finish,** someone else can take over, for a first refund too:

1. Ask them to stop. The system can't stop them: all operators use the same key.
2. Look on Sui whether anyone sent the buyer the money since the order was made: in the
   treasury's transactions, in those of any other wallet that person pays from, and in the
   buyer's. If it was sent, only record it.
3. If nothing was sent, and that person says so too or can't be reached, tell the other
   operators that you send it now. Then send it, and record it with the `refund_record` from
   the list if there is one. The note keeps the first name.

The check can't tell what a payment was for: an unrelated one to the same buyer, large
enough and made after the order, passes too. So copy the id from the refund itself.

Until step 3 the order stays on top of the list with `refund_due: true`, and
`owes_attention` is false so that nobody starts a second refund. Before sending the money of
an order closed earlier, look in the treasury's transactions whether it went out already.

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
nothing. An API from before the refund steps lists refunded orders as owed again: send no
refund until the newer API is back. The transactions recorded for refunds stay in the database,
in one list with those of [coin names](coin-names.md#refund-by-hand).
