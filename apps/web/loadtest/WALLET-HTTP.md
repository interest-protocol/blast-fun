# Signed-in portfolio, local load test

500 requests a second for thirty minutes against eight production Next.js servers, while
blast-infra's wallet workers write. It passes when every one-minute window completes all
30,000 requests without an error and with p95 below 500 ms.

Use a dedicated machine with Node 24, PostgreSQL, PgBouncer and free ports 39170–39177 and
55440–55441. Build in a web worktree, then run from the blast-infra worktree against a
throwaway PostgreSQL cluster:

```sh
export WALLET_SCALE_HTTP_DIR=/absolute/path/to/isolated-run && mkdir -p "$WALLET_SCALE_HTTP_DIR"
node apps/web/loadtest/wallet-http-build.mjs > "$WALLET_SCALE_HTTP_DIR/build.log" 2>&1
```

```sh
DATABASE_URL=postgres://postgres@127.0.0.1:55439/postgres \
BLAST_SCALE_WEB=/absolute/path/to/web-worktree \
WALLET_SCALE_HTTP_DIR=/absolute/path/to/isolated-run \
WALLET_SCALE_HTTP_SECONDS=1800 \
WALLET_SCALE_REPORT=/absolute/path/to/isolated-run/results.json \
cargo test wallet_metadata_portfolio_scale -- --ignored --nocapture
```

Keep `app-env.json`, `signing.pem` and session tokens out of commits and evidence.
