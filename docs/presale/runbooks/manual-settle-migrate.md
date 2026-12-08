# Runbook: manual settle and migrate, and the cancel after the deadline

This runbook is for operators. Use it when `blast-keeper` ([worker contract](../../deploy/workers.md)) cannot settle or migrate a sale. Signs you need it: the sale's `blast_keeper_actions` row (step 0.2) keeps an `error_class` and a growing `attempts` count, or a funded sale nears its `liquidity_deadline_ms` unmigrated.

`settle`, `migrate` and `cancel_unlaunched` are permissionless. Any funded wallet can send them; no capability is needed. Network: mainnet. Never use a worker key for a manual call. Sign with an operator wallet that holds only gas.

## 0. Look first

1. Read the chain. The chain decides, not a database row:

   ```ts
   import { PresaleClient } from "@interest-protocol/blast-sdk/presale";
   const presales = new PresaleClient(client, identity.presale); // identity: PRESALE_DEPLOYMENT_MANIFEST
   const sale = await presales.getPresale("<id>");
   // sale.lifecycle, sale.endMs, sale.totalCommitments, sale.raiseTarget, sale.liquidityDeadlineMs, sale.migrationWitness
   ```

2. Read the keeper's row: `SELECT fingerprint, attempts, latest_digest, error_class, next_check_at FROM blast_keeper_actions WHERE network = 'mainnet' AND kind = 'presale' AND object_id = '<id>' ORDER BY updated_at DESC;`. The row whose `fingerprint` matches the current `BLAST_DEPLOYMENT_FINGERPRINT` is the live one. If `latest_digest` is set, look it up on an explorer. **Do not send anything while that transaction may still land.**
3. Find the cause from `error_class` (section 3). The keeper's logs name only the error type, so dry-run the call yourself to see an abort. Often fixing the cause is enough, and the keeper closes the sale on its next pass. Use the manual path only when it cannot.

## 1. Settle (lifecycle `Open`, `now >= end_ms`)

With the raise met, settle and migrate in **one** PTB, so a funded sale never sits unmigrated:

```ts
import { PresaleCalls } from "@interest-protocol/blast-sdk/presale";
import { Transaction } from "@mysten/sui/transactions";

const calls = new PresaleCalls(identity.presale);
const types = { memeType: sale.memeType, quoteType: sale.quoteType };
const presale = { objectId: sale.objectId, initialSharedVersion: sale.initialSharedVersion, mutable: true as const };
const tx = new Transaction();
tx.add(calls.settle({ ...types, presale }));
// then the venue's migrate (section 2), added to the same `tx`
```

With the raise missed, or with the migration known to be blocked, send `settle` alone: `new PresaleTransactions(identity.presale).settle({ ...types, presale })`. A missed raise is then `Cancelled`, and participants are refunded through claims, which buyers make in the app (by hand: [manual-claim.md](manual-claim.md)). A met raise is `Funded`; migrate next.

Always dry-run first (`client.core.simulateTransaction`), then sign and execute.

## 2. Migrate (lifecycle `Funded`)

The venue is the sale's recorded migration witness. `calls.migrationWitnessType("cetus")` or `("bluefin")` equals `sale.migrationWitness`.

**Cetus.** Pass the identity's Cetus objects:

```ts
const cetus = identity.venues.cetus!;
tx.add(calls.migrateCetus({
  ...types, presale,
  cetusConfig: { ...cetus.globalConfig, mutable: false },
  cetusPools: { ...cetus.pools, mutable: true },
  burnManager: { ...cetus.burnManager, mutable: true },
}));
```

**Aftermath DAO venue.** Neither build here fits a sale whose venue is the Aftermath DAO presale venue. Pick the build the way the keeper's `preparePresale` does (`apps/workers/src/modules/blast-keeper/jobs.ts`):

- **The one reserved sale `kares.ts` names** (`karesReady(sale, pool_creation_id)` is true; the keeper's `kares-migrate`). Build `karesMigration` from `apps/workers/src/modules/blast-keeper/kares.ts` (`settle` true only while the sale is still `Open`), dry-run it, and pass its events to `karesPoolSimulated` from the same file. Send it only when that returns true: it checks every payout byte for byte and the pool's `Migrated` event. If it returns false, do not send; ask the owner. Never use this build for any other sale: its objects are fixed.
- **Any other sale on that venue** (the keeper's `presale-vendor-migrate`). Read the sale's pool-creation reservation (`pool_creation_id`) and check that its sale token type and package witness match the sale; the keeper refuses on a mismatch. Then build, as `keeperTransaction` in `apps/workers/src/modules/blast-keeper/transactions.ts` does:

  ```ts
  const tx = new PresaleTransactions(presaleDeployment(deployment)).migrate({
    saleTokenType, quoteType, presale,
    venue: "aftermathDao", lpType: reservation.lpType, poolCreation,
    settle: sale.lifecycle === "Open", // settle and migrate together, as in section 1
  });
  ```

  This call builds its own transaction, so do not add a separate `settle` from section 1. Dry-run it and send it alone.

**Bluefin.** Pay exactly Bluefin's current SUI pool-creation fee (`config::get_pool_creation_fee_amount<SUI>`). Read it just before you build. Bluefin aborts on any other amount.

1. **Read the fee** from the identity's Bluefin `GlobalConfig`, with nothing but the SDK and `@mysten/sui`:

   ```ts
   import { bcs } from "@mysten/sui/bcs";
   const field = (parentId: string, key: string) =>
     client.core.getDynamicField({ parentId, name: { type: "0x1::string::String", bcs: bcs.string().serialize(key).toBytes() } });
   const table = (await field(identity.venues.bluefin!.globalConfig.objectId, "pool_creation_fee")).dynamicField.value;
   const tableId = bcs.struct("Table", { id: bcs.Address, size: bcs.u64() }).parse(table.bcs).id;
   const entry = (await field(tableId, "0000000000000000000000000000000000000000000000000000000000000002::sui::SUI")).dynamicField.value;
   const fee = BigInt(bcs.u64().parse(entry.bcs));
   ```

   If a field is missing, Bluefin's configuration has changed. Stop and investigate; never guess the fee.
2. **Read the currencies.** Each is the shared `Currency<T>` at its Coin Registry address. Get the address with `deriveObjectID("0xc", "0x2::coin_registry::CurrencyKey<T>", new Uint8Array([0]))` from `@mysten/sui/utils`. Then read the object's initial shared version with `client.core.getObject`. That gives `memeCurrency` and `quoteCurrency` as `{ objectId, initialSharedVersion }`.
3. **Build:**

   ```ts
   const [creationFee] = tx.splitCoins(tx.gas, [tx.pure.u64(fee)]);
tx.add(calls.migrateBluefin({
  ...types, presale,
  memeCurrency: { ...memeCurrency!, mutable: false },
  quoteCurrency: { ...quoteCurrency!, mutable: false },
  bluefinConfig: { ...identity.venues.bluefin!.globalConfig, mutable: true },
  creationFee: creationFee!,
}));
```

From a web checkout only, `apps/workers/src/modules/blast-keeper/chain.ts` has the same reads as the keeper: `readBluefinFee` and `readRegistryCurrency`. They need the checkout's TypeScript import hooks (`node --import ./scripts/test-tsx-hooks.mjs`), so an operator script outside the repository should use the steps above.

For `migrate` alone, `PresaleTransactions.migrateCetus(…)` and `PresaleTransactions.migrateBluefin({ …, creationFee: fee })` build the same calls.

**A partnered sale** (`sale.partnerId` is set, generation 2): its migration holds Blast's raise fee until `blast_presale::pay_protocol_fees_with_partner` pays the partner its cut and Blast the rest. Pay it in the same PTB, right after the venue's migrate, as the keeper does. The partner is the shared `blast_partners::Partner` at `sale.partnerId`; read its initial shared version from the chain (`client.core.getObject`), never from anywhere else:

```ts
tx.add(calls.payProtocolFeesWithPartner({ ...types, presale, partner: { objectId: sale.partnerId, initialSharedVersion: partnerVersion, mutable: false } }));
```

`PresaleTransactions.migrateCetus`, `migrateBluefin`, `migrateAftermath` and `settleAndMigrateAftermath` take the same `partner` and append it for you.

### Paying a partner after migration

A sale can migrate with its partner still unpaid (`unpaidProtocolQuote` is set), for example when someone migrated it without the payout. `blast-keeper` pays it as its own action (`kind = 'presale-partner'` in `blast_keeper_actions`) and retries on failure. Pay by hand only when that row is stuck, for example on a deny-listed partner recipient. Anyone may pay it, once. Check `client.core.getObject` of the sale still shows `unpaid_protocol_quote` set, then, after a dry run:

```ts
new PresaleTransactions(identity.presale).payProtocolFeesWithPartner({ ...types, presale, partner: { objectId: sale.partnerId, initialSharedVersion: partnerVersion, mutable: false } })
```

It aborts with `EWrongPartner` for any partner but the sale's, and `ENoPartnerPayout` once paid.

## 3. When migration is blocked

The keeper writes one of these to the row's `error_class` and retries with backoff.

| `error_class` | What to do |
| --- | --- |
| `keeper-action-unavailable` | The keeper could not prepare the call, or a node read failed. Check the node, then check by hand, in this order: the deployment's migration is paused on chain (wait for the owner); the sale's recorded venue is unavailable or unsupported (compare `sale.migrationWitness` with the deployment's venues); the Meme's or Quote's Coin Registry `Currency` is not shared yet (finalize its registration). |
| `simulation-failed` | The dry run aborted. Dry-run the same migrate yourself (section 2) to read the abort. A Cetus `factory` abort means the Quote is not in Cetus's permission-pair allowlist at the sale's tick spacing: ask Cetus to admit the pair, and the keeper's backoff then migrates it. Nothing else can migrate a Cetus sale. |
| `not-submitted` | Nothing was sent, and the row does not say why. Either an earlier keeper transaction is still unresolved (wait); the key's balance covers the gas budget but not gas plus the Bluefin fee (fund it, [worker contract](../../deploy/workers.md)); or the dry run was refused before signing: it timed out, used more than the gas budget, or (a sale with its own admission check) its events did not match what the keeper expects. Dry-run the migrate (section 2): if it succeeds but `attempts` keeps growing while the key is funded and idle, waiting will not fix it, so migrate by hand before `liquidity_deadline_ms`. |
| No `error_class`, `attempts` not growing, sale still due | The key's address balance is below the gas budget, so the keeper does not try. Fund it. |
| `failed`, `unknown` | Look up `latest_digest` on an explorer before doing anything. |
| `awaiting-effects` | A transaction was sent and its effects are not read yet. Wait; do not send anything. |
| `bluefin-fee-unreadable` | Check the Bluefin `GlobalConfig` and its `pool_creation_fee` table. The keeper reads it again on every attempt. |
| `creation-fee-exceeds-cap` | Bluefin's fee is above `BLAST_WORKER_BLUEFIN_CREATION_FEE_CAP_MIST`. Raise the setting on the owner's decision and restart the keeper, or migrate by hand (section 2). |

Watch `liquidity_deadline_ms`. Once it passes, anyone may cancel the sale. Participants are then refunded, and the pool is never created.

## 4. After the deadline: anyone may cancel

From `liquidity_deadline_ms`, a sale still `Funded` can be cancelled by **anyone**:

```ts
new PresaleTransactions(identity.presale).cancelUnlaunched({ ...types, presale })
```

This is the participants' refund exit. `blast-keeper` sends it on its own once the deadline passes; send it by hand only when the keeper cannot. Before the deadline it aborts (`ELiquidityDeadlineNotReached`). After it lands, participants claim their refunds.

## 5. Afterwards

The keeper reads the chain on its next visit and stops retrying the sale. Write the digest, the operator and the reason in the incident log.
