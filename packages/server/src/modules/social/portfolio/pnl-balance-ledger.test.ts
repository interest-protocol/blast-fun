import assert from "node:assert/strict";
import test from "node:test";

import { costBasisBook } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { mergePnlBalances, type PnlActivity, type PnlBalanceChange } from "@blast/server/modules/social/portfolio/pnl-balance-ledger.ts";

const COIN = `0x${"c".repeat(64)}`;
const OTHER = `0x${"2".repeat(64)}`;
const ME = `0x${"1".repeat(64)}`;

function row(kind: PnlActivity["kind"], checkpoint: string, coin: bigint, extra: Partial<PnlActivity> = {}): PnlActivity {
  return {
    kind, asset_id: COIN, presale_id: kind === "presale_claim" ? COIN : null, actor: ME, quote_amount: "100",
    quote_refund: null, coin_amount: coin.toString(), usd_value: "1.00", checkpoint, timestamp_ms: checkpoint, tx_slot: "0", ...extra,
  };
}

function change(checkpoint: string, received: bigint, sent: bigint, ambiguous = true): PnlBalanceChange {
  return { asset_id: COIN, checkpoint, timestamp_ms: checkpoint, tx_slot: "0", received: received.toString(), sent: sent.toString(), counterparty: null, custody_ambiguous: ambiguous };
}

const claim = row("presale_claim", "10", 1_000n);
const claimed = change("10", 1_000n, 0n, false);
const kinds = (rows: readonly { kind: string }[]) => rows.map((entry) => entry.kind);

test("an ambiguous routed buy that moved exactly its own rows keeps the cost of what was held before it", () => {
  const buy = row("trade_buy", "20", 500n, { usd_value: null });
  assert.deepEqual(kinds(mergePnlBalances([claim, buy], [claimed, change("20", 500n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy"]);
});

test("an exact ambiguous sell keeps the basis and leaves its own realised cost unknown", () => {
  const sell = row("trade_sell", "20", 400n);
  const rows = mergePnlBalances([claim, sell], [claimed, change("20", 0n, 400n)], new Set(), new Set([ME]));
  assert.deepEqual(kinds(rows), ["presale_claim", "trade_sell"]);
  assert.equal(rows[1]?.pnl_cost_unknown, true);
});

test("several rows in one ambiguous transaction that add up exactly keep the basis", () => {
  const buy = row("trade_buy", "20", 300n), sell = row("trade_sell", "20", 100n);
  assert.deepEqual(kinds(mergePnlBalances([claim, buy, sell], [claimed, change("20", 300n, 100n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "trade_sell"]);
});

test("an ambiguous move still resets when a row is incomplete or the rows do not account for it", () => {
  const incomplete = row("trade_buy", "20", 500n, { accounting_complete: false });
  assert.deepEqual(kinds(mergePnlBalances([claim, incomplete], [claimed, change("20", 500n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "pnl_unordered_balance"]);
  const short = row("trade_buy", "20", 500n);
  assert.deepEqual(kinds(mergePnlBalances([claim, short], [claimed, change("20", 900n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "pnl_unordered_balance"]);
  assert.deepEqual(kinds(mergePnlBalances([claim], [claimed, change("20", 900n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "pnl_unordered_balance"]);
});

test("without a trade, coins that leave and come back in one transaction are the same coins", () => {
  const moved = (received: bigint, sent: bigint, ambiguous: boolean) =>
    mergePnlBalances([claim], [claimed, change("20", received, sent, ambiguous)], new Set(), new Set([ME])).slice(1).map((entry) => [entry.kind, entry.coin_amount]);
  for (const ambiguous of [false, true]) {
    assert.deepEqual(moved(1_000n, 1_000n, ambiguous), [], "all of them");
    assert.deepEqual(moved(300n, 300n, ambiguous), [], "some of them");
    assert.deepEqual(moved(0n, 0n, ambiguous), [], "none moved");
  }
  assert.deepEqual(moved(1_000n, 700n, false), [["pnl_transfer_in", "300"]], "the rest is a gift");
  assert.deepEqual(moved(700n, 1_000n, false), [["pnl_transfer_out", "300"]], "the rest left");
  assert.deepEqual(moved(1_000n, 700n, true), [["pnl_unordered_balance", "1300"]], "a difference nobody can read stays unknown");
  const own = [change("20", 0n, 400n), change("20", 400n, 0n)];
  assert.deepEqual(mergePnlBalances([claim], [claimed, ...own], new Set(), new Set([ME, OTHER])).slice(1), [], "from one own wallet to another");
});

const signed = { signed_trade: true, from_balances: false };
const net = { signed_trade: true, from_balances: true };
const mark = (values: Partial<PnlActivity> = {}) =>
  row("trade_unresolved", "20", 0n, { coin_amount: null, usd_value: null, accounting_complete: false, ...values });
const added = (rows: readonly PnlActivity[], received: bigint, sent: bigint) =>
  mergePnlBalances([claim, ...rows], [claimed, change("20", received, sent)], new Set(), new Set([ME])).slice(1)
    .map((entry) => [entry.kind, entry.coin_amount]);
const unordered = (after: string) => ["pnl_unordered_balance", after];

test("a swap the wallet signed counts at its own price whatever route it took", () => {
  const buy = row("trade_buy", "20", 500n, net);
  const sell = mergePnlBalances([claim, row("trade_sell", "20", 400n, net)], [claimed, change("20", 0n, 400n)], new Set(), new Set([ME]))[1];
  assert.deepEqual([sell?.kind, sell?.usd_value, sell?.pnl_cost_unknown, sell?.accounting_complete], ["trade_sell", "1.00", undefined, true]);
  assert.deepEqual(added([buy], 700n, 200n), [["trade_buy", "500"]], "coins that came and went inside the transaction are not a transfer");
  assert.deepEqual(added([buy, mark({ added_up: true })], 500n, 0n), [["trade_buy", "500"]], "a route over two pools");
  assert.deepEqual(added([buy, mark()], 500n, 0n), [["trade_buy", "500"], ["trade_unresolved", null], unordered("1500")], "a buy and a smaller sell");
});

test("a route through a coin the wallet holds none of is no trade of it; any other round trip stays unknown", () => {
  const through = mark({ passed_through: true });
  const none = (rows: readonly PnlActivity[]) => mergePnlBalances(rows, [change("20", 0n, 0n)], new Set(), new Set([ME])).map((entry) => entry.kind);
  assert.deepEqual(none([through]), []);
  assert.deepEqual(none([mark()]), ["trade_unresolved", "pnl_unordered_balance"]);
  assert.deepEqual(added([through], 0n, 0n), [["trade_unresolved", null], unordered("1000")], "it may have sold and rebought its own");
  assert.deepEqual(added([through], 500n, 0n), [["trade_unresolved", null], unordered("1500")]);
});

test("what a signed swap leaves unexplained is the route's fee or a transfer", () => {
  const buy = row("trade_buy", "20", 1_000n, signed);
  assert.deepEqual(added([buy], 997n, 0n), [["trade_buy", "997"]], "the fee is part of the price");
  assert.deepEqual(added([row("trade_sell", "20", 800n, signed)], 0n, 804n), [["trade_sell", "804"]]);
  assert.deepEqual(added([buy], 250n, 0n), [["trade_buy", "1000"], ["pnl_transfer_out", "750"]]);
  assert.deepEqual(added([buy], 1_500n, 0n), [["trade_buy", "1000"], ["pnl_transfer_in", "500"]], "coins the swap did not pay for still have no cost");
});

test("a route's leftover beside the swap is its fee, never a sale", () => {
  const buy = row("trade_buy", "20", 1_000n, signed);
  const leftover = (atoms: bigint) => row("trade_sell", "20", atoms, { ...net, usd_value: null, route_leftover: true, accounting_complete: false });
  assert.deepEqual(added([buy, leftover(3n)], 997n, 0n), [["trade_buy", "997"]]);
  assert.deepEqual(added([buy, leftover(300n)], 700n, 0n), [["trade_buy", "1000"], ["trade_sell", "300"], unordered("1700")]);
});

test("a buy and a sell in one transaction count only when their order is certain", () => {
  const sell = (atoms: bigint) => row("trade_sell", "20", atoms, signed);
  const buyBack = (atoms: bigint) => row("trade_buy", "20", atoms, { ...net, accounting_complete: false });
  assert.deepEqual(added([sell(1_200n), buyBack(300n)], 300n, 1_200n), [["trade_buy", "300"], ["trade_sell", "1200"]], "it held 1,000, so it bought first");
  assert.deepEqual(added([sell(1_000n), buyBack(1_000n)], 1_000n, 1_000n), [["trade_sell", "1000"], ["trade_buy", "1000"], unordered("1000")]);
  assert.deepEqual(added([sell(400n), row("trade_buy", "20", 300n, signed)], 300n, 400n), [["trade_sell", "400"], ["trade_buy", "300"]], "two swap events keep their order");
});

test("a swap someone else signed, or one that moved none of the wallet's coins, keeps the evidence-only rule", () => {
  const delivery = row("trade_buy", "20", 500n);
  assert.deepEqual(added([delivery, row("trade_buy", "20", 100n, signed)], 500n, 0n), [["trade_buy", "500"], ["trade_buy", "100"], unordered("1500")]);
  assert.deepEqual(added([row("trade_buy", "20", 500n, signed)], 0n, 0n), [["trade_buy", "500"], unordered("1000")]);
});

test("a holder reward in a swap's own transaction is no part of the swap", () => {
  const reward = (extra: Partial<PnlActivity> = {}) => row("reward_paid", "20", 10n, { usd_value: "0", ...extra });
  const sell = (atoms: bigint, extra = signed) => row("trade_sell", "20", atoms, extra);
  assert.deepEqual(added([reward(), sell(20n)], 0n, 10n), [["reward_paid", "10"], ["trade_sell", "20"]]);
  assert.deepEqual(added([sell(20n), reward()], 10n, 20n), [["trade_sell", "20"], ["reward_paid", "10"]], "events keep their order");
  assert.deepEqual(added([reward(), sell(10n, net)], 0n, 0n), [["reward_paid", "10"], ["trade_sell", "10"]], "paid and sold at once");
  assert.deepEqual(added([reward(), sell(800n)], 0n, 794n), [["reward_paid", "10"], ["trade_sell", "804"]], "the route's fee is the swap's");
  assert.deepEqual(added([reward()], 10n, 0n), [["reward_paid", "10"]]);
});

test("a reward of a coin whose receipts are not covered is no holding at a known cost", () => {
  const reward = row("reward_paid", "20", 10n);
  assert.deepEqual(kinds(mergePnlBalances([claim, reward], [], new Set([COIN]), new Set([ME]))), ["presale_claim"]);
  // Coverage that turns out not to add up counts for none.
  assert.deepEqual(kinds(mergePnlBalances([reward], [change("20", 10n, 0n), change("30", 0n, 20n)], new Set(), new Set([ME]))), []);
});

test("a vested claim's coins are acquired at its price as they unlock, and nothing else touches what is still locked", () => {
  const usd = (cents: bigint) => cents * 10n ** 16n;
  const commit = row("presale_commit", "5", 0n, { presale_id: COIN, coin_amount: null, usd_value: "10.00" });
  const vested = row("presale_claim", "10", 1_000n, { vested: true });
  const buy = row("trade_buy", "7", 100n, { usd_value: "2.00" });
  const state = (activity: readonly PnlActivity[], changes: readonly PnlBalanceChange[]) => {
    const seen: string[] = [];
    const rows = mergePnlBalances([commit, buy, ...activity], [change("7", 100n, 0n, false), ...changes], new Set(), new Set([ME]));
    const { tracked, basis, purchased, received, locked, realised, unknown } = costBasisBook({ rows, truncated: false },
      { onBuy: () => seen.push("buy"), onSale: () => seen.push("sale"), onTransfer: () => seen.push("transfer") }).coins.get(COIN)!;
    return { tracked, basis, purchased, received, locked: locked.atoms, realised, unknown, seen: seen.join() };
  };
  const held = { tracked: 100n, basis: usd(200n), purchased: usd(200n), received: 0n, locked: 1_000n, realised: 0n, unknown: false, seen: "buy" };
  assert.deepEqual(state([vested], []), held);
  // Coins without a schedule's own event are no unlock: a wallet sent them, or another contract paid them out.
  const gift = { ...change("15", 1_000n, 0n, false), counterparty: OTHER };
  assert.deepEqual(state([vested], [gift]), { ...held, received: 1_000n });
  assert.deepEqual(state([vested], [change("15", 1_000n, 0n, false)]), { ...held, received: 1_000n });
  const paid = { ...change("20", 0n, 0n, false), unlocked: "400" };
  const unlock = [change("20", 400n, 0n, false), paid];
  const unlocked = { ...held, tracked: 500n, basis: usd(600n), purchased: usd(600n), locked: 600n, seen: "buy,buy" };
  assert.deepEqual(state([vested], unlock), unlocked);
  assert.deepEqual(state([vested], [gift, ...unlock]), { ...unlocked, received: 1_000n });
  assert.deepEqual(state([vested], [change("20", 450n, 0n, false), paid]), { ...unlocked, received: 50n });
  const sell = row("trade_sell", "30", 500n, { usd_value: "9.00", signed_trade: true });
  const allSold = { ...unlocked, tracked: 0n, basis: 0n, realised: usd(300n), seen: "buy,buy,sale" };
  assert.deepEqual(state([vested, sell], [...unlock, change("30", 0n, 500n)]), allSold);
  // Unlocked and sold in one transaction: the balance change is the difference.
  assert.deepEqual(state([vested, { ...sell, checkpoint: "20" }], [change("20", 0n, 100n), paid]), allSold);
  // A movement nobody can read makes what the wallet holds unknown, not what it has locked.
  const sold = state([vested], [change("12", 0n, 100n), ...unlock]);
  assert.deepEqual([sold.tracked, sold.basis, sold.locked, sold.unknown], [400n, usd(400n), 600n, false]);
  // Without the schedule nothing says where the claimed coins went.
  assert.equal(state([{ ...vested, vested: false }], unlock).unknown, true);
});
