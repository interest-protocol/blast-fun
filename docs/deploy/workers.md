# Workers

[processes.ts](../../apps/workers/src/processes.ts) lists the workers and
[.env.example](../../apps/workers/.env.example) their settings. One live process per signer:
a second one waits.

| Worker | Key |
| --- | --- |
| `blast-keeper` | gas only, no role or cap |
| `vault-rewards` | its own key with one core `RewardsAdmin` cap |
| `vault-buyback` | its own key with one core `BuybackAdmin` cap |
| `app-stops` (no service yet) | its own key, gas only, no role or cap |
| `rewards-planner`, `social` | none |

Give each process only its own key. Delayed `apply_*` calls stay in the admin console.
Before changing a signer or clearing any worker table, resolve every signed attempt whose
result is unknown: those rows are the only proof of what was already sent.

## Release gates

A signing worker runs in production only when its checks are recorded for the exact network,
deployment and signer:

```sh
npm run worker:release-gate -w @blast/workers -- <blast-keeper|vault-rewards|vault-buyback|app-stops> status
npm run worker:release-gate -w @blast/workers -- <worker> record <check> <evidence>
npm run worker:release-gate -w @blast/workers -- <worker> revoke <check> <evidence>
```

Anyone on duty may revoke a check to pause a worker. Recording one, or unpausing a contract,
needs the owner's approval.

## Stops of the iPhone app

`app-stops` closes a position at Aftermath when the price of its stop loss or take profit is reached.

- The person's signature names the worker's address. That address can only close that position at its price, or drop the stop.
  It never holds a person's money.
- A stop runs once, whoever sends it and however often. So the worker tries again when it is unsure, and it goes on without
  the database. Never add a rule that makes a stop wait for our own records.
- A new key means a new address. Stops of the old address need the old key until they end, at most 30 days later.
- The app says "watching" only while `social_app_perp_stop_service.watched_at` is less than ten seconds old.
- When the worker is down, stops don't run and it can't raise its own alert. Render has to tell the team that it stopped.
- Revoking a release check stops every stop within a minute. The app then says that nobody watches them.

## Holder rewards

- A round pays holders both the coin and the quote waiting in the vault, by time-weighted
  balance over the last day. Leftovers stay for the next round.
- A vault pays at the first daily cut with $100 in total, or after seven days, whichever
  comes first. A holder needs an average holding of $10.
- Deploy `vault-rewards` before `rewards-planner`, so it can read what the planner writes.
- To retry a period that was skipped for its budget, with the planner's environment:

  ```sh
  node --import ./scripts/register-runtime-types.mjs --experimental-strip-types \
    apps/workers/scripts/retry-reward-period.ts "$VAULT_ID" "$PERIOD_ID"
  ```

**When the payout rule changes** so that old plans no longer fit:

1. With approval, stop both rewards workers. Wait until every signed transaction has a final
   result or has expired.
2. Cancel the incompatible on-chain schedules before their notice ends, and check on chain.
   Rebuild unpublished plans from their original periods. Leave published rounds alone.
3. Start `vault-rewards`, check its signer, then start `rewards-planner`. Compare the first
   plan and claim with the new rule.

If the journal, the custody and the chain disagree, keep both stopped.

## Auto-LP compounding

`vault:auto-lp` puts a vault's collected pool fees back into its pool, once, by hand.

1. Use one host, a separate sender whose cap holds only `AutoLpAdmin`, and one private
   folder (`install -d -m 700 "$AUTO_LP_STATE_DIR"`) that you always reuse for that sender.
2. Take the pool's price from an independent source, in the pool's coin order, as
   `floor(sqrt(atomic B / atomic A) × 2^64)`, with the time you read it. It is valid for
   five minutes. Then simulate:

   ```sh
   npm run -w @blast/workers vault:auto-lp -- plan \
     --state-dir "$AUTO_LP_STATE_DIR" --vault "$VAULT_ID" --pool "$POOL_ID" \
     --reference-sqrt-price-x64 "$REFERENCE_SQRT_PRICE_X64" \
     --reference-time-ms "$REFERENCE_TIME_MS" --gas-budget-mist "$GAS_BUDGET_MIST"
   ```

3. Review the pair, amounts, leftovers and gas. With approval, run it again with `execute`
   and `AUTO_LP_SIGNER_KEY` in a separate environment.
4. Run `vault:auto-lp -- status --state-dir "$AUTO_LP_STATE_DIR"`. Only `compounded` means
   done. The record blocks new attempts on purpose. Archive it only after the on-chain
   result is reviewed, or an archive node confirms the transaction never ran and its epoch
   has ended. One node saying "not found" is not enough.
