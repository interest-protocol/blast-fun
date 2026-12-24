# Runbook: claim a presale by hand

Buyers claim their own tokens or refund in the app, and no worker claims for them.
Use this when a buyer cannot claim in the app, or to pay everyone still owed.

Anyone can call `claim` for any participant. It always pays the participant, never
the caller, and never twice. Sign with an operator wallet that holds only gas,
never with a worker key.

```ts
import { bcs } from "@mysten/sui/bcs";
import { normalizeStructTag } from "@mysten/sui/utils";
import { getBlastDeployment, presaleDeployment } from "@interest-protocol/blast-sdk/deployments";
import { PresaleClient, PresaleTransactions } from "@interest-protocol/blast-sdk/presale";

const deployment = presaleDeployment(getBlastDeployment("mainnet"));
const sale = await new PresaleClient(client, deployment).getPresale("<presale id>");
```

1. `sale.lifecycle` must be `Migrated` or `Cancelled`. Anything else aborts with
   `EInvalidLifecycle`.
2. List who is still owed from the chain. Never use an index or a spreadsheet. For one
   wallet, `PresaleClient.getCommitment(presaleId, wallet)` returns null once it is claimed.

   ```ts
   const keyType = normalizeStructTag(`${deployment.originalPackageId}::blast_presale::CommitmentKey`);
   const owed: string[] = [];
   let cursor: string | null = null;
   do {
     const page = await client.core.listDynamicFields({ parentId: sale.objectId, cursor, limit: 500 });
     for (const field of page.dynamicFields)
       if (field.$kind === "DynamicField" && normalizeStructTag(field.name.type) === keyType)
         owed.push(bcs.Address.parse(field.name.bcs));
     cursor = page.hasNextPage ? page.cursor : null;
   } while (cursor);
   ```

3. Claim up to 100 wallets in one transaction. Dry-run it (`client.core.simulateTransaction`),
   then sign and send. Halve the batch if the dry run fails on size or gas.

   ```ts
   const tx = new PresaleTransactions(deployment).claim({
     saleTokenType: sale.saleTokenType,
     quoteType: sale.quoteType,
     presale: { objectId: sale.objectId, initialSharedVersion: sale.initialSharedVersion },
     participants: owed.slice(0, 100),
   });
   ```

4. List again and repeat until nobody is owed.

`ENoCommitment` means a wallet in the batch was claimed meanwhile: list again.
`CoinDenyListError` means the quote coin's issuer blocked that address. Leave it out of
the batch. Its commitment stays safe on chain and can be claimed once the issuer unblocks
the address. Blast cannot pay it anywhere else.
