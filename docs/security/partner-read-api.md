# Partner read API: operator notes

Partners read the [public docs](https://docs.blast.fun/developers/partner-api/). This page
holds what they do not see.

## Keys

Manage keys at `https://admin.blast.fun/partner-keys`, or from `apps/web` with
`npm run partner:api-keys`. Send a key privately. It is shown once.

**Rotate:**

1. Issue a second key under the same partner.
2. **Give it the old key's policy.** A new key starts on the standard tier with a fresh
   allowance. Internal status never moves to it.
3. Let the partner switch, then revoke the old key.

Revoking is permanent and works at once, without a deploy. A request already let in can still
finish. Every active key has its own allowance, so two keys double a partner's quota.

Accepted gap: the admin website has one shared password, so the log cannot say which person
acted. Named sign-in with MFA is still owed.

## Never break v1

Partners rely on published v1 shapes. When a shared service changes in a way v1 does not
allow, add a v1 adapter with response tests. Never accept a new v1 baseline to make the
contract test pass.

Example: v1 publishes a sale's creator only if the account named the wallet when the sale was
created. The site also names one that linked later, so the adapter answers `null` for it.

## Redis storage and public caching

Quotas and cached reads live in two Render stores that must never be the same one:

- `blast-partner-quotas` counts requests. It must keep `noeviction`, or a full store would
  forget what a partner has spent.
- `blast-read-cache` holds disposable public data with `allkeys-lru`.

Production and previews must never share a `BLAST_REDIS_NAMESPACE`. **Changing the namespace or
`RATE_LIMIT_SUBJECT_PEPPER` gives every partner a fresh allowance.** A crash can lose about a
second of counts, so never bill from them.

**`counter_corrupt` in the logs:** that partner is refused on purpose, because a reset would
erase what they spent.

1. Find what wrote the bad value. Keep the counter and its remaining time.
2. Repair only that counter, with the known usage or an exhausted count, and the same expiry.
3. If the usage is unknown, let the counter expire.

Never flush the store, change the namespace or delete counters to help one partner.
