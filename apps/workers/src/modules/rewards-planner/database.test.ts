import assert from "node:assert/strict";
import test from "node:test";

import { rewardsPlannerPooledUrl } from "./database.ts";

test("financial planning requires the indexer login on the primary database", () => {
  const host = "dpg-example-a.virginia-postgres.render.com";
  const primary = `postgresql://blast_app:test@${host}/blast?sslmode=verify-full`;
  const environment = {
    BLAST_WORKER_ENVIRONMENT: "production",
    BLAST_RENDER_POSTGRES_HOST: host,
    BLAST_RENDER_APP_DATABASE: "blast",
    DATABASE_URL: primary,
  };
  const indexer = primary.replace("blast_app", "blast_indexer");
  const planner = (url: string) => rewardsPlannerPooledUrl({ ...environment, REWARDS_PLANNER_DATABASE_URL: url });

  assert.equal(planner(indexer), indexer);
  assert.throws(() => rewardsPlannerPooledUrl(environment), /REWARDS_PLANNER_DATABASE_URL is required/);
  assert.throws(() => planner(primary), /must use blast_indexer/);
  assert.throws(() => planner(indexer.replace("dpg-example-a", "dpg-other-a")), /configured Render database host/);
  assert.throws(() => planner(indexer.replace("/blast?", "/other?")), /configured Render database/);
  const local = "postgres://blast_app@127.0.0.1:5433/blast";
  const localPlanner = (url: string) => rewardsPlannerPooledUrl({ DATABASE_URL: local, REWARDS_PLANNER_DATABASE_URL: url });
  assert.throws(() => localPlanner("postgres://blast_indexer@127.0.0.2:5433/blast"), /primary database/);
  assert.throws(() => localPlanner("postgres://blast_indexer@127.0.0.1:5433/other"), /primary database/);
});
