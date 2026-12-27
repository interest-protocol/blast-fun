import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../../packages/core/test/kit.ts";
import { createSocialAlerts } from "../worker/alerts.ts";
import { createSocialWorker } from "../worker/runtime.ts";
import { accountDeletionStep } from "./step.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 2_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 5_000 };

test("the worker erases an account whose week is over and reports one it could not", { skip }, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const watcher = createRuntimePool(urlAs(database.url, "blast_watcher"), POOL, "deletion-step-test");
  try {
    const close = async (n: number, dueDaysAgo: number) => {
      await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, deleted_at, privacy, sharing_since, portfolio_public)
        VALUES ($1, $2, $3, now(), 'private', NULL, false)`, [uuid(n), `did:privy:${n}`, `person_${n}`]);
      await admin.query(`INSERT INTO social_account_deletions (account_id, privacy, portfolio_public, erase_after)
        VALUES ($1, 'public', true, now() - make_interval(days => $2))`, [uuid(n), dueDaysAgo]);
    };
    await close(1, 2);
    await close(2, -3);
    const reader = autocommitReader(watcher, "social", { label: "test" });
    assert.deepEqual(await accountDeletionStep.health!(reader, Date.now()), { accounts: 1, error: null });

    const worker = createSocialWorker({
      pool: watcher, steps: [accountDeletionStep], selection: null, holder: uuid(0xa), log: () => {},
      config: { intervalMs: 50, maxBackoffMs: 400, leaseTtlMs: 5_000 },
      alerts: createSocialAlerts({ webhookUrl: null, log: () => {} }),
    });
    const report = await worker.runPass();
    await worker.release();
    assert.equal(report.counts.accounts_erased, 1, JSON.stringify(report));
    const { rows } = await admin.query("SELECT account_id, erased_at IS NOT NULL AS erased FROM social_account_deletions ORDER BY account_id");
    assert.deepEqual(rows, [{ account_id: uuid(1), erased: true }, { account_id: uuid(2), erased: false }]);
    assert.equal(await accountDeletionStep.health!(reader, Date.now()), null);
  } finally {
    await watcher.end();
    await admin.end();
    await database.drop();
  }
});
