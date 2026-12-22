import assert from "node:assert/strict";
import test from "node:test";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { visibleLikedEntries } from "@blast/core/modules/social/read-model/entries.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { PRESALE_STORY_ACCOUNTS, seedPresaleStory } from "../../../../../core/test/fixtures/modules/social/presales/presale-story.ts";
import { SOCIAL_CONFIG_DEFAULTS } from "@blast/core/modules/social/contracts/config.ts";
import { HISTORY_LIMIT, likesSchema } from "@blast/core/modules/social/contracts/history.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { readViewerState } from "../viewer-state/store.ts";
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
    const { saleTokens, presaleIds } = await seedPresaleStory(admin, { nowMs: Date.now(), crowd: 5 });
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
    const key = saleTokens.MRDN!;
    const visit = { kind: "coin", key, symbol: "MRDN", price: null, presaleId: null } as const;
    await withTransaction(web, tx => changeHistory(tx.forModule("social"), kai, { action: "visit", visit }));
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type = $1 WHERE presale_id = $2", [TEST_SUI_COIN_TYPES[0], presaleIds.MRDN]);
    await withTransaction(web, async tx => {
      const db = tx.forModule("social");
      assert.deepEqual(await readHistory(db, kai), [], "old visits are filtered even by coin type alone");
      for (const blocked of [{ ...visit, key: TEST_SUI_COIN_TYPES[1]! },
        { ...visit, key: saleTokens.CBLT!, presaleId: presaleIds.MRDN! }]) {
        await changeHistory(db, kai, { action: "visit", visit: blocked });
      }
      const stored = await db.read("SELECT identity_key FROM social_history WHERE account_id = $1", [kai]);
      assert.deepEqual(stored.rows, [{ identity_key: key }], "test visits never evict real ones");
      const state = await readViewerState(db, { accountId: kai, presaleIds: [presaleIds.MRDN!, presaleIds.CBLT!],
        entryIds: [], callsigns: [], backersOf: [], buyersOf: [], followsYouOf: [], trading: true, nowMs: Date.now() });
      assert.deepEqual([...state.presales], [presaleIds.CBLT]);
      await db.write("social_history", `INSERT INTO social_history (account_id, category, identity_key, visit, visited_at)
        SELECT $1, 'coins', id, jsonb_build_object('kind','coin','key',id,'symbol','ONE','price',null,'presaleId',null),
          now() - interval '1 day'
        FROM (SELECT '0x' || lpad(to_hex(n), 64, '0') || '::one::ONE' AS id FROM generate_series(1, $2::int) n) seeds`,
        [kai, HISTORY_LIMIT - 1]);
      await changeHistory(db, kai, { action: "visit", visit: { ...visit, key: saleTokens.CBLT! } });
      assert.equal((await readHistory(db, kai)).length, HISTORY_LIMIT, "older real coins outlast a more recent hidden one");
    });
  } finally {
    await Promise.all([admin.end(), web.end()]);
    await database.drop();
  }
});
