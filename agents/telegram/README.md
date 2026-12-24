# Telegram agent

## Never

- Run two pollers on one bot token, or take over a webhook.
- Give a runtime the `blast_telegram_payment` role. Only a separate payment processor may record
  funds, after it has checked the receipt, account, currency and amount.
- Retry a model call whose outcome is unknown. It may already be billed. Reconcile it first.
- Give the worker a model key that has no hard spending limit, or whose account tops itself up.
- Turn on `BLAST_TELEGRAM_AI_DEPOSITS` before an owner has recovered and withdrawn from a real
  wallet.
- Give the worker the bot token, a wallet key or a database login. Give no runtime a Cloudflare
  management token.

## Outside this repository

The worker has no public address. It sits behind a Cloudflare Access application that accepts only
**Service Auth** tokens: one each for the poller, the API and the smoke test. A request without a
token must get a 403.

Market signals come from blast-infra's writer. Give the bot its own copy with
`TELEGRAM_MARKET_FEED_URL` and its own secrets. Never add the bot to `LAUNCH_FEED_URLS`: the signed
feed allows one receiver there. `scripts/telegram-feed.ts` is a fallback. Never run it beside the
writer's copy.

## Credits

The payment processor records a payment, then releases its reserve once usage is reconciled. Both
are safe to repeat. On a repeat, compare the stored row and reject any difference.

```sql
INSERT INTO social_telegram_ai_credits (payment_id, account_id, amount_usd, buffer_bps)
VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING;
INSERT INTO social_telegram_ai_releases (payment_id) VALUES ($1) ON CONFLICT DO NOTHING;
```

## Turn off or roll back

- Before you retire a bot or change the worker's namespace, wait until
  `social_telegram_revocations` is empty. Otherwise people who disconnected keep their stored context.
- Before you revert a Telegram migration, stop the bot and turn off the flag that uses it.
- To stop trade recovery, unset `BLAST_TELEGRAM_SETTLEMENT` and let the worker drain. Keep its
  columns once an outcome is recorded.
