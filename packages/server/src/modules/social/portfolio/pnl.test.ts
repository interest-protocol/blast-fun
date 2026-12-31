import assert from "node:assert/strict";
import test from "node:test";

import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import type { WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import type { CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { periodResult, periodResults } from "./pnl-period.ts";
import { historyPnl, lifetimePnl, pnlHistory, unknownReasons } from "@blast/server/modules/social/portfolio/pnl.ts";
import { readPnlLedger } from "@blast/server/modules/social/portfolio/pnl-ledger.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";

const NOW = 1_800_000_000_000;
const SALE = `0x${"a".repeat(64)}`;
const OTHER = `0x${"b".repeat(64)}`;
const COIN = `${SALE}::coin::COIN`;
const metadata = [{ presale_id: SALE, coin_type: COIN, symbol: "COIN", icon_url: "https://i.blast.test/coin.png", decimals: 0 }];
const validator = createSocialValidator();
const row = (kind: CostBasisRow["kind"], amount: string, usd: string | null, extra: Partial<CostBasisRow> = {}): CostBasisRow => ({
  kind, asset_id: SALE, presale_id: SALE, actor: "wallet-a", coin_amount: amount, quote_amount: "1", quote_refund: null, usd_value: usd, ...extra,
});
function wallet(balance: string, price: string | null = "2", age = 0): WalletHoldings {
  return {
    sync: { status: "ready", checkpoint: "10", as_of_ms: NOW },
    holdings: balance === "0" ? [] : [{ coin_type: COIN, symbol: "COIN", name: null, icon_url: null, decimals: 0, presale_id: SALE, balance, price: price === null ? null : { usd_price: price, as_of_ms: NOW - age }, priceUnavailable: false }],
  };
}
const pnl = (rows: readonly CostBasisRow[], balance: string, price: string | null = "2") => lifetimePnl({ rows, truncated: false }, wallet(balance, price), metadata, NOW);

test("PnL reports the verified observation without restamping the original holdings", () => {
  const snapshot = wallet("100");
  const observation = { checkpoint: "9", as_of_ms: NOW - 1500 };
  const result = lifetimePnl({ rows: [row("trade_buy", "100", "120")], truncated: false, observation }, snapshot, metadata, NOW);
  assert.deepEqual(result.wallet_sync, { status: "ready", ...observation });
  assert.equal(snapshot.sync.checkpoint, "10");
});

test("opening holdings retain unknown cost through mixed buys, partial sales and linked-wallet transfers", () => {
  const opening = row("pnl_opening_balance", "100", null);
  const bought = row("trade_buy", "100", "100", { actor: "wallet-b" });
  const held = pnl([opening, bought], "200");
  assert.equal(held.period, "since_launch");
  assert.equal(held.assets[0].tracked_balance, "200");
  assert.equal(held.assets[0].basis_usd, null);
  assert.deepEqual(held.totals, { realized_usd: "0.00", unrealized_usd: null, total_usd: null });
  const partial = pnl([opening, bought, row("trade_sell", "50", "200", { actor: "wallet-b" })], "150");
  assert.deepEqual(partial.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
  const closed = pnl([opening, bought, row("trade_sell", "200", "400")], "0");
  assert.deepEqual(closed.totals, { realized_usd: null, unrealized_usd: "0.00", total_usd: null });
  assert.equal(pnl([opening, bought], "200", null).totals.total_usd, null);
  assert.deepEqual(validator.validate("pnl-response", partial).errors, []);
});

test("prelaunch presale commitments keep later claims unknown across contributions and refunds", () => {
  const opening = row("pnl_opening_commitment", "0", null, { quote_amount: "0" });
  for (const refund of ["0", "20", "100"]) {
    const claim = row("presale_claim", "100", null, { quote_refund: refund });
    for (const additions of [[], [row("presale_commit", "0", "50", { quote_amount: "50" })]]) {
      const answer = pnl([opening, ...additions, claim, row("trade_sell", "50", "100")], "50");
      assert.equal(answer.assets[0].basis_usd, null);
      assert.deepEqual(answer.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
    }
  }
  const otherWallet = pnl([opening,
    row("presale_commit", "0", "50", { actor: "wallet-b", quote_amount: "50" }),
    row("presale_claim", "100", null, { actor: "wallet-b", quote_refund: "0" }),
  ], "100");
  assert.equal(otherWallet.assets[0].basis_usd, "50.00", "an unclaimed opening commitment cannot contaminate another wallet's priced claim");
});

test("PnL remains unavailable before launch, including accounts without linked wallets", async () => {
  const inactive = { async read() { return { rows: [] }; } } as unknown as ReadableDatabase;
  await assert.rejects(readPnlLedger(inactive, []), { code: "service_unavailable" });
  await assert.rejects(readPnlLedger(inactive, ["wallet-a"]), { code: "service_unavailable" });
  const active = { async read() { return { rows: [{ first_checkpoint: "100" }] }; } } as unknown as ReadableDatabase;
  assert.deepEqual(await readPnlLedger(active, []), { rows: [], truncated: false, heldAssets: [] });
});

test("PnL since launch keeps closed assets and averages partial sells, profits and losses", () => {
  const buys = [row("trade_buy", "100", "100"), row("trade_buy", "100", "300")];
  const partial = [...buys, row("trade_sell", "50", "150")];
  assert.deepEqual(pnl(partial, "150", "3").totals, { realized_usd: "50.00", unrealized_usd: "150.00", total_usd: "200.00" });
  const closed = pnl([...partial, row("trade_sell", "150", "150")], "0");
  assert.equal(closed.assets.length, 1);
  assert.deepEqual(closed.totals, { realized_usd: "-100.00", unrealized_usd: "0.00", total_usd: "-100.00" });
  assert.equal(closed.assets[0].basis_usd, "0.00");
  assert.equal(closed.assets[0].icon_url, metadata[0].icon_url, "closed assets retain their coin icon without a wallet holding");
  assert.deepEqual(validator.validate("pnl-response", closed).errors, []);
});

test("all indexed buys and sells of Blast coins contribute cost and proceeds regardless of venue", () => {
  const rows = [row("trade_buy", "100", "900"), row("trade_buy", "100", "100")];
  assert.deepEqual(pnl(rows, "200").totals, { realized_usd: "0.00", unrealized_usd: "-600.00", total_usd: "-600.00" });
  const sold = [...rows, row("trade_sell", "50", "1000")];
  assert.deepEqual(pnl(sold, "150").totals, { realized_usd: "750.00", unrealized_usd: "-450.00", total_usd: "300.00" });
  assert.equal(pnl([...sold, row("trade_sell", "50", "25")], "100").totals.realized_usd, "525.00");
});

test("presale claims use indexed commitments and deduct the refunded share", () => {
  const rows = [row("presale_commit", "0", "100", { quote_amount: "100" }), row("presale_claim", "80", null, { quote_refund: "20" }), row("trade_sell", "80", "160")];
  assert.equal(pnl(rows, "0").totals.realized_usd, "80.00");
});

test("stale marks, truncation, synchronization and transfer mismatches keep PNL unavailable", () => {
  const rows = [row("trade_buy", "100", "100"), row("trade_sell", "50", "100")];
  assert.equal(pnl([row("trade_sell", "100", "200")], "0").totals.realized_usd, "0.00", "only coins somebody sent were sold");
  assert.equal(pnl([row("presale_claim", "100", null)], "100").totals.total_usd, null, "A missing commitment is missing history, not a missing price");
  assert.equal(pnl([row("trade_buy", "100", "invalid")], "100").totals.total_usd, null);
  const stale = lifetimePnl({ rows, truncated: false }, wallet("50", "2", 120_001), metadata, NOW);
  assert.deepEqual(stale.totals, { realized_usd: "50.00", unrealized_usd: null, total_usd: null });
  assert.equal(pnl(rows, "25").totals.realized_usd, null);
  assert.equal(pnl(rows, "25").totals.unrealized_usd, null);
  assert.equal(pnl(rows, "25").assets[0].basis_usd, null);
  for (const status of ["syncing", "stale"] as const) {
    const snapshot = wallet("50");
    const answer = lifetimePnl({ rows, truncated: false }, { ...snapshot, sync: { ...snapshot.sync, status } }, metadata, NOW);
    assert.equal(answer.history_complete, false);
    assert.equal(answer.totals.realized_usd, null);
  }
  const truncated = lifetimePnl({ rows: [], truncated: true }, wallet("0"), [], NOW);
  assert.equal(truncated.history_complete, false);
  assert.equal(truncated.totals.total_usd, null);
});

test("missing historical USD values and current prices leave PnL since launch unavailable", () => {
  const rows = [row("trade_buy", "100", null), row("trade_sell", "40", null)];
  const snapshot = wallet("60", null);
  const answer = lifetimePnl({ rows, truncated: false }, {
    ...snapshot, holdings: snapshot.holdings.map((holding) => ({ ...holding, priceUnavailable: true })),
  }, metadata, NOW);
  assert.deepEqual(answer.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
  assert.equal(answer.assets[0].basis_usd, null);
  assert.equal(answer.assets[0].unrealized_usd, null);
  assert.equal(answer.assets[0].total_usd, null);
  assert.equal(answer.history_complete, true);
  assert.equal(rows[0].usd_value, null, "The source ledger remains unchanged");
  assert.deepEqual(validator.validate("pnl-response", answer).errors, []);
  assert.deepEqual(pnl(rows, "60", null).totals, answer.totals, "A missing mark is unknown even without an explicit unavailable flag");
  assert.equal(pnl([row("trade_buy", "100", "100")], "100", null).totals.total_usd, null, "Missing marks cannot establish a loss");
  assert.equal(pnl([row("trade_buy", "100", null)], "100").totals.total_usd, null, "Known marks cannot establish an unknown cost");
  assert.equal(pnl([row("trade_buy", "100", null), row("trade_sell", "100", "200")], "0").totals.realized_usd, null);
  assert.equal(pnl([row("trade_buy", "100", "100"), row("trade_sell", "100", null)], "0").totals.realized_usd, null);
});

test("an unknown total names its reason: the price, or what left the cost or the result unknown", () => {
  const bought = row("trade_buy", "100", "100");
  const opening = row("pnl_opening_balance", "100", null);
  const claim = row("presale_claim", "100", null);
  const sent = row("pnl_transfer_out", "100", null);
  const returned = row("pnl_transfer_in", "100", null);
  const cases: readonly (readonly [string, readonly CostBasisRow[], string, readonly string[]])[] = [
    ["a price", [bought], "100", ["price"]],
    ["a later gap is not the reason", [opening, row("trade_buy", "100", null)], "200", ["opening"]],
    ["a sale of coins with a gap", [opening, row("trade_sell", "100", "150")], "0", ["opening"]],
    ["coins with a gap that left and came back", [opening, sent, returned], "100", ["opening"]],
    ["an opening commitment", [row("pnl_opening_commitment", "0", null), claim], "100", ["claim"]],
    ["a claim without dollars, still partly locked", [row("presale_claim", "300", null, { vested: true }), { ...returned, unlocked: true }], "100", ["claim"]],
    ["an opening commitment never claimed", [row("pnl_opening_commitment", "0", null), row("trade_buy", "100", null, { actor: "wallet-b" })], "100", ["trade"]],
    ["a balance change without an order", [bought, row("pnl_unordered_balance", "100", null)], "100", ["movement"]],
    ["coins back after such a change", [bought, row("pnl_unordered_balance", "0", null), returned], "100", ["movement"]],
    ["a sale inside such a change", [bought, row("trade_sell", "100", "150", { pnl_cost_unknown: true })], "0", ["movement"]],
    ["a sale without dollars", [bought, row("trade_sell", "100", null)], "0", ["trade"]],
    ["only sent coins sold without dollars", [returned, row("trade_sell", "100", null), row("pnl_unordered_balance", "100", null)], "100", ["movement"]],
    ["a buy without an amount", [row("trade_buy", "0", "100", { coin_amount: null })], "0", ["trade"]],
  ];
  const reasons = (rows: readonly CostBasisRow[], balance: string, price: string | null) => {
    const history = pnlHistory({ rows, truncated: false });
    return [...unknownReasons(history, historyPnl(history, wallet(balance, price), metadata, NOW))];
  };
  assert.deepEqual(reasons([bought], "100", "2"), []);
  for (const [name, rows, balance, expected] of cases) assert.deepEqual(reasons(rows, balance, name === "a price" ? null : "2"), expected, name);
});

test("unpriced presale commitments keep cost and PnL incomplete", () => {
  const rows = [row("presale_commit", "0", null, { quote_amount: "100" }), row("presale_claim", "80", null, { quote_refund: "20" })];
  assert.deepEqual(pnl(rows, "80", null).totals, { realized_usd: "0.00", unrealized_usd: null, total_usd: null });
  assert.equal(pnl(rows, "80", null).assets[0].basis_usd, null);
  assert.equal(pnl([row("presale_commit", "0", "100", { quote_amount: "100" }), ...rows], "80", null).assets[0].basis_usd, null);
});

test("zero basis and zero prices produce finite gains and full losses; cents round exactly", () => {
  assert.equal(pnl([row("trade_buy", "100", "0")], "100").totals.unrealized_usd, "200.00");
  assert.equal(pnl([row("trade_buy", "100", "100")], "100", "0").totals.unrealized_usd, "-100.00");
  assert.equal(pnl([row("trade_buy", "3", "0.1"), row("trade_sell", "3", "0.085")], "0").totals.realized_usd, "-0.02");
  assert.equal(pnl([row("trade_buy", "3", "0.1"), row("trade_sell", "3", "0.099")], "0").totals.realized_usd, "0.00");
});

test("per-asset totals add exactly across wallets and coins", () => {
  const rows = [row("trade_buy", "100", "100"), row("trade_sell", "100", "200", { actor: "wallet-b" }), row("trade_buy", "100", "100", { asset_id: OTHER, presale_id: OTHER }), row("trade_sell", "100", "25", { asset_id: OTHER, presale_id: OTHER })];
  const answer = lifetimePnl({ rows, truncated: false }, wallet("0"), [...metadata, { presale_id: OTHER, coin_type: `${OTHER}::coin::OTHER`, symbol: "OTHER", icon_url: null, decimals: 0 }], NOW);
  assert.deepEqual(answer.assets.map((asset) => asset.realized_usd), ["100.00", "-75.00"]);
  assert.equal(answer.totals.total_usd, "25.00");
  assert.equal(answer.assets[1].icon_url, null);
  assert.deepEqual(validator.validate("pnl-response", answer).errors, []);
  assert.equal(pnl([], "0").totals.total_usd, "0.00");
});

test("curve assets retain their launch identity and require one valid origin in the public contract", () => {
  const launch = OTHER;
  const answer = lifetimePnl({ rows: [row("trade_buy", "100", "100", { asset_id: launch, presale_id: null })], truncated: false }, wallet("100"),
    [{ ...metadata[0], presale_id: null, launch_id: launch }], NOW);
  assert.equal(answer.assets[0].launch_id, launch);
  assert.equal(answer.assets[0].presale_id, null);
  assert.equal(answer.totals.total_usd, "100.00");
  assert.deepEqual(validator.validate("pnl-response", answer).errors, []);
  assert.ok(validator.validate("pnl-response", { ...answer, assets: [{ ...answer.assets[0], launch_id: undefined }] }).errors.length);
});


test("ambiguous transaction ordering makes PnL history incomplete", () => {
  const ambiguous = lifetimePnl({ rows: [row("trade_buy", "100", "100"), row("trade_sell", "100", "120", { accounting_complete: false })], truncated: false }, wallet("0"), metadata, NOW);
  assert.equal(ambiguous.history_complete, false);
  assert.equal(ambiguous.totals.total_usd, null);
  assert.equal(ambiguous.assets[0].realized_usd, null);
});

test("an unaccounted row hides only its own coin's figures; the account's totals stay unknown", () => {
  const other = { presale_id: OTHER, coin_type: `${OTHER}::coin::OTHER`, symbol: "OTHER", icon_url: null, decimals: 0 };
  const rows = [row("trade_buy", "100", "100"), row("trade_buy", "100", "50", { asset_id: OTHER, presale_id: OTHER }), row("trade_unresolved", "0", null, { asset_id: OTHER, presale_id: OTHER, accounting_complete: false })];
  const answer = lifetimePnl({ rows, truncated: false }, wallet("100"), [...metadata, other], NOW);
  const [coin, unaccounted] = answer.assets;
  assert.deepEqual([coin.basis_usd, coin.unrealized_usd], ["100.00", "100.00"]);
  assert.deepEqual([unaccounted.basis_usd, unaccounted.realized_usd], [null, null]);
  assert.equal(answer.history_complete, false);
  assert.deepEqual(answer.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
  assert.deepEqual(validator.validate("pnl-response", answer).errors, []);
  const truncated = lifetimePnl({ rows, truncated: true }, wallet("100"), [...metadata, other], NOW);
  assert.equal(truncated.assets[0].basis_usd, null);
});

test("an unresolved net-zero round trip cannot silently preserve a prior PnL figure", () => {
  const answer = pnl([
    row("trade_buy", "100", "100"),
    row("trade_unresolved", "0", null, { accounting_complete: false }),
  ], "100");
  assert.equal(answer.history_complete, false);
  assert.deepEqual(answer.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
});


test("curve all-venue PnL preserves launch identity while unknown costs and marks stay unavailable", () => {
  const launch = OTHER;
  const curveMetadata = [{ ...metadata[0], presale_id: null, launch_id: launch }];
  const rows = [row("trade_buy", "100", null, { asset_id: launch, presale_id: null }), row("trade_sell", "40", "80", { asset_id: launch, presale_id: null })];
  const answer = lifetimePnl({ rows, truncated: false }, wallet("60"), curveMetadata, NOW);
  assert.equal(answer.history_complete, true);
  assert.equal(answer.assets[0].launch_id, launch);
  assert.equal(answer.assets[0].basis_usd, null);
  assert.deepEqual(answer.totals, { realized_usd: null, unrealized_usd: null, total_usd: null });
  const knownCost = rows.map((trade) => trade.kind === "trade_buy" ? { ...trade, usd_value: "100" } : trade);
  const missingMark = lifetimePnl({ rows: knownCost, truncated: false }, wallet("60", null), curveMetadata, NOW);
  assert.deepEqual(missingMark.totals, { realized_usd: "40.00", unrealized_usd: null, total_usd: null });
  assert.deepEqual(validator.validate("pnl-response", missingMark).errors, []);
});

test("a sale of an unknown amount leaves the realised P&L unknown, never zero", () => {
  const answer = pnl([row("trade_buy", "100", "100"), row("trade_sell", "0", "60", { coin_amount: null })], "100");
  assert.deepEqual([answer.assets[0].realized_usd, answer.totals.realized_usd, answer.totals.total_usd], [null, null, null]);
});

test("wallet trades isolate a full exit and the subsequent repurchase, preserving lifetime totals", () => {
  const rows = [row("trade_buy", "100", "100"), row("trade_sell", "50", "80")];
  const read = (held: string) => lifetimePnl({ rows, truncated: false }, wallet(held, "1.40"), metadata, NOW, "wallet");
  assert.deepEqual(read("50").assets[0].open_trade, { invested_usd: "100.00", realized_usd: "30.00", prices: [1, 1.6], bought: true });
  assert.equal(read("50").totals.total_usd, "50.00");
  rows.push(row("trade_sell", "50", "65"));
  const closed = { invested_usd: "100.00", realized_usd: "45.00", prices: [1, 1.6, 1.3], bought: true };
  assert.deepEqual(read("0").assets[0].last_closed_trade, closed);
  rows.push(row("trade_buy", "100", "200"), row("trade_sell", "50", "70"));
  const next = read("50");
  assert.deepEqual(next.assets[0].last_closed_trade, closed);
  assert.deepEqual(next.assets[0].open_trade, { invested_usd: "200.00", realized_usd: "-30.00", prices: [2, 1.4], bought: true });
  assert.equal(next.totals.total_usd, "-15.00");
  assert.equal(next.assets[0].invested_usd, "300.00");
  assert.equal(read("51").assets[0].open_trade, undefined);
  assert.equal(pnl(rows, "50").assets[0].open_trade, undefined);
  rows.push(row("trade_sell", "50", "50"));
  assert.deepEqual(read("0").assets[0].last_closed_trade, { invested_usd: "200.00", realized_usd: "-80.00", prices: [2, 1.4, 1], bought: true });
  rows.push(row("trade_buy", "1", null));
  assert.equal(read("1").assets[0].open_trade, undefined);
});

test("a known trade after an unpriced full exit can be shared without guessing lifetime PnL", () => {
  const rows = [row("pnl_opening_balance", "20", null), row("trade_sell", "20", "90"), row("trade_buy", "100", "100")];
  const read = (held: string) => lifetimePnl({ rows, truncated: false }, wallet(held, "1.40"), metadata, NOW, "wallet").assets[0];
  assert.deepEqual(read("100").open_trade, { invested_usd: "100.00", realized_usd: "0.00", prices: [1], bought: true });
  assert.equal(read("100").last_closed_trade, undefined);
  rows.push(row("trade_sell", "100", "130"));
  assert.deepEqual(read("0").last_closed_trade, { invested_usd: "100.00", realized_usd: "30.00", prices: [1, 1.3], bought: true });
  assert.equal(read("0").realized_usd, null);
});

test("claim costs count towards ROI but never become market prices", () => {
  const rows = [
    row("trade_buy", "100", "100"),
    row("presale_commit", "0", "100", { quote_amount: "100" }),
    row("presale_claim", "80", null, { quote_refund: "20" }),
    row("trade_sell", "180", "360"),
  ];
  const result = lifetimePnl({ rows, truncated: false }, wallet("0", "1.40"), metadata, NOW, "wallet").assets[0]!;
  assert.equal(result.invested_usd, "180.00");
  assert.deepEqual(result.last_closed_trade?.prices, [1, 2]);
});

const week = 7 * 86_400_000;
const openingBuy = (usd: string) => row("trade_buy", "1", usd, { timestamp_ms: String(NOW - week - 1) });

function historical(price?: string) {
  return { read: async () => ({ rows: price ? [{ coin: COIN, cut: String(NOW - week), price }] : [] }) } as unknown as ReadableDatabase;
}

test("weekly PnL ends at the receipt timestamp and excludes a newer wallet price", async () => {
  const observation = { checkpoint: "9", as_of_ms: NOW - 1000 };
  const end = observation.as_of_ms;
  const rows = [row("trade_buy", "1", "100", { timestamp_ms: String(end - week - 1) })];
  const prices = { read: async () => ({ rows: [
    { coin: COIN, cut: String(end - week), price: "150" },
    { coin: COIN, cut: String(end), price: "170" },
  ] }) } as unknown as ReadableDatabase;
  const result = await periodResult(prices, { rows, truncated: false, observation }, wallet("1", "200"), metadata, NOW, "1w");
  assert.deepEqual([result.start_ms, result.end_ms, result.total_usd], [end - week, end, "20.00"]);
  assert.equal(result.daily_usd.length, 8);
  const unpriced = await periodResult(prices, { rows, truncated: false, observation }, wallet("1", null), metadata, NOW, "1w");
  assert.deepEqual(unpriced, result);
  const noClose = await periodResult(historical(), { rows, truncated: false, observation }, wallet("1", "200"), metadata, NOW, "1w");
  assert.equal(noClose.total_usd, null);
});

test("several accounts' weekly PnL is each one's own, from one price read", async () => {
  let reads = 0;
  const db = historical("150");
  const counted = { read: (...args: Parameters<ReadableDatabase["read"]>) => { reads += 1; return db.read(...args); } } as unknown as ReadableDatabase;
  const books = [
    { ledger: { rows: [openingBuy("100"), row("trade_sell", "1", "200", { timestamp_ms: String(NOW - 1) })], truncated: false }, wallet: wallet("0"), assets: metadata },
    { ledger: { rows: [], truncated: true }, wallet: wallet("1", "200"), assets: metadata },
    { ledger: { rows: [openingBuy("100")], truncated: false }, wallet: wallet("1", "200"), assets: metadata },
  ];
  const together = await periodResults(counted, books, NOW, "1w");
  assert.equal(reads, 1);
  assert.deepEqual([together[0]!.total_usd, together[2]!.total_usd], ["50.00", "50.00"]);
  for (const [at, { ledger, wallet: held, assets }] of books.entries()) {
    assert.deepEqual(together[at], await periodResult(db, ledger, held, assets, NOW, "1w"));
  }
});

test("weekly realized gains include original cost while the total counts only in-period gains", async () => {
  const rows = [openingBuy("100"), row("trade_sell", "1", "200", { timestamp_ms: String(NOW - 1) })];
  const result = await periodResult(historical("150"), { rows, truncated: false }, wallet("0"), metadata, NOW, "1w");
  assert.equal(result.realized_usd, "100.00");
  assert.equal(result.unrealized_change_usd, "-50.00");
  assert.equal(result.total_usd, "50.00");
  assert.equal(result.capital_usd, "150.00");
  assert.deepEqual(result.daily_usd, ["0.00", null, null, null, null, null, null, "50.00"]);
  const missing = await periodResult(historical(), { rows, truncated: false }, wallet("0"), metadata, NOW, "1w");
  assert.equal(missing.total_usd, null);
  assert.equal(missing.realized_usd, "100.00");
});

test("period change subtracts before rounding, and a withdrawal cannot become a loss", async () => {
  const rows = [openingBuy("1.004")];
  const read = (held: string) => periodResult(historical("1.006"), { rows, truncated: false }, wallet(held, "1.006"), metadata, NOW, "1w");
  assert.equal((await read("1")).total_usd, "0.00");
  rows.push(row("pnl_transfer_out", "1", null, { timestamp_ms: String(NOW - 1) }));
  assert.equal((await read("0")).total_usd, null);
});

test("a partial withdrawal keeps acquisition spend and prorates the cost of the remainder", () => {
  const rows = [row("trade_buy", "100", "100"), row("pnl_transfer_out", "50", null)];
  const read = (held: string) => lifetimePnl({ rows, truncated: false }, wallet(held), metadata, NOW, "wallet").assets[0]!;
  assert.equal(read("50").basis_usd, "50.00");
  assert.equal(read("50").open_trade?.invested_usd, "100.00");
  rows.push(row("trade_sell", "50", "100"));
  const closed = read("0");
  assert.equal(closed.invested_usd, "100.00");
  assert.equal(closed.last_closed_trade?.invested_usd, "100.00");
  assert.equal(closed.realized_usd, "50.00");
});

test("bought coins that leave and come back keep their acquisition cost", () => {
  const rows = [row("trade_buy", "10", "50"), row("pnl_transfer_out", "10", null), row("pnl_transfer_in", "10", null)];
  assert.equal(pnl(rows, "10").assets[0].basis_usd, "50.00");
  assert.equal(pnl([...rows, row("trade_sell", "10", "80")], "0").totals.realized_usd, "30.00");
  // The wallet's trade gets its spend back too, whether the next buy comes before or after the return.
  const [buy, out, back] = rows as [CostBasisRow, CostBasisRow, CostBasisRow];
  const next = row("trade_buy", "1", "3");
  for (const order of [[buy, out, back, next], [buy, out, next, back]]) {
    const closed = lifetimePnl({ rows: [...order, row("trade_sell", "11", "60")], truncated: false }, wallet("0"), metadata, NOW, "wallet").assets[0]!;
    assert.deepEqual([closed.last_closed_trade?.invested_usd, closed.last_closed_trade?.realized_usd], ["53.00", "7.00"]);
  }
  // Coins that come back in parts, with a sale in between, bring their whole cost.
  const parts = [row("trade_buy", "100", "100"), row("pnl_transfer_out", "100", null), row("pnl_transfer_in", "50", null),
    row("trade_sell", "25", "40"), row("pnl_transfer_in", "50", null), row("trade_sell", "75", "120")];
  const closed = lifetimePnl({ rows: parts, truncated: false }, wallet("0"), metadata, NOW, "wallet").assets[0]!;
  assert.deepEqual([closed.last_closed_trade?.invested_usd, closed.last_closed_trade?.realized_usd], ["100.00", "60.00"]);
  // Half of what is away comes back: half of the earlier trade's $100 and half of this trade's own $200.
  const pooled = [row("trade_buy", "100", "100"), row("pnl_transfer_out", "100", null), row("trade_buy", "100", "400"),
    row("pnl_transfer_out", "50", null), row("pnl_transfer_in", "75", null), row("trade_sell", "125", "600")];
  const mixed = lifetimePnl({ rows: pooled, truncated: false }, wallet("0"), metadata, NOW, "wallet").assets[0]!;
  assert.deepEqual([mixed.last_closed_trade?.invested_usd, mixed.last_closed_trade?.realized_usd], ["450.00", "250.00"]);
});

test("a trade's spend counts a vested claim only as its coins unlock", () => {
  const closed = (rows: readonly CostBasisRow[]) => {
    const trade = lifetimePnl({ rows, truncated: false }, wallet("0"), metadata, NOW, "wallet").assets[0]!.last_closed_trade;
    return [trade?.invested_usd, trade?.realized_usd];
  };
  const locked = [row("trade_buy", "100", "100"), row("presale_commit", "0", "900", { quote_amount: "900" }),
    row("presale_claim", "300", null, { quote_refund: "0", vested: true }), row("trade_sell", "100", "150")];
  assert.deepEqual(closed(locked), ["100.00", "50.00"]);
  assert.deepEqual(closed([...locked, row("pnl_transfer_in", "100", null, { unlocked: true }), row("trade_sell", "100", "380")]), ["300.00", "80.00"]);
});

test("a claim that is still locked is no trade yet", () => {
  const rows = [row("presale_commit", "0", "10", { quote_amount: "10" }), row("presale_claim", "300", null, { quote_refund: "0", vested: true })];
  const read = (more: readonly CostBasisRow[], balance: string) =>
    lifetimePnl({ rows: [...rows, ...more], truncated: false, heldAssets: [SALE], uncoveredAssets: new Set() }, wallet(balance), metadata, NOW);
  const locked = read([], "0");
  assert.deepEqual([locked.assets, locked.history_complete], [[], true]);
  const unlocked = read([row("pnl_transfer_in", "150", null, { unlocked: true })], "150").assets[0];
  assert.deepEqual([unlocked?.basis_usd, unlocked?.realized_usd], ["5.00", "0.00"]);
});

test("a coin the account was only sent is no row of its record", () => {
  const read = (rows: readonly CostBasisRow[], balance: string) =>
    lifetimePnl({ rows, truncated: false, heldAssets: [SALE], uncoveredAssets: new Set() }, wallet(balance), metadata, NOW);
  const gift = row("pnl_transfer_in", "100", null);
  const sent = read([gift], "100");
  assert.deepEqual([sent.assets, sent.totals.total_usd, sent.history_complete], [[], "0.00", true]);
  assert.equal(read([gift], "120").assets[0]?.total_usd, null, "a balance the record does not explain keeps its unknown row");
  assert.equal(read([row("trade_buy", "50", "50"), row("trade_sell", "50", "60"), gift], "100").assets[0]?.total_usd, "10.00", "a closed trade stays closed");
});

test("coins somebody sent during the week are no profit of it", async () => {
  const rows = [row("trade_buy", "100", "100", { timestamp_ms: String(NOW - 2) }), row("pnl_transfer_in", "50", null, { timestamp_ms: String(NOW - 1) })];
  const result = await periodResult(historical(), { rows, truncated: false }, wallet("150", "1"), metadata, NOW, "1w");
  assert.deepEqual([result.total_usd, result.unrealized_change_usd, result.estimate?.total_usd], ["0.00", "0.00", "0.00"]);
});

test("the final period mark rounds both gain components together", async () => {
  const rows = [row("trade_buy", "2", "2", { timestamp_ms: String(NOW - week + 1) }),
    row("trade_sell", "1", "1.004", { timestamp_ms: String(NOW - week + 2) })];
  const result = await periodResult(historical(), { rows, truncated: false }, wallet("1", "1.004"), metadata, NOW, "1w");
  assert.equal(result.total_usd, "0.01");
  assert.equal(result.daily_usd.at(-1), "0.01");
});

test("a period with one unpriced coin still estimates the total of the coins Blast can value", async () => {
  const BEE = `${OTHER}::bee::BEE`;
  const assets = [...metadata, { presale_id: OTHER, coin_type: BEE, symbol: "BEE", icon_url: null, decimals: 0 }];
  const rows = [openingBuy("100"), row("trade_buy", "1", "10", { asset_id: OTHER, presale_id: OTHER, timestamp_ms: String(NOW - week - 1) })];
  const held: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW }, holdings: [
    { ...wallet("1", "200").holdings[0]! },
    { coin_type: BEE, symbol: "BEE", name: null, icon_url: null, decimals: 0, presale_id: OTHER, balance: "1", price: { usd_price: "5", as_of_ms: NOW }, priceUnavailable: false },
  ] };
  // BEE has no price at the week's start; COIN went from 150 to 200.
  const result = await periodResult(historical("150"), { rows, truncated: false }, held, assets, NOW, "1w");
  assert.equal(result.total_usd, null);
  assert.deepEqual(result.estimate, { total_usd: "50.00", realized_usd: "0.00", unrealized_change_usd: "50.00", excluded: ["BEE"] });
  // A transfer leaves its coin out too; with every coin known the estimate is the exact total.
  const solo = await periodResult(historical("150"), { rows: [openingBuy("100")], truncated: false }, wallet("1", "200"), metadata, NOW, "1w");
  assert.deepEqual(solo.estimate, { total_usd: "50.00", realized_usd: "0.00", unrealized_change_usd: "50.00", excluded: [] });
  assert.equal(solo.total_usd, "50.00");
  const moved = [openingBuy("100"), row("pnl_transfer_out", "1", null, { timestamp_ms: String(NOW - 1) })];
  const gone = await periodResult(historical("150"), { rows: moved, truncated: false }, wallet("0"), metadata, NOW, "1w");
  assert.equal(gone.total_usd, null);
  assert.equal(gone.estimate, null);
});

test("the estimate's closing marks are not starved by unknown days", async () => {
  const many = Array.from({ length: 40 }, (_, i) => `0x${(i + 16).toString(16).padStart(64, "0")}`);
  const assets = many.map((id, i) => ({ presale_id: id, coin_type: `${id}::c::C${i}`, symbol: `C${i}`, icon_url: null, decimals: 0 }));
  // Each coin bought before the month; one unordered movement mid-month makes every later day unknown.
  const rows = many.map(id => row("trade_buy", "1", "1", { asset_id: id, presale_id: id, timestamp_ms: String(NOW - 31 * 86_400_000) }));
  rows.push(row("pnl_unordered_balance", "2", null, { asset_id: many[0]!, presale_id: many[0]!, timestamp_ms: String(NOW - 20 * 86_400_000) }));
  const held: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW }, holdings: assets.map((a, i) => ({
    coin_type: a.coin_type, symbol: a.symbol, name: null, icon_url: null, decimals: 0, presale_id: a.presale_id,
    balance: i === 0 ? "2" : "1", price: { usd_price: "3", as_of_ms: NOW }, priceUnavailable: false })) };
  const start = String(NOW - 30 * 86_400_000);
  const marks = { read: async () => ({ rows: assets.flatMap(a => [{ coin: a.coin_type, cut: start, price: "2" }, { coin: a.coin_type, cut: String(NOW), price: "3" }]) }) } as unknown as ReadableDatabase;
  // With an observation the closing mark is the last sample, read after every day's.
  const observation = { checkpoint: "9", as_of_ms: NOW };
  const month = await periodResult(marks, { rows, truncated: false, observation }, held, assets, NOW, "1m");
  assert.equal(month.total_usd, null);
  // 39 coins went from 2 to 3; C0 moved without an order and is named.
  assert.deepEqual(month.estimate, { total_usd: "39.00", realized_usd: "0.00", unrealized_change_usd: "39.00", excluded: ["C0"] });
});
