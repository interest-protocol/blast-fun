# How the new website joins the live servers

`node scripts/release-v2/merge.mjs --dev <sha>` rebuilds this branch from two commits: `main` (what the live
servers run) and `dev` (the new website). It decides file by file, so new work on either side comes in by running
it again. `--plan <file>` writes the decision for every file that differs; `--commit` writes the merge.

| Area | Rule |
| --- | --- |
| `apps/web/` | `dev`'s version. What `main` deleted stays deleted unless the new website loads it. |
| `apps/web/analytics/`, `loadtest/`, `scripts/partner-api-live/`, `scripts/defillama-publish.ts`, `test/partner-api/` | `main`'s: they belong to live services. |
| `apps/backend-api/`, `apps/workers/`, `apps/db-backup/`, migrations, workflows, `render.yaml`, release scripts | `main`'s version. |
| `packages/`, file the website does not load | `main`'s version. |
| `packages/`, file only one side changed | That side's version. |
| `packages/`, file both sides changed | A version made by hand in `hand/`: `main`'s behaviour for the servers, plus what the website needs. |
| `packages/`, one name with two meanings | Split (`split` in `rules.json`): the website keeps the old path, the servers' copy gets its own path and their imports follow. |
| Tests | Follow the file they test. For a file made by hand, both sides' tests run (`*.website.test.ts` holds `dev`'s). |
| Docs and guides | Both sides' changes; on the same lines `main` wins, except for the design system. |
| Library versions | `dev`'s, because that is what the new website was tested with. |

A stored hand version records the two files it was made from. When a side moves, the script applies that side's
change to it and lists it under "Look at these"; when the change does not apply, it stops under "Not settled".

`main`'s website fixes that `dev` did not have, carried here by hand:

- The visitor picks which address signs in when a Sui wallet shares several (#346, #586): `components/sign-in/`.

`dev`'s behaviour that waits for the servers: `hint-frames.ts` (trades before their checkpoint) and `home-lanes.ts`
are split, because tabs opened before the release still read the servers' version.

Delete this folder after the release is merged.
