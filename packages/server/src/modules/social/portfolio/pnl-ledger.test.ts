import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { COST_BASIS_ROWS_PER_WALLET, type CostBasisLedger } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { readPnlLedger, readPnlLedgers, readSettledBasis } from "@blast/server/modules/social/portfolio/pnl-ledger.ts";

const snapshot = { holdings: [], sync: { status: "ready" as const, checkpoint: "150", as_of_ms: 1 } };
function snapshots(owners: ReadonlyMap<string, readonly string[]>) {
  return new Map([...owners.keys()].map(id => [id, snapshot]));
}

const SALE = `0x${"a".repeat(64)}`;

/** `asset_id` is the launch the statement joined the row to: null when it names no Blast launch. */
type StoredRow = Readonly<{ actor: string; kind: string; asset_id: string | null; presale_id: string | null; timestamp_ms: number; part: number; event_slot?: string; coin_amount?: string }>;

const activity = (actor: string, timestamp_ms: number, extra: Partial<StoredRow> = {}): StoredRow =>
  ({ actor, kind: "trade_buy", asset_id: SALE, presale_id: SALE, timestamp_ms, part: 0, ...extra });

/**
 * The indexed history as the statement reads it: each wallet's own oldest rows
 * up to the bound the read passes, every pair of the `unnest` evaluated on its
 * own, the whole answer ordered by owner and then chain order.
 */
function indexedActivity(history: readonly StoredRow[], unchanged?: string[], checkpoint = "100") {
  const counts = { period: 0, activity: 0, rewards: 0, receipts: 0 };
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []) {
      if (sql.includes("blast_pnl_period")) {
        counts.period++;
        return { rows: [{ first_checkpoint: "100", market_checkpoint: "150", presale_checkpoint: "150", unchanged, receipt: "149", receipt_ms: "11000" }] as unknown as Row[], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
      }
      if (sql.includes("blast_pnl_receipt_movements") && typeof values[0] === "string") {
        counts.receipts++;
        return { rows: [] as Row[], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      if (sql.includes("vault_reward_payouts")) {
        counts.rewards++;
        return { rows: [] as Row[], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      counts.activity++;
      const [keys, addresses, kinds, limit] = values as [string[], string[], string[], number];
      const rows = keys.flatMap((owner_key, index) => history
        .filter((row) => row.actor === addresses[index] && kinds.includes(row.kind))
        .sort((a, b) => a.timestamp_ms - b.timestamp_ms || a.part - b.part)
        .slice(0, limit)
        .map((row) => ({ owner_key, ...row, checkpoint, tx_slot: String(row.part), coin_type: row.asset_id })));
      rows.sort((a, b) => a.owner_key.localeCompare(b.owner_key) || a.timestamp_ms - b.timestamp_ms || a.part - b.part);
      return { rows: rows as unknown as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  };
  return { db, counts: () => ({ ...counts }) };
}

test("an earlier receipt requires every wallet and cannot hide newer trades", async () => {
  const addresses = ["wallet-a", "wallet-b"];
  const read = async (unchanged: string[], checkpoint: string) => {
    const { db } = indexedActivity([activity("wallet-a", 1)], unchanged, checkpoint);
    return (await readPnlLedger(db, addresses, snapshot)).observation;
  };
  assert.deepEqual(await read(addresses, "149"), { checkpoint: "149", as_of_ms: 11000 });
  assert.equal(await read(["wallet-a"], "149"), undefined);
  assert.equal(await read(addresses, "150"), undefined);
});

test("batched reads cover every account, and each account gets the rows its own read returns", async () => {
  const history = [
    activity("wallet-a", 3), activity("wallet-a", 1), activity("wallet-b", 2),
    activity("wallet-c", 4), activity("wallet-c", 5, { asset_id: null, presale_id: null }),
    activity("wallet-d", 6),
  ];
  const owners = new Map([["nova", ["wallet-a", "wallet-b"]], ["ember", ["wallet-c"]], ["quiet", ["wallet-empty"]], ["unlinked", []]]);
  const batched = indexedActivity(history);
  const together = await readPnlLedgers(batched.db, owners, snapshots(owners));
  assert.deepEqual(batched.counts(), { period: 1, activity: 1, rewards: 1, receipts: 1 }, "fixed reads per page");

  for (const [id, wallets] of owners) {
    const alone = indexedActivity(history);
    assert.deepEqual(together.get(id), await readPnlLedger(alone.db, wallets, snapshot), `${id} reads the same ledger alone`);
  }
  // `CostBasisRow` names only the columns the accounting reads; the chain order it is read in carries the rest.
  const chainOrder = (ledger: CostBasisLedger) => ledger.rows.map((row) => [row.actor, (row as unknown as StoredRow).timestamp_ms]);
  assert.deepEqual(chainOrder(together.get("nova")!),
    [["wallet-a", 1], ["wallet-b", 2], ["wallet-a", 3]], "an account's wallets stay interleaved in chain order");
  assert.deepEqual(chainOrder(together.get("ember")!), [["wallet-c", 4]],
    "a row with no recognized origin is dropped after it is counted");
  assert.deepEqual(together.get("quiet"), { rows: [], truncated: false, heldAssets: [] });
  assert.deepEqual(together.get("unlinked"), { rows: [], truncated: false, heldAssets: [] });
  assert.equal(together.size, 4, "every account on the page gets an answer, including one with no wallet");
});

test("truncation stays a per-wallet fact and marks only the account whose wallet is over the bound", async () => {
  const many = (actor: string, count: number) => Array.from({ length: count }, (_, part) => activity(actor, 1, { part }));
  const history = [...many("wallet-a", COST_BASIS_ROWS_PER_WALLET), ...many("wallet-b", COST_BASIS_ROWS_PER_WALLET),
    ...many("wallet-c", COST_BASIS_ROWS_PER_WALLET + 1)];
  const owners = new Map([["nova", ["wallet-a", "wallet-b"]], ["ember", ["wallet-b", "wallet-c"]]]);
  const together = await readPnlLedgers(indexedActivity(history).db, owners, snapshots(owners));
  assert.equal(together.get("nova")!.truncated, false, "two wallets at the bound are not one wallet over it");
  assert.equal(together.get("nova")!.rows.length, 2 * COST_BASIS_ROWS_PER_WALLET);
  assert.equal(together.get("ember")!.truncated, true);
  for (const [id, wallets] of owners) {
    const alone = indexedActivity(history);
    assert.equal(together.get(id)!.truncated, (await readPnlLedger(alone.db, wallets, snapshot)).truncated, `${id} agrees with its own read`);
  }
});

test("a reward keeps its place between the trades of its transaction", async () => {
  const { db } = indexedActivity([activity("wallet-a", 1, { event_slot: "11", kind: "trade_sell", coin_amount: "5" })]);
  const reward = { ...activity("wallet-a", 1, { event_slot: "10", kind: "reward_paid", presale_id: null, coin_amount: "5" }), checkpoint: "100", tx_slot: "0", coin_type: SALE };
  const movement = { asset_id: SALE, owner: "wallet-a", checkpoint: "100", timestamp_ms: "1", tx_slot: "0", received: "5", sent: "5", counterparty: null, custody_ambiguous: false };
  const read = async (sql: string, values: readonly unknown[] = []) => {
    if (sql.includes("vault_reward_payouts")) return { rows: [{ ...reward, owner_key: (values[0] as string[])[0] }] };
    if (!sql.includes("blast_pnl_receipt_movements") || typeof values[0] !== "string") return db.read(sql, values);
    const owner_key = JSON.parse(values[0])[0].owner_key;
    return { rows: [{ owner_key, asset_id: SALE, owner: null }, { owner_key, ...movement }] };
  };
  const { rows } = await readPnlLedger({ read } as unknown as ReadableDatabase, ["wallet-a"], snapshot);
  assert.deepEqual(rows.map(row => row.kind), ["reward_paid", "trade_sell"]);
});

test("rewards never make a wallet unreadable: not its trades, nor its totals for a coin it sent on", async () => {
  const trades = Array.from({ length: COST_BASIS_ROWS_PER_WALLET }, (_, part) => activity("wallet-a", 1, { part, event_slot: String(part) }));
  const { db } = indexedActivity(trades);
  const PAID = `0x${"b".repeat(64)}`;
  const reward = { ...activity("wallet-a", 1, { asset_id: PAID, kind: "reward_paid", presale_id: null, event_slot: "10", coin_amount: "5" }), checkpoint: "100", tx_slot: "0", coin_type: PAID };
  const read = async (sql: string, values: readonly unknown[] = []) => sql.includes("vault_reward_payouts")
    ? { rows: [{ ...reward, owner_key: (values[0] as string[])[0] }] } : db.read(sql, values);
  const ledger = await readPnlLedger({ read } as unknown as ReadableDatabase, ["wallet-a"], snapshot);
  assert.equal(ledger.truncated, false);
  assert.equal(ledger.rows.length, trades.length);
  assert.deepEqual([...ledger.uncoveredAssets!], [SALE], "a reward of a coin without receipts, sent on, hides no total");
});

test("a repeated wallet is read once for an account and the period guard still runs before any address", async () => {
  const batched = indexedActivity([activity("wallet-a", 1)]);
  const owners = new Map([["nova", ["wallet-a", "wallet-a"]]]);
  const read = await readPnlLedgers(batched.db, owners, snapshots(owners));
  assert.equal(read.get("nova")!.rows.length, 1, "a duplicate address is not read twice");
  const inactive = { async read() { return { rows: [] }; } } as unknown as ReadableDatabase;
  await assert.rejects(readPnlLedgers(inactive, new Map(), new Map()), { code: "service_unavailable" });
});

test("a summary follows its presales through graduation and bounds unrelated activity before filtering", async () => {
  const other = { asset_id: "other", presale_id: null };
  const history = indexedActivity([
    activity("wallet", 1), activity("wallet", 2, other),
    activity("wallet", 3, { presale_id: null }),
  ]);
  const book = await readSettledBasis(history.db, ["wallet"], snapshot, [SALE]);
  assert.deepEqual(book?.rows.map(row => row.asset_id), [SALE, SALE]);
  assert.deepEqual(book?.uncoveredAssets, new Set([SALE]));
  const unrelated = indexedActivity([activity("wallet", 1, other)]);
  assert.deepEqual((await readSettledBasis(unrelated.db, ["wallet"], snapshot, [SALE]))?.rows, []);
  assert.equal(unrelated.counts().receipts, 0);
  const large = indexedActivity(Array.from({ length: COST_BASIS_ROWS_PER_WALLET + 1 }, (_, i) => activity("wallet", i, other)));
  assert.equal((await readSettledBasis(large.db, ["wallet"], snapshot, [SALE]))?.truncated, true);
});
