import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

import { claimWithdrawal, releaseWithdrawal, WITHDRAWAL_CLAIM_MS } from "./claims.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const NOW = 1_800_000_000_000;
const HASH = "a".repeat(64);
const DETAILS = JSON.stringify({ chain: "base", amount: "1000000" });

const refused = (error: unknown) => error instanceof SocialRouteError && error.code === "bridge_unavailable";

/** The withdrawal id is also the sponsor's reservation id, so one key owning one id is what stops a retry from paying twice. */
test("one key owns one withdrawal, as blast_web", { skip: !url }, async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "withdrawal-claims-test");
  const accountId = randomUUID();
  const context = {
    account: { account_id: accountId },
    transaction: (operation, options) =>
      withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options),
  } as SocialRequestContext;
  try {
    await admin.query("INSERT INTO social_accounts (account_id, sui_address, callsign) VALUES ($1, $2, 'claims_test')", [accountId, `0x${"5e".repeat(32)}`]);

    await t.test("two requests at once: one owns the key, the other waits", async () => {
      const key = randomUUID();
      const outcomes = await Promise.allSettled([claimWithdrawal(context, key, HASH, NOW, DETAILS), claimWithdrawal(context, key, HASH, NOW, DETAILS)]);
      assert.deepEqual(outcomes.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
      const lost = outcomes.find((outcome) => outcome.status === "rejected");
      assert.ok(lost?.status === "rejected" && refused(lost.reason));
    });

    await t.test("a dead owner's lease passes on with the same withdrawal id", async () => {
      const key = randomUUID();
      const first = await claimWithdrawal(context, key, HASH, NOW, DETAILS);
      await assert.rejects(claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS - 1, DETAILS), refused);
      const next = await claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS, DETAILS);
      assert.equal(next.withdrawal_id, first.withdrawal_id);
      assert.notEqual(next.owner_token, first.owner_token);

      // The old owner waking up cannot release the new owner's lease.
      await releaseWithdrawal(context, first, NOW + WITHDRAWAL_CLAIM_MS);
      await assert.rejects(claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS + 1, DETAILS), refused);
    });

    await t.test("a released key is free at once, but never for different terms", async () => {
      const key = randomUUID();
      const first = await claimWithdrawal(context, key, HASH, NOW, DETAILS);
      await releaseWithdrawal(context, first, NOW + 1);
      await assert.rejects(claimWithdrawal(context, key, "b".repeat(64), NOW + 1, DETAILS), refused);
      assert.equal((await claimWithdrawal(context, key, HASH, NOW + 1, DETAILS)).withdrawal_id, first.withdrawal_id);
    });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
});
