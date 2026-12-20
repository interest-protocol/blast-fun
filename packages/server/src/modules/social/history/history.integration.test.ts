import assert from "node:assert/strict";
import test from "node:test";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { visibleLikedEntries } from "@blast/core/modules/social/read-model/entries.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { PRESALE_STORY_ACCOUNTS, seedPresaleStory } from "../../../../../core/test/fixtures/modules/social/presales/presale-story.ts";
import { SOCIAL_CONFIG_DEFAULTS } from "@blast/core/modules/social/contracts/config.ts";
import { likesSchema } from "@blast/core/modules/social/contracts/history.ts";
import { changeHistory, readHistory, readLikes } from "./route.ts";

test("history is scoped, ordered, replaceable and clearable by the web role", {
  skip: !process.env.MISSION_CONTROL_TEST_DATABASE_URL,
}, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 1000, lockTimeoutMs: 2000, max: 2, statementTimeoutMs: 5000,
  }, "social-history-test");
  try {
    await seedPresaleStory(admin, { nowMs: Date.now(), crowd: 5 });
    const { kai, luca } = PRESALE_STORY_ACCOUNTS;
    await withTransaction(web, async tx => {
      const db = tx.forModule("social");
      const key = "0x" + "1".repeat(64) + "::one::ONE";
      const visit = { kind: "coin", key, symbol: "ONE", price: "1", presaleId: null } as const;
      await changeHistory(db, kai, { action: "visit", visit });
      await changeHistory(db, luca, { action: "visit", visit });
      await changeHistory(db, kai, { action: "visit", visit: { kind: "profile", key: "trader" } });
      await changeHistory(db, kai, { action: "visit", visit: { ...visit, price: "2" } });
      assert.deepEqual((await readHistory(db, kai)).map(row => row.visit), [{ ...visit, price: "2" }, { kind: "profile", key: "trader" }]);
      await changeHistory(db, kai, { action: "remove", key });
      assert.equal((await readHistory(db, kai)).length, 1);
      await changeHistory(db, kai, { action: "clear" });
      assert.deepEqual(await readHistory(db, kai), []);
      assert.deepEqual((await readHistory(db, luca)).map(row => row.visit), [visit]);
      const plain = await readLikes(db, kai, [], SOCIAL_CONFIG_DEFAULTS, false);
      const rich = await readLikes(db, kai, [], SOCIAL_CONFIG_DEFAULTS, true);
      assert.ok(plain.every(like => !("artwork" in like)));
      assert.deepEqual(rich.map(({ id, at, author, text, symbol }) => ({ id, at, author, text, symbol })), plain);
      const parsed = likesSchema.parse({ owner: kai, likes: rich });
      const coin = parsed.likes.find(like => like.artwork);
      assert.ok(coin?.artwork?.coinType);
      assert.ok(coin.artwork.coinType.endsWith("::" + coin.symbol));
      assert.equal(coin.artwork.iconUrl, `https://i.blast.test/${coin.symbol?.toLowerCase()}.png`);
      const liked = await db.read<{entry_id: string}>("SELECT entry_id FROM social_reactions WHERE reaction = 'rocket' LIMIT 4");
      await visibleLikedEntries(db, [...liked.rows.map(row => row.entry_id), "a:1:0:0:0"], { bigCommitUsd: "100", bigTradeUsd: "100" });
    });
  } finally {
    await Promise.all([admin.end(), web.end()]);
    await database.drop();
  }
});
