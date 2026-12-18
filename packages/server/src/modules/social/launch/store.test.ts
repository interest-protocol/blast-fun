import assert from "node:assert/strict";
import test from "node:test";

import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { abandonLaunchDraft } from "@blast/server/modules/social/launch/store.ts";

const DRAFT_ID = "00000000-0000-4000-8000-000000000145";
const ACCOUNT_ID = "00000000-0000-4000-8000-0000000000c1";
const CLIENT = { recipient: true, hiddenQuotes: [] };

/** Records each statement and answers the row count Postgres would. */
function recorder(rowCount: number) {
  const writes: { text: string; values: readonly unknown[] }[] = [];
  const social = {
    moduleName: "social",
    read: async () => assert.fail("abandon reads nothing"),
    write: async (_table: string, text: string, values: readonly unknown[] = []) => {
      writes.push({ text, values });
      return { rows: [], rowCount };
    },
  } as unknown as ModuleTransaction<"social">;
  return { social, writes };
}

test("abandon guards the version in the statement that abandons, so a stale tab cannot discard newer work", async () => {
  for (const stamp of ["1765000000.123456", undefined]) {
    const { social, writes } = recorder(1);
    assert.equal(await abandonLaunchDraft(social, ACCOUNT_ID, DRAFT_ID, stamp, CLIENT, 7), true);
    assert.equal(writes.length, 1, "one statement: the guard and the abandon cannot be seen apart");
    const [{ text, values }] = writes;
    const parameter = values.indexOf(7) + 1;
    assert.ok(parameter > 0, "the version is bound, never interpolated");
    assert.match(text, new RegExp(`\\(\\$${parameter}::int IS NULL OR (social_launch_drafts\\.)?version = \\$${parameter}::int\\)`));
  }
});

test("abandon without a version binds none, so older clients abandon the current version as before", async () => {
  for (const stamp of ["1765000000.123456", undefined]) {
    const { social, writes } = recorder(1);
    assert.equal(await abandonLaunchDraft(social, ACCOUNT_ID, DRAFT_ID, stamp, CLIENT), true);
    assert.equal(writes[0]!.values.at(-1), null);
  }
});

test("abandon answers false when the guards kept the row, so the route can say why", async () => {
  const { social } = recorder(0);
  assert.equal(await abandonLaunchDraft(social, ACCOUNT_ID, DRAFT_ID, "1765000000.123456", CLIENT, 7), false);
});
