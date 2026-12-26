import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { socialPortfolioPositionSchema } from "@blast/core/modules/social/contracts/portfolio-position.ts";
import { readPortfolioPosition } from "./position.ts";

const NOW = 1_800_000_000_000;
const SALE = `0x${"5a1e".padStart(64, "0")}`;
const COIN = `0x${"c01e".padStart(64, "0")}::coin::COIN`;
const OTHER = `0x${"07e5".padStart(64, "0")}::coin::OTHER`;
const A = `0x${"a".repeat(64)}`;
const B = `0x${"b".repeat(64)}`;
/** The PnL period opens at checkpoint 100; the wallets are synced through 200. */
const FIRST = "100";
const CUT = "200";

type Activity = Readonly<{ kind: string; checkpoint: number; actor?: string; coin?: string; quote?: string; tokens?: string | null; usd?: string | null }>;
type Movement = Readonly<{ checkpoint: number; owner?: string; received?: string; sent?: string; ambiguous?: boolean }>;
type Chain = Readonly<{ held: Readonly<Record<string, string>>; activity?: readonly Activity[]; movements?: readonly Movement[] }>;

const result = <Row extends QueryResultRow>(rows: readonly unknown[]) =>
  ({ rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] });

/**
 * The chain as the position read sees it: the wallets' balances of `COIN`, the settled activity (the
 * presale's rows are keyed by the sale, as `BLAST_LAUNCH_COINS` keys them) and the receipts' coverage
 * and balance movements, every movement in a transaction of its own.
 */
function chain({ held, activity = [], movements = [] }: Chain) {
  const reads: string[] = [];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []) {
      if (sql.includes("blast_pnl_period")) {
        reads.push("period");
        return result<Row>([{ first_checkpoint: FIRST, market_checkpoint: "250", presale_checkpoint: "250", receipt: null, receipt_ms: null, unchanged: null }]);
      }
      if (sql.includes("AS batch(owner_key text")) {
        const [batch] = JSON.parse(values[0] as string) as { owner_key: string; assets: { asset_id: string }[] }[];
        reads.push(`movements:${batch!.assets.map(asset => asset.asset_id).join(",")}`);
        return result<Row>([
          ...batch!.assets.map(({ asset_id }) => ({ owner_key: batch!.owner_key, asset_id, owner: null, checkpoint: null, tx_slot: null })),
          ...movements.map(move => ({
            owner_key: batch!.owner_key, asset_id: SALE, owner: move.owner ?? A, checkpoint: String(move.checkpoint), tx_slot: "1",
            timestamp_ms: String(move.checkpoint), received: move.received ?? "0", sent: move.sent ?? "0", counterparty: null,
            custody_ambiguous: move.ambiguous ?? false,
          })),
        ]);
      }
      if (sql.includes("AS w(owner_key, address, cut)")) {
        const rewards = sql.includes("vault_reward_payouts");
        reads.push(rewards ? "rewards" : "activity");
        const [keys, addresses] = values as [string[], string[]];
        return result<Row>(keys.flatMap((owner_key, index) => activity.filter(row => (row.actor ?? A) === addresses[index] && (row.kind === "reward_paid") === rewards).map(row => ({
          owner_key, kind: row.kind, accounting_complete: true, asset_id: row.coin === OTHER ? OTHER : SALE,
          presale_id: row.coin === OTHER ? null : SALE, timestamp_ms: String(row.checkpoint), coin_type: row.coin ?? COIN,
          presale_origin: row.coin !== OTHER, actor: row.actor ?? A, missing_curve: false, quote_amount: row.quote ?? "0",
          coin_amount: row.tokens ?? null, quote_refund: row.kind === "presale_claim" ? "0" : null, usd_value: row.usd ?? null,
          checkpoint: String(row.checkpoint), tx_slot: "1",
        }))));
      }
      if (sql.includes("chain_read_v1.wallet_sync")) {
        reads.push("holdings");
        const owners = values[0] as string[];
        return result<Row>(owners.map(owner => ({
          owner, status: "ready", checkpoint: CUT, timestamp_ms: String(NOW - 1_000), coin_type: held[owner] ? COIN : null,
          balance: held[owner] ?? null, name: "Coin", symbol: "COIN", decimals: 0, icon_url: null, presale_id: SALE, launch_id: null,
          verified_team: null, usd_price: "0.004", as_of_ms: String(NOW - 5_000), missing_curve: false, price_unavailable: false,
        })));
      }
      if (sql.includes("LIMIT 100")) {
        reads.push("wallet balances");
        const [owners, coin] = values as [string[], string];
        return result<Row>(coin === COIN ? owners.filter(owner => held[owner]).sort().map(owner => ({ address: owner, balance: held[owner] })) : []);
      }
      throw new Error(`Unexpected read: ${sql.slice(0, 80)}`);
    },
  };
  return { db, reads };
}

// A presale committed 10 USD before the PnL period opened; the claim delivered 5,000 tokens inside it.
const presale: readonly Activity[] = [
  { kind: "presale_commit", checkpoint: 90, quote: "1000", usd: "10" },
  { kind: "presale_claim", checkpoint: 120, tokens: "5000" },
];
const claimed: Movement = { checkpoint: 120, received: "5000" };

test("a presale committed before the PnL period keeps its cost in the basis scope", async () => {
  const { db, reads } = chain({ held: { [A]: "5000" }, activity: [...presale, { kind: "trade_buy", checkpoint: 130, coin: OTHER, tokens: "7", usd: "1" }], movements: [claimed] });
  const position = await readPortfolioPosition(db, [A], COIN, NOW);
  socialPortfolioPositionSchema.parse(position);
  assert.deepEqual(position, {
    coin_type: COIN, wallet_sync: { status: "ready", checkpoint: CUT, as_of_ms: NOW - 1_000 }, balance: "5000",
    wallets: [{ address: A, balance: "5000" }],
    basis_usd: "10.00", basis_complete: true, pnl_usd: "10.00", pnl_multiple: "2.0000",
  });
  assert.ok(reads.includes(`movements:${SALE}`), "the movements read covers only the page's coin");
  const exact = await readPortfolioPosition(db, [A], COIN, NOW, { includeExactBasis: true });
  socialPortfolioPositionSchema.parse(exact);
  assert.deepEqual(exact, { ...position, basis_usd_exact: "10" });
});

test("a routed buy the indexer could not settle keeps the presale cost and leaves only its own cost unknown", async () => {
  const activity = [...presale, { kind: "trade_buy", checkpoint: 150, tokens: "1000", usd: null }];
  const exact = await readPortfolioPosition(chain({ held: { [A]: "6000" }, activity,
    movements: [claimed, { checkpoint: 150, received: "1000", ambiguous: true }] }).db, [A], COIN, NOW);
  assert.equal(exact.basis_usd, "10.00", "custody matches the fill exactly, so the earlier basis stands");
  assert.equal(exact.basis_complete, false);
  assert.equal(exact.basis_unavailable_reason, undefined);
  const unproved = await readPortfolioPosition(chain({ held: { [A]: "6500" }, activity,
    movements: [claimed, { checkpoint: 150, received: "1500", ambiguous: true }] }).db, [A], COIN, NOW);
  assert.equal(unproved.basis_usd, null, "an ambiguous movement the fills do not explain still resets the inventory");
});

test("tokens received by transfer say so, across every wallet that holds the coin", async () => {
  const { db } = chain({ held: { [A]: "5000", [B]: "500" }, activity: presale,
    movements: [claimed, { checkpoint: 160, owner: B, received: "500" }] });
  const position = await readPortfolioPosition(db, [B, A], COIN, NOW);
  socialPortfolioPositionSchema.parse(position);
  assert.equal(position.balance, "5500");
  assert.deepEqual(position.wallets, [{ address: A, balance: "5000" }, { address: B, balance: "500" }]);
  assert.equal(position.basis_usd, "10.00");
  assert.equal(position.basis_complete, false);
  assert.equal(position.basis_unavailable_reason, "transfer_in");
  // A reader that asks what was sent gets the bought part's figures: 5,000 at $0.004 for $10.
  const { basis_unavailable_reason, received_atoms, ...bought } = await readPortfolioPosition(db, [B, A], COIN, NOW, { includeReceived: true });
  assert.deepEqual([received_atoms, basis_unavailable_reason], ["500", undefined]);
  assert.deepEqual([bought.balance, bought.basis_usd, bought.basis_complete, bought.pnl_usd], ["5500", "10.00", true, "10.00"]);
  const mixed = await readPortfolioPosition(chain({ held: { [A]: "6000", [B]: "500" },
    activity: [...presale, { kind: "trade_buy", checkpoint: 150, tokens: "1000", usd: null }],
    movements: [claimed, { checkpoint: 150, received: "1000" }, { checkpoint: 160, owner: B, received: "500" }] }).db, [A, B], COIN, NOW);
  assert.equal(mixed.basis_complete, false);
  assert.equal(mixed.basis_unavailable_reason, undefined, "an unpriced buy beside the transfer is not explained by the transfer");
});

test("a holder reward joins the position at no cost", async () => {
  const position = await readPortfolioPosition(chain({ held: { [A]: "5500" }, activity: [...presale, { kind: "reward_paid", checkpoint: 160, tokens: "500", usd: "0" }],
    movements: [claimed, { checkpoint: 160, received: "500", ambiguous: true }] }).db, [A], COIN, NOW);
  // 5,500 held at $0.004 for the $10 the presale took.
  assert.deepEqual([position.basis_usd, position.basis_complete, position.pnl_usd], ["10.00", true, "12.00"]);
});

test("a coin no wallet holds answers an empty position without reading the ledger", async () => {
  const { db, reads } = chain({ held: {} });
  const position = await readPortfolioPosition(db, [A], COIN, NOW);
  assert.deepEqual(position, { coin_type: COIN, wallet_sync: { status: "ready", checkpoint: CUT, as_of_ms: NOW - 1_000 }, balance: "0", wallets: [], ...NO_COST_BASIS });
  assert.deepEqual(reads.sort(), ["holdings", "wallet balances"]);
});
