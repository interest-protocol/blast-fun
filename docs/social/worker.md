# Social worker recovery

**Send missed notifications again.** After a long outage, move the step's cursor back. Nobody
is notified twice, because each notification has a unique `(account_id, source_key)`.

```sql
UPDATE social_worker_state
SET value = jsonb_build_object('c', <checkpoint>, 't', 0, 'e', 0, 'p', 0, 'ts', <that checkpoint's timestamp_ms>)
WHERE name = 'notify-curve-buys';
```

That is the cursor of trade notifications. The other `notify-` steps keep `{"c": <checkpoint>}`
under their own names.

**Before you turn `SOCIAL_NOTIFY_TRANSFERS` back on**, delete the `notify-transfers` row of
`social_worker_state`. Otherwise the step replays the gap and sends old transfers late.

**Portfolio history cannot be filled in later.** Each day is read from balances as they are now,
and a saved day is final. On the same UTC day only, delete the `portfolio-snapshot` row of
`social_worker_state` to restart the sweep. It values only the accounts still missing.

**Correct a coin picture's cover.** The worker's `check-pictures` step asks OpenAI once about each
published picture that Blast stores, and never touches a row that has an answer, so a person's
correction stays. Open pages follow within about two minutes. A picture is named by the first 32
characters of its file's name, after the `create-logos` folder and the one that may follow.

```sql
INSERT INTO social_coin_pictures (picture, covered, checked_at) VALUES ('<32 characters>', <true or false>, now())
ON CONFLICT (picture) DO UPDATE SET covered = EXCLUDED.covered, checked_at = now();
```

The step is off without `OPENAI_MODERATION_API_KEY`. With it, every picture launched before is
checked once too, newest first, at most 1,000 a day, the last 200 of them for coins of the last day
that were never asked about. Going back past migration 0247 keeps the table and its corrections. A
picture without an answer is asked about until it has one: an unreadable one less and less often, down
to once a day. `social.worker.pictures_away` with `PictureKeyRefused` means that
OpenAI refused the key: nothing more is asked until the worker starts again with another one.
