import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import { assertReadOnlyStatement, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { costBasisFiguresOf } from "./cost-basis.ts";
import { readListedTrades } from "./listed-basis.ts";

const NOW = 1_800_000_000_000;
const COIN = `0x${"b1a5".padStart(64, "0")}::coin::COIN`;
const A = `0x${"a".repeat(64)}`;
const B = `0x${"b".repeat(64)}`;

type Change = Readonly<{ at: number; change: number; usd?: string; owner?: string }>;

function indexed(balance: string, changes: readonly Change[]): ReadableDatabase {
  const rows = changes.map(({ at, change, usd, owner }) => ({
    coin_type: COIN, balance, actor: owner ?? A, checkpoint: String(at), tx_slot: "1", timestamp_ms: String(at), change: String(change), usd: usd ?? null,
  }));
  return { read: async <Row extends QueryResultRow>(text: string) => {
    // What every real read passes first: a refused statement would leave the coin without a cost.
    assertReadOnlyStatement(text);
    return { rows: rows as unknown as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
  } };
}

async function costOf(balance: string, changes: readonly Change[]) {
  const rows = await readListedTrades(indexed(balance, changes), [A, B]);
  const holding = { coin_type: COIN, balance, decimals: 0, price: { usd_price: "0.5", as_of_ms: NOW } };
  const figures = costBasisFiguresOf({ rows, truncated: false, heldAssets: [COIN] }, [holding], NOW, { includeReceived: true })(COIN);
  return { cost: figures.basis_complete ? figures.basis_usd : null, gain: figures.pnl_usd };
}

const UNKNOWN = { cost: null, gain: null };

test("a listed coin's cost is known only when priced swaps explain all of its balance", async () => {
  const cases: [string, string, Change[], { cost: string | null; gain: string | null }][] = [
    ["two buys", "300", [{ at: 1, change: 100, usd: "20" }, { at: 2, change: 200, usd: "70" }], { cost: "90.00", gain: "60.00" }],
    ["half sold later", "100", [{ at: 1, change: 200, usd: "60" }, { at: 2, change: -100, usd: "80" }], { cost: "30.00", gain: "20.00" }],
    ["some held before the wallet was linked", "300", [{ at: 1, change: 100, usd: "20" }], UNKNOWN],
    ["a rise no listed pool explains", "300", [{ at: 1, change: 100, usd: "20" }, { at: 2, change: 200 }], UNKNOWN],
    ["everything gone, then bought again", "100", [{ at: 1, change: 50 }, { at: 2, change: -50 }, { at: 3, change: 100, usd: "20" }], { cost: "20.00", gain: "30.00" }],
    ["sent to the account's other wallet", "100", [{ at: 1, change: 100, usd: "20" }, { at: 2, change: -100 }, { at: 2, change: 100, owner: B }], { cost: "20.00", gain: "30.00" }],
  ];
  for (const [name, balance, changes, expected] of cases) assert.deepEqual(await costOf(balance, changes), expected, name);
});

test("a history longer than the read, or a failing read, gives no trades", async () => {
  const long = Array.from({ length: 5_001 }, (_, at) => ({ at, change: 1, usd: "1" }));
  assert.deepEqual(await readListedTrades(indexed("5001", long), [A]), []);
  assert.deepEqual(await readListedTrades({ read: async () => { throw new Error("no such view"); } }, [A]), []);
});
