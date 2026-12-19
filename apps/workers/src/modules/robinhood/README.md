# Robinhood liquidity launch

The API release list is empty. The worker has no signing credentials, process registration,
database or production receipt reader. The development screen runs independently.

## Budget and order

1. Bind the approved Sui launch, original coin, campaign, worker and Robinhood recipient.
   Check the source vault, destination chain 4663 (Wormhole domain 72), native Sui USDC
   and canonical Robinhood WETH. Read `WETH9()` from the independently verified V3 position
   manager on that chain and compare it with the registered quote token. Check
   that the quote leg is available before committing
   capital. Fresh independent ETH price bounds must cover the exact input size.
2. Verify deployment and sealed authority on both chains before dispatch. The operator
   needs native gas on both chains upfront. The service fee is retained on Sui until
   independent settlement pays the treasury. It cannot sponsor the initial deployment.
3. Dispatch the liquidity budget once. For example, 225 USDC leaves 25 in the vault
   and pays 200 to the worker. From this point the worker can lose or divert the funds.
   No capital is reserved for trading. Donations are final.
4. Quote half of the liquidity budget, rounded down in USDC atoms, using
   [NEAR Intents 1Click](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/making-a-request).
   Request native ETH on Robinhood. The Sui worker is the recovery address for a failed
   swap. This is separate from campaign donations. The adapter verifies the provider
   signature and checks the exact request, expiry, minimum and independent price floor.
   It only requests dry quotes. Neither a quote nor a deposit is a delivery receipt.
5. The remaining USDC is for the meme purchase on Sui. Verify the NTT transfer and
   the actual destination token balance independently of the ETH leg. Reconcile
   bridge sequences, token identities, decimals, amounts, recipients and finality.
6. Verify enough operator gas remains available, wrap only the ETH intended for the
   position, and reprice both balances against the Sui market. Account for slippage,
   fees, leftovers and price impact before minting the full-range V3 position into
   permanent custody. The verifier checks the pool and NFT owner directly before
   certifying settlement. The worker ends on completion or conflict.

## Operations

The interruptible worker issues at most one quote per eligible pass. Timeouts and
unverified responses are unavailable. A pending transfer blocks further requests.
Use durable, per-campaign receipts and reconcile ambiguous broadcasts before retrying.
The unsigned transaction helpers cover donation, dispatch, verifier settlement, NTT
return and V3 liquidity. Recovery, live swaps, authenticated NTT delivery and return
after a metadata edit, operator custody and independent verification still require
release evidence. No transaction is signed or broadcast here.

Run the tests from the repository root with Node 24 and workspace dependencies.

```sh
node --experimental-strip-types --test apps/workers/src/modules/robinhood/*.test.ts
```
