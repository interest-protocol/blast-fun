import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { SMART_MONEY_LEADERBOARD_LIMIT } from "@blast/core/modules/social/contracts/smart-money.ts";
import { parseSmartMoney, smartMoneyStatement, type SmartSource } from "./smart-money.ts";

const COIN = "0x" + "0".repeat(63) + "b::coin::ORBIT";
const WALLET = "0x" + "1".repeat(64);
/**
 * Every mode's statement text with the switch off, as main served it before blast-infra's ranking
 * (sha-256 of its text before this change, at 38e2d71b1 (#1122)): `BLAST_SMART_MONEY_INFRA_RANK=0` is provably unchanged.
 * Any deliberate edit to a worker statement must re-pin these digests in the same change.
 */
const WORKER_STATEMENTS: Readonly<Record<string, string>> = {
  "leaderboard=1": "542191d914023ff12482e2c0dacdda605d3c746ddbdba011c003f7130ea583e1",
  "positions=900:1:0:0,900:2:0:0": "c17fbfc4c712b07da29a914f6c19d088cb82993665af573ebe90f0ca290e3202",
  [`coin=${encodeURIComponent(COIN)}&from_ms=1&to_ms=2`]: "1938edc65d4292b3cf2a48a51894c8ee58270c9e73f5741a0d7e3f8b9f705e6b",
  [`wallet=${WALLET}`]: "e29df3937fd67463656173be57171dded52fe756ed4539de32c8d955405267c3",
  "callsign=maya": "879f0e16b2087c47296632363aeea9f991366bcb7bdb4ae527d061a69b448917",
  "callsign=maya&outcome=loss": "bb494b4a83902134e76390890e53eb3bbc95c279da76657b0c2a338f089b172d",
  [`wallet=${WALLET}&outcome=all`]: "77b6bfa22f79664de6fb33c59e8f8f0e1613d72e8a959530b5948f4423ae204f",
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const statementOf = (query: string, source?: SmartSource) => smartMoneyStatement(parseSmartMoney(new URLSearchParams(query)), source);

test("with the switch off, every mode's statement is byte for byte the one before blast-infra's ranking", () => {
  for (const [query, digest] of Object.entries(WORKER_STATEMENTS)) {
    assert.equal(sha(statementOf(query)), digest, query);
    assert.equal(statementOf(query, "worker"), statementOf(query), query);
    assert.ok(!/account_pnl_rank|smart_money_wallets/.test(statementOf(query)), query);
  }
});

test("on blast-infra's label, smart is one lookup everywhere it was the positive net; nothing else changes but a profile's naming rule", () => {
  for (const query of Object.keys(WORKER_STATEMENTS)) {
    const infra = statementOf(query, "infra");
    assertChainReadThroughViews(infra);
    for (const smart of ["'smart',coalesce(net>0,false)", "'smart',coalesce(s.net>0,false)", "WHERE s.net > 0"]) assert.ok(!infra.includes(smart), `${query}: ${smart}`);
    assert.ok(!infra.includes("account_pnl_rank"), `${query}: the board's ranking is never read`);
    assert.equal(infra.split("chain_read_v1.smart_money_wallets").length - 1, 1, query);
    const restored = infra
      .replace(/\n {4}smart_wallets AS MATERIALIZED \([\s\S]*?\n {4}\),/, "")
      .replaceAll(/'account',\(SELECT sw\.account FROM smart_wallets sw WHERE sw\.wallet=[a-z.]+\),/g, "")
      .replace("actors AS MATERIALIZED (SELECT wallet AS actor FROM smart_wallets)", "actors AS MATERIALIZED (SELECT DISTINCT actor FROM social_smart_positions WHERE sells > 0)")
      .replace("ORDER BY (SELECT sw.rank FROM smart_wallets sw WHERE sw.wallet=actor), actor", `WHERE net>0 ORDER BY net DESC, actor LIMIT ${SMART_MONEY_LEADERBOARD_LIMIT}`)
      .replace("WHERE EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=t.actor)", "WHERE s.net > 0")
      .replaceAll("EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=t.actor)", "coalesce(s.net>0,false)")
      .replaceAll("EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=actor)", "coalesce(net>0,false)")
      .replace("WHERE a.portfolio_public AND n.named_from_ms <= extract(epoch FROM now()) * 1000\n", "WHERE a.portfolio_public AND n.named_from_ms <= h.first_ms\n");
    assert.equal(restored, statementOf(query), query);
  }
  // The leaderboard's list is infra's Smart Money wallets, by rank, with no other cut.
  const leaderboard = statementOf("leaderboard=1", "infra");
  assert.ok(!leaderboard.includes("LIMIT 50") && !leaderboard.includes("WHERE net>0"));
});
