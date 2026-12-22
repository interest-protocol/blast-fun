# The presale fee

Blast's Create presale page charges 10 SUI for a presale (`PRESALE_FEE_MIST`).
It exists so that few people make one (Jose, 2026-12-22).

- **Only our page asks for it.** The contract has no such fee. The page sends
  `presale_fee` with every publish step, and a request that names none pays
  none, so an older page keeps working and is never charged by surprise.
- **It is paid inside the transaction that creates the presale**, from the
  creator's own SUI. A presale that is not created costs nothing.
- The first step, which publishes the coin, already refuses a wallet that holds
  less than the fee (`409 insufficient_balance`, `reason: "presale_fee"`).
  This is one balance read of the presale node for each publish.
- Blast still pays the network fees.

| Setting | Meaning |
|---|---|
| `BLAST_PRESALE_FEE_TREASURY` | The Sui address that receives the fee: Blast's treasury multisig, the same one as `BLAST_COIN_NAME_TREASURY`. While it is unset, a request that names the fee answers `503 service_unavailable`; it is never published for free. |

Set the address on `blast-backend-api` before a page that sends `presale_fee`
is released.
