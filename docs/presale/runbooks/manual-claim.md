# Runbook: manual claim

Buyers claim their own tokens or refund in the app; no worker claims for them.
Use this runbook when a buyer cannot claim in the app (a broken page, a lost
session), or to finish a sale for everyone still owed.

`blast_presale::claim<S, Q>(presale, participant)` is permissionless. **Anyone can call it for any participant**, and it always pays the participant, never the caller:

- after a migration, the tokens and any refund;
- after a cancellation, the full refund.

The caller pays gas and receives the storage rebate of the removed commitment field. Network: mainnet. Never use a worker key for a manual call. Sign with an operator wallet that holds only gas.

## 0. Look first

Read the chain. The sale must be `Migrated` or `Cancelled`; otherwise `claim` aborts with `EInvalidLifecycle`:

```ts
import { PresaleClient } from "@interest-protocol/blast-sdk/presale";
const sale = await new PresaleClient(client, identity.presale).getPresale("<id>");
```

## 1. Who is still owed

The sale's `CommitmentKey` dynamic fields are the only source. Do not use an index or a spreadsheet:

```ts
import { bcs } from "@mysten/sui/bcs";
import { normalizeStructTag } from "@mysten/sui/utils";

const keyType = normalizeStructTag(`${identity.presale.originalPackageId}::blast_presale::CommitmentKey`);
const owed: string[] = [];
let cursor: string | null = null;
do {
  const page = await client.core.listDynamicFields({ parentId: "<id>", cursor, limit: 500 });
  for (const field of page.dynamicFields) {
    if (field.$kind === "DynamicField" && normalizeStructTag(field.name.type) === keyType) owed.push(bcs.Address.parse(field.name.bcs));
  }
  cursor = page.hasNextPage ? page.cursor : null;
} while (cursor);
owed.sort();
```

The commitment of one wallet: `getPresaleCommitment(client, "<id>", wallet, identity.presale.originalPackageId)` from the SDK. It returns null once the wallet is claimed.

## 2. Claim

One PTB can carry many claims of one sale. Keep a batch at 100 or fewer, and halve it if the dry run fails on size or gas:

```ts
import { PresaleTransactions } from "@interest-protocol/blast-sdk/presale";

const tx = new PresaleTransactions(identity.presale).claim({
  memeType: sale.memeType,
  quoteType: sale.quoteType,
  presale: { objectId: sale.objectId, initialSharedVersion: sale.initialSharedVersion, mutable: true },
  participants: owed.slice(0, 100),
});
```

Always dry-run first (`client.core.simulateTransaction`), then sign and execute.

- `ENoCommitment` in the dry run means a wallet in the batch was claimed meanwhile. List again (section 1) and rebuild.
- A participant claiming for themselves uses the same call with `participants: [theirAddress]`.

## 3. After

Repeat sections 1 and 2 until the listing is empty. A wallet is never paid twice: a claimed field is gone, and a second `claim` aborts.

If one wallet's claim keeps failing, dry-run it alone and read the error. `CoinDenyListError` means the Quote's issuer has deny-listed the address: the commitment stays safe on chain and can be claimed once the address can receive the coin. Nothing on Blast's side can pay it elsewhere.
