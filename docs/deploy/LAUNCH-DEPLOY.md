# Release

| Part | Runs on | How a change goes live |
| --- | --- | --- |
| Web, www.blast.fun | Vercel | on purpose, from a commit on `main` ([release runner](../../scripts/production-web-release/README.md)). Merging changes nothing there |
| Web, dev.blast.fun | Vercel | on purpose, from `dev`. It uses the production backend |
| API, live sockets, workers, backup | Render ([render.yaml](../../render.yaml)) | on purpose, pinned to a reviewed commit on `main`. Merging changes nothing there |
| Database | Render Postgres | the [migration command](../database.md#migrate-production) |

## Order

1. Migrations, before any code that needs them.
2. The API, checked on every instance.
3. The web. Release a web change that needs a new API route only after that route is live.
4. The workers the change touches, one process per signer. See [workers](workers.md).

Then read a real coin, sign in, and check that prices and worker passes move. A healthy
process alone does not show that the product works.

## Go back

- Roll back the web before the API. The older web works with the newer API; the reverse
  can lose launch drafts.
- Vercel keeps each deployment's old settings: check its launch flags before promoting one.
  Check that `blast-web-release.timer` is off first, or it will promote again.
- Migrations stay. A code rollback never undoes one.
- A redeploy gives no permission to reset a database, change a signer or repeat an on-chain
  action.
