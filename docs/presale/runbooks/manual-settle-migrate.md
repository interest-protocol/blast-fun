# Runbook: settle, migrate or cancel a presale by hand

`blast-keeper` does this on its own. Step in when a sale's keeper row keeps an
`error_class` while `attempts` grows, or when a funded sale nears its liquidity
deadline. Past that deadline anyone may cancel the sale: buyers are refunded and the
pool is never created.

`settle`, `migrate` and `cancel_unlaunched` need no permission. Sign with an operator
wallet that holds only gas, never with a worker key. Dry-run every transaction
(`client.core.simulateTransaction`) before you sign it.

## 1. Look first

The chain decides, not a database row:

```ts
import { getBlastDeployment, getBluefinPoolCreationFee, migratorsDeployment, presaleDeployment } from "@interest-protocol/blast-sdk/deployments";
import { venueOf } from "@interest-protocol/blast-sdk/migrators";
import { PresaleClient, PresaleTransactions } from "@interest-protocol/blast-sdk/presale";

const deployment = getBlastDeployment("mainnet");
const sale = await new PresaleClient(client, presaleDeployment(deployment)).getPresale("<presale id>");
const venue = venueOf(migratorsDeployment(deployment), sale.venue); // "cetus", "bluefin" or null
// sale.lifecycle, endMs, totalCommitments, raiseTarget, liquidityDeadlineMs, partnerId
```

Then read what the keeper did:

```sql
SELECT fingerprint, kind, attempts, latest_digest, error_class, next_check_at
FROM blast_keeper_actions
WHERE network = 'mainnet' AND object_id = '<presale id>' ORDER BY updated_at DESC;
```

The live row has the current `BLAST_DEPLOYMENT_FINGERPRINT`. If it has a
`latest_digest`, look it up in an explorer. **Send nothing while that transaction may
still land.** Fixing the cause is often enough: the keeper retries on its own.

| `error_class` | What to do |
| --- | --- |
| `keeper-action-unavailable` | Check the Sui node. Then check whether migration is paused on chain (wait for the owner), whether the sale's venue is available, and whether both coins have a shared `Currency` in the Coin Registry. |
| `simulation-failed` | Dry-run the same call to read the abort. A Cetus `factory` abort means Cetus does not allow this quote coin at this tick spacing. Ask Cetus to admit the pair: nothing else can migrate a Cetus sale. |
| `not-submitted` | Nothing was sent. An earlier keeper transaction may be unresolved (wait), the key may lack the gas plus the Bluefin fee (fund it), or the dry run was refused. If the key is funded and `attempts` still grows, migrate by hand before the deadline. |
| `failed`, `unknown` | Look up `latest_digest` before anything else. |
| `awaiting-effects` | A transaction was sent. Wait. |
| `bluefin-fee-unreadable` | Bluefin's configuration changed. Investigate, and never guess the fee. |
| `creation-fee-exceeds-cap` | Bluefin charges more than `BLAST_WORKER_BLUEFIN_CREATION_FEE_CAP_MIST` (0 by default, which refuses any fee). The owner decides whether to raise it. Otherwise migrate by hand. |
| none, and `attempts` does not grow | The key's balance is below the gas budget. Fund it. |

## 2. Settle and migrate

Once `endMs` has passed, an `Open` sale can be settled. If it met its target, settle and
migrate in one transaction, so that a funded sale never sits without a pool. If it missed
the target, or migration is blocked, settle alone:

```ts
const tx = new PresaleTransactions(presaleDeployment(deployment));
const base = {
  saleTokenType: sale.saleTokenType,
  quoteType: sale.quoteType,
  presale: { objectId: sale.objectId, initialSharedVersion: sale.initialSharedVersion },
};
tx.settle(base);

const migration = { ...base, settle: sale.lifecycle === "Open", partner };
tx.migrate({ ...migration, venue: "cetus", cetus: deployment.sharedObjects.cetus! });
tx.migrate({
  ...migration, venue: "bluefin", currency, quoteCurrency,
  bluefinConfig: deployment.sharedObjects.bluefin!.config,
  creationFee: await getBluefinPoolCreationFee(client, deployment),
});
tx.migrate({ ...migration, venue: "aftermathDao", lpType, poolCreation });
```

- `partner` is the shared `Partner` object at `sale.partnerId`, or null. Read its initial
  shared version from the chain. Passing it pays the partner in the same transaction.
- `currency` and `quoteCurrency` are the two coins' shared Coin Registry objects.
  `readRegistryCurrency` in `apps/workers/src/modules/blast-keeper/chain.ts` finds them.
- Bluefin aborts on any amount but its current fee, so read the fee just before you build.
- An Aftermath sale has a `venue` of null. `PresaleClient.getPoolCreation(<digest that
  created the sale>)` gives `lpType` and the pool creation's ID. Its sale token must match
  the sale's.

## 3. A partner left unpaid

A sale can migrate without paying its partner. The keeper pays it later as
`kind = 'presale-partner'`. If that row is stuck, anyone may send
`tx.payProtocolFeesWithPartner({ ...base, partner })`. It pays only what the sale still
holds, so sending it twice does not pay twice.

## 4. After the liquidity deadline

A sale still `Funded` past `liquidityDeadlineMs` can only give refunds. The keeper cancels
it. If it cannot, send `tx.cancelUnlaunched(base)`. Buyers then claim their refunds in the
app, or [by hand](manual-claim.md).

## Find buys that nobody was credited for

When `presale.outcomes` logs `sponsored_commit` `lost`, a sponsored buy landed but counts for
nobody until it is recorded again. Every API server looks for such buys once a minute and
records them, also what an outage or an older release left behind, for 87 days after they landed.
The cleanup deletes every record after 90. If one is still missing an hour after it landed, Discord
gets "Presale buys count for nobody" once an hour. This lists them:

```sql
SELECT r.completed_at, r.presale_id, r.digest, r.privy_did FROM presale_sponsor_reservations r
WHERE r.intent = 'commit' AND r.state = 'executed'
  AND r.completed_at > now() - interval '87 days'
  AND NOT EXISTS (SELECT 1 FROM presale_outcomes o WHERE o.tx_digest = r.digest);
```
