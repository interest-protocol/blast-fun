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

No route moves money out of the treasury. An operator sends every refund. One rule covers
boosts and [coin names](coin-names.md#refund-by-hand): **no money leaves without a claim, and
no refund is done without a transaction that Sui confirms.** A boost that was pulled had its
spot, so it isn't on this list and has no steps: send no money for one without asking Jose.

`GET /api/admin/promotions` lists orders that were paid but never got a day first, with
`owes_attention: true`. The usual cause is that every spot was taken when the payment
settled.

Refunding takes three steps, all at the same address. For its first day Blast still tries
to give the order a free spot, and a refund is refused.

1. **Take the refund on:** `POST` `{ "action": "refund", "promotion_id": …, "note": …,
   "claim": … }`. Say in the note who sends the money. The claim is a new random id
   (`uuidgen`): write it down and show it to nobody, because only it records the payment.
   This closes the order, so it never becomes a boost, and its buyer can buy again.
2. **Send the money,** only after a success. Of several people only one gets it. After an
   error or no answer, send nothing and ask again with the same claim. `REFUND_CLAIMED` means
   that somebody else took it on: `refund_note` says who. Before sending, look at what the
   buyer's wallet received on Sui since the order was made: if the refund is there already,
   send nothing and record that one.
3. **Record it:** `POST` `{ "action": "refund_sent", "promotion_id": …, "digest": …,
   "claim": … }` with the refund's transaction, one transaction for each order. Blast looks it
   up on Sui: it has to have succeeded after the order was made, and to have paid the buyer at
   least what they paid, from another wallet than theirs. This one is safe to repeat. If Sui
   can't be read, nothing changes: try again later, and don't send the money again.

**A wrong transaction, and the order's own was sent:** repeat step 3 with the right one, and
instead of the claim `"replaces":` the `refund_record` from the list, or from the refusal you
get without it.

**A wrong transaction, and this order's money was never sent:** look at the transaction first.
Then do all three steps again, with a new claim, and in step 1 also `"replaces":` the
`refund_record`. That can't be undone: the old transaction never counts for this order again
(`REFUND_REJECTED`), and is free for its own. Two orders that have each other's transactions
are put right in the same way: open one of them again, correct the other, then finish the
first. Both were paid already, so send nothing.

`REFUND_MISSING` means that the same buyer was paid back for a coin name before, and nobody
recorded with which transaction. Record that one first, as the message says. Otherwise one
payment could be shown for two orders. Of several, the one closed first comes first.

`REFUND_USED` names the order that already has the transaction. If it isn't that order's,
correct that order first.

**If the person who took it on can't finish,** somebody else can only when both are true:

1. That person confirms that they sent nothing and will send nothing, and hands over their claim.
2. Sui shows no payment to the buyer since the order was made: look in the treasury's
   transactions, in those of any other wallet that person pays from, and in the buyer's.

Then the new person sends the money and records it with that claim. The note keeps the first
name. If the first person can't be reached, wait: their payment may still be on its way. If
they lost the claim, wait too, and ask Jose: only a change in the database ends it.

**Before the first refund,** stop all payouts, from every wallet, and wait until each transfer
that was already signed or sent is confirmed on Sui or has failed for good. Then ask Jose for
every wallet that ever sent a refund, the treasury and any other, and compare the boosts of
earlier releases with the transactions of all of them, and with what each buyer's wallet
received on Sui since the order was made. Nothing recorded a boost that was paid back, so it
still shows as owed. This query lists them and changes nothing:

```sql
SELECT o.id, o.coin_key, o.buyer_address, o.amount_mist, o.created_at
  FROM mission_control_promoted_coin o
  JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'promote'
 WHERE r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled')
   AND o.refund_started_at IS NULL
 ORDER BY o.created_at;
```

For each one whose money went back already, do step 1 with a note that says so, skip step 2,
and do step 3 with that old transaction. Until all are compared, nobody sends a refund.
If the list of wallets isn't complete, wait.

The check can't tell what a payment was for: an unrelated one to the same buyer, large
enough and made after the order, passes too. So before step 3, open the transaction and make
sure that it is this order's refund: the wallet that sent it, the amount and the time.

Until step 3 the order stays on top of the list with `refund_due: true`, and
`owes_attention` is false so that nobody starts a second refund.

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
