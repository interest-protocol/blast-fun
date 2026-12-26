# Quantum mark

The purple atom says a coin was launched with a quantum-safe wallet. A coin
launched on Blast gets it on its own, from the wallet it was launched with, and
nobody can set or remove that by hand. For a coin launched anywhere else, the
admin website's **Quantum marks** page asks for it and the chain decides (Jose,
2026-12-22).

To add one, paste the coin's link or coin type and write a reason. The backend
finds the transaction that published the coin (the first publish of its package,
or the upgrade that added the coin) and checks how the sender signed it:

- signed with an ML-DSA-65 key: the mark is saved with that transaction's digest,
  which is what the atom links to;
- signed any other way: refused, whatever the reason says;
- Sui didn't answer: nothing changes, try again.

A sponsored publish also carries the sponsor's signature. That one never counts:
a quantum-safe signature has to come from the sender's own address, or every
signature has to be quantum-safe. Publishes can be old, so the check reads
Mysten's GraphQL archive, not our full node.

## How it is stored and shown

A row in `social_coin_quantum_proof` (migration `0229_admin_controls`) is the
mark. The view `social_post_quantum_launches` returns those coins beside Blast's
own launches, so every page that shows the atom shows it for both. A coin has one
row there: if Blast launched it, the launch's own. Only Blast
launches have the view's two launch columns; a reader that means launches checks
`published_launch_id`.

Every change appends one `social_operator_log` row (`coin.quantum.set` or
`coin.quantum.clear`, operator `admin-console`, the reason) in the same
transaction.

## Route

`/api/admin/quantum-mark` uses the same private `PRESALE_ADMIN_TOKEN` bearer as
the [check mark](verified-mark.md). `GET` lists the marks, newest first (200).
`POST {target, marked, reason}` adds or removes one:

| Answer | Meaning |
| --- | --- |
| 200 | Saved; `changed` is false when it already was so. |
| 404 | Sui does not know that coin. |
| 409 | The coin was launched on Blast. |
| 422 | The coin was not published with a quantum-safe key. |
| 503 | Sui or the database did not answer. Nothing changed. |

Each added mark costs one operator press three GraphQL reads; removing one costs
none.
