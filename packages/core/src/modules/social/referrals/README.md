# Referral payments

Blast pays referrers by hand, outside the app. The app only calculates what is owed and records
what was paid.

## Record a payment

Pay a closed UTC month to a wallet that was linked to the account before the payment. Then run
one of these. Both check the transaction on chain first, and running the same one again is safe.

```sh
npm run social:operator -- referral record <account-id> <YYYY-MM> <sender> <recipient> <digest> <amount-in-mist> --reason "<reason>"
npm run social:operator -- referral record-batch <YYYY-MM> <sender> <digest> <recipient-count> --reason "<reason>"
```

The first records one SUI transfer. The second records a multisig airdrop in any coins, with one
wallet per account. One mismatch rejects the whole batch.

## Rates

A referrer earns 30% of what Blast keeps, and an approved referrer 60%. The approved list and the
start time are the `referral_rate_policy` row of `social_config`. **Do not change the start time or
an approved entry:** past earnings are calculated from them on every read.

Some codes are reserved for an X account. The numeric X ID proves ownership, never the handle. If
two accounts claim one X ID, an operator decides.

## When the deployment changes

`SOCIAL_REFERRAL_PROFILE` must match the live deployment. After it changes, the worker stops with
"explicit ledger rebuild required". If every checkpoint of the new deployment comes after the old
ledger, keep the ledger and move only the cursor, just before you deploy the new profile. Save the
old row first.

```sql
UPDATE social_worker_state
SET value = jsonb_build_object(
  'profile', '<new profile JSON>'::jsonb,
  'checkpoint', '<first_checkpoint - 1>', 'digest', '',
  'complete_checkpoint', '<first_checkpoint - 1>', 'as_of_ms', value->'as_of_ms')
WHERE name = 'referral-accounting';
```

Never delete `social_referral_events` rows unless they are wrong. That erases earnings we owe.
