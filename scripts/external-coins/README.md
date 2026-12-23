# Register an external coin

Add one entry to [EXTERNAL_COINS](../../packages/core/src/modules/social/portfolio/external-coins.ts).
The web catalog imports it directly. The same row supplies the separate Hints pin, indexer,
API, history importer and dev checks. POP and QCAT are working examples.

This path supports Cetus `Pool<Coin, SUI>` with one primary pool and an optional second
trade tape. The primary pool drives the chart, price and market cap. Other venues, reversed
pairs, additional quote currencies and holder indexing require separate support.

1. Confirm the full coin type, decimals, display metadata and pool order on chain. Set
   `trackingStartedAtMs` to the first swap time on the primary pool. Set `indexFromCheckpoint`
   to the coordinated start of live indexing. The archive reads both pools from inception,
   even if the secondary traded earlier. To list a coin without its past, set
   `trackingStartedAtMs` to the time of checkpoint `indexFromCheckpoint` instead: the archive
   then starts there, and there is nothing to publish. Use a past or the current checkpoint,
   never one hours ahead, so the coin is live at once. Keep holder coverage untracked. Only include approved
   badges. A quantum badge needs the reviewed publication digest.
2. On the operations host, use isolated worktrees based on infra main and the current dev
   Hints pin. Use the project's capacity checks and one worker. Install the locked web
   dependencies and use Node 24, Python 3.11+ with requests, Docker, psql and Playwright WebKit.
   Run from the web repository root.

```sh
npm run external-coins -- --infra "$INFRA" --hints "$HINTS" --prepare
```

Preparation updates only the supplied checkouts and writes the full API setting to
`tmp/external-coins/BLAST_PREVIEW_MARKETS_JSON`. Repeat it to check for drift.
Omit `--hints` only if the relay builds from this same web revision. Use a clean Hints
checkout because the external registry there is generated. There should be no unrelated edits.

3. Review the diffs and run the normal repo tests and release gates. Preserve any unrelated
   preview entries and compare the setting against the deployed API catalog. The expanded
   API parser in [#1322](https://github.com/interest-protocol/blast-fun/pull/1322) allows
   eight pending registrations and 64 input entries. The old parser allows only two.
   Release the indexer readers and writer in their coordinated window, then the compatible
   API with the generated setting, dev Hints and web dev. Verify the deployed revisions.
   Keep the web main release hold. The command never pushes, deploys or restarts services.

4. For already indexed history, run a read-only check. Omit `--coin` for the whole registry.
   Repeat `--coin` for a selected batch. An OVH operator needs the existing reader key at
   `~/.config/blast-dev-activity/reader-api-key` and dev login at `~/.config/blast-dev-site/password`.
   Use the dev build's public order fee variables for matching simulations.

```sh
npm run external-coins -- --infra "$INFRA" --hints "$HINTS" --coin "$COIN_TYPE"
```

For a new listing, use the same command with `--publish` during an approved writer handoff.
It automatically collects finalized swaps up to the dev reader tip, joins the preceding
Pyth SUI/USD observation in transaction and event order, rehearses the import twice in
disposable Postgres, rejects a conflicting sample, publishes missing history and checks dev.
Use an explicitly selected coin and a fresh archive. Supply `BLAST_HISTORY_DATABASE_URL`
with `sslmode=verify-full` and the independently approved `BLAST_APPROVED_HISTORY_HOST`
through the operator environment. Never put credentials on the command line.
The history database is shared. Coordinate the writer lock transfer **after** the archive
is ready, verify the writer reacquires its lock and confirm catch-up. Do not pause a writer
for the duration of a download.

The transaction checks coverage, pricing configuration, existing swaps and candle state.
It includes live trades after the archive cutoff in boundary candles. A mismatch or
lock timeout aborts the transaction. Once committed, a failed dev check leaves the import
intact. Investigate before retrying and coordinate any corrective migration with the writer
owner. Never delete or overwrite a conflicting trade to force a pass.

The final check compares dev trades and their USD values, validates minute and daily candles,
market cap and both 24-hour reads, checks Hints, badges, pins and order tabs in an isolated
desktop and phone browser context, then simulates both sides of Aftermath Limit and DCA.
It requires eligible public sender examples. Nothing is signed or broadcast. A simulation
cannot confirm a future fill.

## Regression checks

```sh
node --test scripts/external-coins.test.mjs
npm run external-coins -- --infra "$INFRA" --snapshot "$REPLAY" --until 358390020 --coin "$POP" --coin "$QCAT"
```

The second command is the POP and QCAT rehearsal, with their coin types in `$POP` and `$QCAT` and
an operator-held JSON array of
`[registration, normalizedTrades]` pairs at the original exclusive checkpoint.
Keep archives and browser data out of Git. The snapshot is never accepted for publication.
Without a snapshot the command uses the public archive. Only read-only runs reuse cached
pages in the ignored `tmp/external-coins` directory.
