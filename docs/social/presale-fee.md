# The presale fee

Blast's Create presale page charges for a presale, so that few people make one
(Jose, 2026-12-22). The [admin website](../admin/prices.md) sets the price in
whole SUI; until it sets one, a presale costs 10 SUI (`PRESALE_FEE_DEFAULT_SUI`).

- **Only our page asks for it.** The contract has no such fee. The page sends
  `presale_fee`, in MIST, with every publish step, and a request that names none
  pays none, so an older page keeps working and is never charged by surprise.
- **Nobody pays a price they did not see.** The page gets the price with its
  first read (`presaleFeeMist`, for a page that asks with `presale_fee=1`). When
  the price moved since, publishing answers `409 price_changed` with the current
  `presale_fee`, and the page shows that one before the creator tries again.
- **A presale keeps the price it began with.** The price agreed when the coin is
  published is saved with that approval (`presale_fee_mist`, migration
  `0231_presale_price`), and the last step accepts it whatever a presale costs by then.
- **It is paid inside the transaction that creates the presale**, from the
  creator's own SUI. A presale that is not created costs nothing.
- The first step, which publishes the coin, already refuses a wallet that holds
  less than the fee (`409 insufficient_balance`, `reason: "presale_fee"`).
  This is one balance read of the presale node for each publish.
- Blast still pays the network fees.

| Setting | Meaning |
|---|---|
| `BLAST_PRESALE_FEE_TREASURY` | The Sui address that receives the fee: Blast's treasury multisig, the same one as `BLAST_COIN_NAME_TREASURY`. While it is unset the page gets no price, and a request that names the fee answers `503 service_unavailable`; it is never published for free. |

Run the migration before this code, and set the address on `blast-backend-api`
before a page that sends `presale_fee` is released.
