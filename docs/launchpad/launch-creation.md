# Bonding-curve launches

## A replaced launch can still land

A wallet can sign a launch transaction long after we replaced it, because bytes the wallet
pays for never expire. The backend keeps every digest it lets go of and attaches one that
lands to its draft. It cannot attach a late payment, a worker's transaction that lands after
its refund, or a coin built for another deployment.

Those log the error `social.launch_superseded_landed`. **An operator must settle each one by
hand. Nothing refunds it automatically.** Read the digest on chain first, then the draft its
`social_launch_superseded_plans` row names.

Never publish another coin for a draft just because its first digest is missing. A missing
digest does not prove that the coin was not created.

Launches lost before digests were kept have one recovery command. **Only Jose runs it**, from
`packages/server`:

```sh
npm run social:recover-lost-launches               # reads only
npm run social:recover-lost-launches -- --execute  # writes, after a typed confirmation
```

It attaches launches to drafts, and never signs or sends. The first buy it shows is
unverified. `42501` means the login lacks a grant on `chain_read_v1`.

## What a launch costs

Blast charges for a coin or for a post-quantum coin, never both. The
[admin website](../admin/prices.md) sets both prices.

- **A coin** is free until a price is set. The fee is paid inside `create_launch`, so a
  launch that is not created costs nothing. The contract does not ask for it; only our page does.
- **A post-quantum coin** is paid to the worker before the coin is published, so that a
  failed publication can be refunded. The treasury gets what is left after gas. If a handover
  fails on chain, the next one only delivers the coin and the fee stays with the worker.

The agreed price is saved with the publication. **Do not unset `BLAST_LAUNCH_FEE_TREASURY`
while launches are in progress:** a server without it builds nothing for a launch that already
agreed a price.
