import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { QueryResultRow } from "pg";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { resetAccountPnlRankProbe, smartMoneyInfraRead } from "./account-pnl-rank.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";

const WALLET = "0x" + "1".repeat(64);
const NOW = 1_000;
const QUERY = parseSmartMoney(new URLSearchParams(`wallet=${WALLET}`));

/** One role's database: the probe passes with blast-infra's stamp, and a page has one Smart Money wallet. */
function role(failing?: (sql: string) => Error | undefined) {
  const reads: string[] = [];
  const rowOf = (sql: string): QueryResultRow => {
    if (sql.includes("to_regclass")) return { rank_exists: true, rank_readable: true, wallets_exists: true, wallets_readable: true, label_columns: true };
    if (sql.includes("AS bases")) return { filled: true, as_of_ms: "900", rows: 1, bases: 1, cutoffs: 1, basis: "realized", other_basis: "realized", cutoff: "7", other_cutoff: "7" };
    if (sql.includes("AS visible")) return { actor: WALLET, callsign: "maya", avatarUrl: null };
    return { asOfMs: "900", checkpoint: "1", wallets: [{ wallet: WALLET, firstMs: "1", smart: true, ownTag: true }], trades: [], next: null };
  };
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string) {
      reads.push(sql);
      const error = failing?.(sql);
      if (error) throw error;
      return { rows: [rowOf(sql)] as Row[], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    },
  };
  return { db, reads };
}

function fresh(t: TestContext): void {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
}

test("a page carries the rule its probe read, and reads blast-infra's ranking once, on the replica", async (t) => {
  fresh(t);
  const [primary, replica] = [role(), role()];
  await smartMoneyInfraRead(primary.db, replica.db, NOW);
  primary.reads.length = 0;
  replica.reads.length = 0;
  for (let page = 1; page <= 3; page += 1) {
    const answer = await readSmartMoney(replica.db, primary.db, QUERY, { infraRank: true, nowMs: NOW });
    assert.deepEqual([answer.smartRule, answer.wallets.map((wallet) => wallet.smart)], [{ basis: "realized", cutoff: 7 }, [true]]);
    assert.equal(primary.reads.length, page);
    assert.equal(replica.reads.length, page);
  }
  assert.ok(primary.reads.every((sql) => !sql.includes("account_pnl_rank")));
});

test("a failure after the ranking was read is the request's error, as with the switch off, and leaves Smart Money on the ranking", async (t) => {
  fresh(t);
  const broken = Object.assign(new Error("database"), { code: "57014" });
  const [primary, replica] = [role((sql) => (sql.includes("AS visible") ? broken : undefined)), role()];
  await assert.rejects(readSmartMoney(replica.db, primary.db, QUERY, { nowMs: NOW }), broken);
  replica.reads.length = 0;
  await assert.rejects(readSmartMoney(replica.db, primary.db, QUERY, { infraRank: true, nowMs: NOW }), broken);
  assert.equal(replica.reads.filter((sql) => sql.includes("AS checkpoint")).length, 1, "no other ranking is tried");
  assert.deepEqual(await smartMoneyInfraRead(primary.db, replica.db, NOW), { source: "label", rule: { basis: "realized", cutoff: 7 } });
});
