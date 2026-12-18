import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { SMART_MONEY_COLUMNS } from "./account-pnl-rank.ts";
import { SMART_MONEY_LEADERBOARD_LIMIT, SMART_MONEY_MIN_REALIZED_USD, SMART_MONEY_RANK_CUTOFF } from "@blast/core/modules/social/contracts/smart-money.ts";
import { parseSmartMoney, smartMoneyStatement, type SmartSource } from "./smart-money.ts";

const COIN = "0x" + "0".repeat(63) + "b::coin::ORBIT";
const WALLET = "0x" + "1".repeat(64);
/**
 * Every mode's statement text with the switch off, as main served it before blast-infra's ranking
 * (sha-256 of its text before this change, at e574f7602): `BLAST_SMART_MONEY_INFRA_RANK=0` is provably unchanged.
 * Any deliberate edit to a worker statement must re-pin these digests in the same change.
 */
const WORKER_STATEMENTS: Readonly<Record<string, string>> = {
  "leaderboard=1": "8e747b6a0154009cde227cda1e2fb0c75e9d503f62f9e6d35fb0cdc5f833cdc3",
  [`levels=1&coin=${encodeURIComponent(COIN)}`]: "9b7815763cc4a619dc392a92efe5fcd218b20c0b3bcac451a397db2417b72750",
  "positions=900:1:0:0,900:2:0:0": "a0d255e470f269ff94cebba983c43af7cf73d6324c90dbaf25247591da910b6f",
  [`coin=${encodeURIComponent(COIN)}&from_ms=1&to_ms=2`]: "390f2617fc937fc5d545cdf3dee5c5a0575a0878f404dfb78a82d7ee51ea6872",
  [`wallet=${WALLET}`]: "e29df3937fd67463656173be57171dded52fe756ed4539de32c8d955405267c3",
  "callsign=maya": "3655cbc788e7b96ce70c9f91edaa9a0599cc39cf6ab4bb8c2e0f4c12bccb7215",
  "callsign=maya&outcome=loss": "479d2c865057a3974637a92d11fc6fb998b2a2d72bedb4526667a72c5b822142",
  [`wallet=${WALLET}&outcome=all`]: "77b6bfa22f79664de6fb33c59e8f8f0e1613d72e8a959530b5948f4423ae204f",
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const statementOf = (query: string, source?: SmartSource) => smartMoneyStatement(parseSmartMoney(new URLSearchParams(query)), source);

test("with the switch off, every mode's statement is byte for byte the one before blast-infra's ranking", () => {
  for (const [query, digest] of Object.entries(WORKER_STATEMENTS)) {
    assert.equal(sha(statementOf(query)), digest, query);
    assert.equal(statementOf(query, "worker"), statementOf(query), query);
    assert.ok(!statementOf(query).includes("account_pnl_rank"), query);
  }
});

for (const source of ["label", "rank"] as const) test(`on blast-infra's ranking (${source}), smart is the Smart Money lookup everywhere it was the positive net; nothing else changes`, () => {
  for (const query of Object.keys(WORKER_STATEMENTS)) {
    const infra = statementOf(query, source);
    assertChainReadThroughViews(infra);
    const worker = statementOf(query);
    for (const smart of ["'smart',coalesce(net>0,false)", "'smart',coalesce(s.net>0,false)", "coalesce(s.net>0,false) AS smart", "WHERE s.net > 0"]) {
      assert.ok(!infra.includes(smart), `${query}: ${smart}`);
    }
    assert.ok(infra.includes("FROM smart_wallets sw WHERE sw.wallet="), `${query}: every mode computes smart`);
    // blast-infra's label when its columns are there; our copy of its rule only while they are not.
    const rule = `r.realized_rank <= ${SMART_MONEY_RANK_CUTOFF} AND r.realized_usd > ${SMART_MONEY_MIN_REALIZED_USD}`;
    assert.equal(infra.includes(rule), source === "rank", query);
    assert.equal(infra.includes(`WHERE w.${SMART_MONEY_COLUMNS.tag} AND w.realized_rank IS NOT NULL AND r.realized_usd IS NOT NULL\n`), source === "label", query);
    // Only `smart` (and the leaderboard's list, which is its Smart Money) moves: replacing the lookups with
    // the worker's figure gives back the worker's statement.
    // In every mode an account's row tags a wallet only while its link is public; a lone wallet's row always may.
    const lookup = (actor: string, linked: string) => `EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=${actor} AND (sw.entity_kind='wallet' OR ${linked}))`;
    const lookups = infra.split("FROM smart_wallets sw WHERE sw.wallet=").length - 1;
    const guarded = infra.split(/FROM smart_wallets sw WHERE sw\.wallet=[a-z.]+ AND \(sw\.entity_kind='wallet' OR (?:s\.)?linked\)/).length - 1;
    const own = infra.split(/'ownTag',EXISTS \(SELECT 1 FROM smart_wallets sw WHERE sw\.wallet=[a-z.]+ AND sw\.entity_kind='wallet'\),/).length - 1;
    assert.equal(guarded + own, lookups, `${query}: no unguarded lookup`);
    assert.ok(infra.includes("SELECT h.*, (a.portfolio_public AND n.named_from_ms <= h.first_ms) IS TRUE AS linked FROM totals h"), query);
    const restored = infra
      .replace(/\n {4}smart_wallets AS MATERIALIZED \([\s\S]*?\n {4}\),/, "")
      .replace(", (a.portfolio_public AND n.named_from_ms <= h.first_ms) IS TRUE AS linked FROM totals h", " FROM totals h")
      .replaceAll(/'ownTag',EXISTS \([^)]*\),/g, "")
      .replace("actors AS MATERIALIZED (SELECT wallet AS actor FROM smart_wallets)", "actors AS MATERIALIZED (SELECT DISTINCT actor FROM social_smart_positions WHERE sells > 0)")
      .replace(`WHERE ${lookup("actor", "linked")} ORDER BY (SELECT min(sw.realized_rank) FROM smart_wallets sw WHERE sw.wallet=actor AND (sw.entity_kind='wallet' OR linked)), actor`,
        `WHERE net>0 ORDER BY net DESC, actor LIMIT ${SMART_MONEY_LEADERBOARD_LIMIT}`)
      .replace(`WHERE ${lookup("t.actor", "s.linked")}`, "WHERE s.net > 0")
      .replaceAll(lookup("t.actor", "s.linked"), "coalesce(s.net>0,false)")
      .replaceAll(lookup("s.actor", "s.linked"), "coalesce(s.net>0,false)")
      .replaceAll(lookup("actor", "linked"), "coalesce(net>0,false)");
    assert.equal(restored, worker, query);
  }
  // The leaderboard's list on blast-infra's ranking is its Smart Money wallets, by rank, with no other cut.
  const leaderboard = statementOf("leaderboard=1", source);
  assert.ok(leaderboard.includes("actors AS MATERIALIZED (SELECT wallet AS actor FROM smart_wallets)"));
  assert.ok(!leaderboard.includes("LIMIT 50") && !leaderboard.includes("WHERE net>0"));
});
