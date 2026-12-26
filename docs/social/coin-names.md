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

1. Send the refund from the treasury, in the coin the order was paid in. An order whose
   `mission_control_coin_name.currency` is USDC is refunded in USDC.
2. Mark the order refunded, with a note. Until then it can still turn into a name.

Unbanning a name gives it to a buyer who paid in the last seven days and was not refunded.
Look for one before you unban. A payment nobody can confirm is settled as for
[boosts](promoted-coins.md#a-payment-nobody-can-confirm).

The treasury is Blast's multisig,
`0x818d6d7026632f82367a9ca2413a5bb28aeec2a1b8dedca919ef812577b4d0a2`.

## Do not roll back

Never roll the API back to a version that sold names in USDC. It shows a refund of 1 SUI as
1,000 USDC. Set `BLAST_COIN_NAMES_PAUSED=1` and fix forward. Names already paid for keep working.
