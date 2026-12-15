# Robinhood expansion simulation

The API reads only explicitly released campaign bindings. That list is empty.
There is no signing route. The dev UI preview is local and can run independently.

The worker module uses the shared interruptible Effect poll loop.
It has no process registration, deployment credentials, database or production adapters.
Its inputs must come from independently verified reads before any operational use.

- A campaign belongs to one Sui launch, original coin type and destination chain 4663.
  Keep a unique campaign record and durable job per stage. Reconcile broadcast hashes,
  bridge sequences and destination receipts before retrying. Unknown broadcasts stay pending.
- A sealed authority requires independently verified code and control on both chains.
  A manager address alone is insufficient. Verify the pool and permanent position custody
  before releasing the service fee. Verify ownerOf directly because a direct NFT mint
  can skip the receiver callback. No refund or withdrawal is proposed.
- Quote both venues for the same transferable amount. Include adverse price impact,
  fees, conservative USD conversion bounds and the cost of returning inventory.
  Recheck currentQuote at use time, even between polls. An opportunity is only a simulation. The two swaps cannot settle atomically.
- The server's robinhood/transactions module builds unsigned Sui donations,
  worker dispatch, verifier settlement, NTT returns and V3 liquidity calls for offline rehearsal. Verify rate limits,
  inventory, allowance, delivery quote, peer, chain, market price, metadata-safe
  redemption and code hashes independently before use. Verify token order,
  fee tier, tick spacing and all receipts against the deployment. Reconcile
  and clear outstanding allowances on partial failure.
- The generic Sui vault is proposed in blast-v2-contracts#300. For Robinhood
  pin domain 72, the payment coin and the exact opening terms. Reconcile
  dispatch to the worker before buying inventory or bridging. After dispatch
  the worker controls both budgets. The verifier certifies the LP and releases
  only the fee. Neither step performs any NTT transfer.
  A live deployment still needs audited custody, a metadata-safe outbound and
  return path, market adapters, independent verification, authenticated signers
  and durable recovery for partial execution. This poller cannot submit a trade
  or deploy a token.

Run the simulation tests from the repository root with Node 24 and workspace dependencies.

```sh
node --experimental-strip-types --test apps/workers/src/modules/robinhood/*.test.ts
```
