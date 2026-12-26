import assert from "node:assert/strict";
import test from "node:test";

import { socialHomeCoinsPath } from "@blast/core/modules/social/contracts/home.ts";
import { parseHolderLimit, readTopHolders, type FactsRow } from "@blast/server/modules/social/home/coins.ts";

test("holder reads default to ten, permit a bounded top 100 for one coin, and refuse invalid limits", () => {
  assert.equal(parseHolderLimit(new URLSearchParams(), 1), 10);
  assert.equal(
    parseHolderLimit(new URLSearchParams("holder_limit=100"), 1),
    100,
  );
  for (const value of ["0", "101", "1.5", "no", "100&holder_limit=10"]) {
    assert.throws(
      () => parseHolderLimit(new URLSearchParams(`holder_limit=${value}`), 1),
      { code: "invalid_parameter" },
    );
  }
  assert.throws(
    () => parseHolderLimit(new URLSearchParams("holder_limit=100"), 2),
    { code: "invalid_parameter" },
  );
  assert.equal(
    socialHomeCoinsPath(["sale"], "24h", 100),
    "/api/social/home/coins?presale=sale&holder_limit=100",
  );
  assert.equal(
    socialHomeCoinsPath(["sale"], "24h"),
    "/api/social/home/coins?presale=sale",
  );
});

test("the holder query keeps account grouping and deterministic balance order while bounding its result", async () => {
  const fact = {
    coin_type: "coin",
    presale_id: "sale",
    pool_id: "pool",
    launch_id: null,
  } as FactsRow;
  const calls: unknown[][] = [];
  const db = {
    read: async <T extends object>(
      sql: string,
      params: readonly unknown[] = [],
    ) => {
      assert.match(sql, /ORDER BY cb.balance DESC, cb.owner\s+LIMIT \$5::int/);
      assert.match(sql, /ORDER BY h.balance DESC, h.who/);
      calls.push([...params]);
      return {
        rows: [] as T[],
        command: "SELECT",
        rowCount: 0,
        oid: 0,
        fields: [],
      };
    },
  };
  await readTopHolders(db, [fact], { clockMs: 123 });
  await readTopHolders(db, [fact], { clockMs: 123 }, 100);
  await readTopHolders(db, [fact, { ...fact, coin_type: "other", presale_id: null, pool_id: null }], { clockMs: 123 });
  await readTopHolders(db, [fact], { clockMs: 123 }, 51, 50, true);
  assert.deepEqual(calls, [
    [["coin"], ["sale", "pool"], 123, 10, 1000, 0, false],
    [["coin"], ["sale", "pool"], 123, 100, 1000, 0, false],
    [["coin", "other"], ["sale", "pool"], 123, 10, 60, 0, false],
    [["coin"], ["sale", "pool"], 123, 51, 1000, 50, true],
  ]);
});

test("the holder query keeps blast-infra's listed service wallets and tags them only once the reader may read them", async () => {
  const fact = { coin_type: "coin", presale_id: "sale", pool_id: "pool", launch_id: null } as FactsRow;
  const statements: string[] = [];
  const db = {
    read: async <T extends object>(sql: string) => {
      statements.push(sql);
      return { rows: [] as T[], command: "SELECT", rowCount: 0, oid: 0, fields: [] };
    },
  };
  await readTopHolders(db, [fact], { clockMs: 123 });
  await readTopHolders(db, [fact], { clockMs: 123, hasWalletServices: true });
  assert.equal(statements[0]?.includes("wallet_services"), false, "without the view the read names it nowhere");
  // With it, the list stays whole (no wallet left out) and an unnamed listed wallet carries its tag.
  assert.equal(statements[1]?.includes("NOT EXISTS (SELECT 1 FROM chain_read_v1.wallet_services"), false);
  assert.equal(statements[1]?.match(/LEFT JOIN chain_read_v1\.wallet_services ws ON ranked\.account_id IS NULL AND ws\.owner = ranked\.wallet/g)?.length, 1);
});
