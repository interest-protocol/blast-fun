# Partner API release check

Before a web release goes live, this check issues a real partner key, reads the API and the
docs playground with it, revokes it, and proves that it stops working. It writes to the
production key registry, so run it by hand only with authorization. `npm run
test:partner-live` runs its local tests with made-up credentials.

- `--origin <url>` is the check. The release tool runs it on the staged site before promotion
  and on www.blast.fun after it.
- `--built` ends every Vercel build and calls nothing. It refuses settings the server cannot
  read, and searches `.next` for the values of the build's variables whose names mark a credential
  (`built-secrets.mjs`).
- Run `--origin` against a preview from a trusted machine only. Previews must never hold
  `PRESALE_ADMIN_TOKEN`, `CRON_SECRET`, or production values of `DATABASE_URL`,
  `BLAST_BACKEND_GATEWAY_SECRET` or `BLAST_GATE_SECRET`: any branch can read them.
- The database, backend, gateway secret, Redis namespace and docs registry must all be the
  same system. `BLAST_PARTNER_RELEASE_FIXTURE_UUID` must be reserved in the backend's
  capacity document as `ci-partner-read-api-<UUID>`.
- A failure prints a fixed category and the last HTTP status. `search` with 503
  `indexer-lag` means the indexer is behind: wait for it and run the whole check again.

## Change the partner contract

`contract.json` is the published docs contract. Never edit it: re-pin it from the live docs
site with `node scripts/partner-api-live/pin-contract.mjs <docs commit>`.

To add a field:

1. In blast-v2-docs, run `node scripts/sync-partner-contracts.mjs <blast-fun main checkout>
   <blast-infra branch checkout>`, merge it and wait until docs.blast.fun serves it.
2. Merge and deploy blast-infra.
3. Re-pin here.

To remove a required field, widen a type or add an enum value, do it in two rounds: first
make the field optional or the type wider, go through all three steps, then remove it or
serve the new value and go through them again. Otherwise the old pin fails every release.
