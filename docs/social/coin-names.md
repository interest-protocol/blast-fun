# Coin names

Anyone can pay for a coin's short link, `blast.fun/coin/<name>`, for a year. The public
rules are on [docs.blast.fun](https://docs.blast.fun/launchpad/coin-names/).

## Jose's rulings

- Blast can revoke any name at any time, for any reason and without notice, and a revoked
  name is not refunded.
- Sniping, impersonation and unwanted promotion are handled by revoking and banning, not by
  limiting who can buy.
- One coin can hold many names. Anyone can buy one for any Blast coin, and for a coin on
  Blast's coin list (2026-12-26).
- Names are paid in SUI. They stay closed until a SUI price is set on the admin website.

## Refund by hand

Operators revoke, ban, grant and close refunds on the **Coin names** page of the admin
website. No route sends money. When someone paid but the name was taken or banned first,
the order shows as owed:

1. **Take the refund on:** `POST` `{ "action": "refund", "order_id": …, "note": …,
   "claim": … }` to `/api/admin/coin-names`. Say in the note who sends the money. The claim is
   a new random id that you keep to yourself: only it records the payment. This closes the
   order, so it never turns into a name. After an error or no answer, send nothing and ask
   again with the same claim.
2. **Send the refund** from the treasury, in the coin the order was paid in. An order whose
   `mission_control_coin_name.currency` is USDC is refunded in USDC.
3. **Record it:** `POST` `{ "action": "refund_sent", "order_id": …, "digest": …, "claim": … }`
   with the refund's transaction, one transaction for each order. Blast looks it up on Sui, as
   for [boosts](promoted-coins.md#refund-by-hand). Mistakes, and a person who can't finish, are
   handled as there too.

Until step 3 the order stays on top of the list with `refund_due: true`. The admin website
shows it as refunded, with a note that starts "Not sent yet", so that nobody pays it twice.
Before sending the money of an order closed earlier, look in the treasury's transactions
whether it went out already.

The website's own button marks an order refunded in one step, for money that was sent
before. Until it is pressed, the order can still turn into a name. When its note names a
whole transaction id, Blast checks and records that one too, and closes the order only if it
paid the buyer and no other refund to them misses its transaction. Without one, the order stays on top of the list with
`refund_transaction_missing: true` and a note that starts "Transaction missing", until step 3
is done for it. Meanwhile no other refund to that buyer can be recorded. If several miss
theirs, start with the one closed first.

**Before the first refund is recorded,** do that for the names closed in earlier releases.
They are on the same list, or read them with this query, which changes nothing:

```sql
SELECT o.id, o.name, o.amount_units, o.currency, o.refunded_at, o.refund_note
  FROM mission_control_coin_name o
 WHERE o.refunded_at IS NOT NULL AND NOT o.refund_announced
   AND NOT EXISTS (SELECT 1 FROM mission_control_order_refund f WHERE f.order_id = o.id)
 ORDER BY o.refunded_at;
```

Find each payment in the treasury's transactions. If there is none, or it paid less than the
order cost, leave the order on the list and ask Jose. If Jose wants it paid, Jose names the one
person who sends it; nobody else does.

Record refunds only while every API server knows these steps: not in the middle of a release,
and not after going back. An older API checks no transaction, and its list shows a closed
order as refunded even when its money was never sent, so finish those refunds first. The
recorded transactions stay in the database: `db:reset` keeps them, and one from an older
checkout fails without changing anything.

Unbanning a name gives it to a buyer who paid in the last seven days and was not refunded.
Look for one before you unban. A payment nobody can confirm is settled as for
[boosts](promoted-coins.md#a-payment-nobody-can-confirm).

The treasury is Blast's multisig,
`0x818d6d7026632f82367a9ca2413a5bb28aeec2a1b8dedca919ef812577b4d0a2`.

## Do not roll back

Never roll the API back to a version that sold names in USDC. It shows a refund of 1 SUI as
1,000 USDC. Set `BLAST_COIN_NAMES_PAUSED=1` and fix forward. Names already paid for keep working.
