import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { QueryResultRow } from "pg";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { resetAccountPnlRankProbe, smartMoneyInfraRule } from "./account-pnl-rank.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";

const WALLET = "0x" + "1".repeat(64);
const NOW = 1_000;
const QUERY = parseSmartMoney(new URLSearchParams(`wallet=${WALLET}`));
const RULE = { basis: "realized", cutoff: 7 };

/** One role's database: the probe passes with blast-infra's stamp, and a page has one Smart Money wallet, shown for account `a`. */
function role(failing?: (sql: string) => Error | undefined, account: string | null = null) {
  const reads: string[] = [];
  const rowOf = (sql: string): QueryResultRow => {
    if (sql.includes("to_regclass")) return { present: true, readable: true, complete: true };
    if (sql.includes("AS ruled")) return { as_of_ms: "900", rows: 1, ruled: 1, cutoffs: 1, cutoff: "7", other_cutoff: "7" };
    if (isNames(sql)) return { actor: WALLET, account: "a", callsign: "maya", avatarUrl: null };
    return { asOfMs: "900", checkpoint: "1", wallets: [{ wallet: WALLET, firstMs: "1", smart: true, ...(sql.includes("smart_money_wallets") && { account }) }], trades: [], next: null };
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
const isNames = (sql: string) => sql.includes("jsonb_to_recordset");

function fresh(t: TestContext): void {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
}

test("a page carries the rule its probe read, and reads infra's label once, on the replica", async (t) => {
  fresh(t);
  const [primary, replica] = [role(), role()];
  await smartMoneyInfraRule(replica.db, NOW);
  replica.reads.length = 0;
  for (let page = 1; page <= 3; page += 1) {
    const answer = await readSmartMoney(replica.db, primary.db, QUERY, { infraRank: true, nowMs: NOW });
    assert.deepEqual([answer.smartRule, answer.wallets.map(({ smart, callsign }) => [smart, callsign])], [RULE, [[true, "maya"]]]);
    assert.deepEqual([primary.reads.length, replica.reads.length], [page, page]);
  }
  assert.ok(primary.reads.every((sql) => !sql.includes("smart_money_wallets") && !sql.includes("account_pnl_rank")));
});

test("a wallet ranked under an account is named and tagged only while the primary shows it for that account", async (t) => {
  fresh(t);
  const primary = role();
  for (const [account, row] of [[null, [true, "maya"]], ["a", [true, "maya"]], ["b", [false, null]], ["", [false, null]]] as const) {
    const answer = await readSmartMoney(role(undefined, account).db, primary.db, QUERY, { infraRank: true, nowMs: NOW });
    assert.deepEqual(answer.wallets.map(({ smart, callsign }) => [smart, callsign]), [row], String(account));
    assert.ok(!("account" in answer.wallets[0]!), "never served");
  }
});

test("a failed read of the label serves the worker's rule; a later failure is the request's error, as with the switch off, and leaves Smart Money on the label", async (t) => {
  fresh(t);
  const broken = Object.assign(new Error("database"), { code: "57014" });
  const replica = role();
  const primary = role((sql) => (isNames(sql) ? broken : undefined));
  for (const options of [{ nowMs: NOW }, { infraRank: true, nowMs: NOW }]) {
    await assert.rejects(readSmartMoney(replica.db, primary.db, QUERY, options), broken);
  }
  assert.equal(replica.reads.filter((sql) => sql.includes("AS checkpoint")).length, 2, "no other rule is tried");
  assert.deepEqual(await smartMoneyInfraRule(replica.db, NOW), RULE);
  const unread = role((sql) => (sql.includes("smart_wallets AS") ? broken : undefined));
  const worker = await readSmartMoney(unread.db, role().db, QUERY, { infraRank: true, nowMs: NOW });
  assert.deepEqual([worker.smartRule, worker.wallets.map((wallet) => wallet.smart)], [{ basis: "net", cutoff: null }, [true]]);
  assert.equal(await smartMoneyInfraRule(unread.db, NOW), null);
});
