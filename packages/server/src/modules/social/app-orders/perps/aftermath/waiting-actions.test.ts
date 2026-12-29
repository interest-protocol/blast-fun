import assert from "node:assert/strict";
import { test } from "node:test";

import { appPerpShownSchema, type AppPerpAction, type AppPerpShown } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { PerpPriced } from "../actions.ts";
import { WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import type { Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { clientNumber, limitOpenTransaction, removeOrdersTransaction } from "./waiting-orders.ts";
import { createWaitingActions, type WaitingState } from "./waiting-actions.ts";
import type { PlanHolding, PlanOrder } from "./waiting-plans.ts";

const G = 10n ** 9n;
const NOW = 1_798_412_400_000;
const WEEK = 604_800;
const id = (byte: string) => `0x${byte.repeat(32)}`;
const ref = (byte: string) => ({ objectId: id(byte), initialSharedVersion: "7" });
const SENDER = id("5a");
const ORDER_ID = "0191f3a4-5b6c-7d8e-9f00-112233445566";
const usd = (dollars: number) => BigInt(dollars) * 1_000_000n;
const feed = (price: bigint) => ({ price, average: price, atMs: NOW - 1_000, goodForMs: 15_000 });
const marketOf = (byte: string): MarketOnChain => ({
  marketId: id(byte), symbol: "SUI", name: "Sui", refs: { clearingHouse: ref(byte), price: ref("b0") }, paused: 0, lot: G / 100_000n, tick: 10_000n, bestBid: 1_999_000_000n, bestAsk: 2_001_000_000n,
  initialRatio: WAD / 15n + 1n, maintenanceRatio: WAD / 20n, takerFee: 450_000_000_000_000n, makerFee: -50_000_000_000_000n, leastOrderUsd: WAD,
  openInterest: 0n, mostOpenInterest: 2_000n * WAD, openInterestThreshold: 1_500n * WAD, mostShareOfOpenInterest: WAD / 2n,
  funding: { long: 0n, short: 0n, updatedAtMs: NOW, premium: 0n, everyMs: 3_600_000, periodMs: 28_800_000 }, spread: 0n, index: feed(2n * WAD), money: feed(WAD),
});
const book = { bids: [{ price: 1_999_000_000n, size: 60n * G }], asks: [{ price: 2_001_000_000n, size: 60n * G }] };
const account = { account: ref("ac"), cap: ref("ca") };
const order = (more: Partial<PlanOrder> = {}): PlanOrder => ({ number: 7n, side: "buy", reduceOnly: false, left: 40n * G, full: 40n * G, margin: usd(16), ...more });

type World = Partial<{ base: bigint; margin: bigint; orders: PlanOrder[]; tickets: string[]; account: null; lateMs: number; approved: boolean; limit: boolean; accountOf: (marketId: string) => typeof account; mostOpenInterest: bigint }>;
/** A long bought at $2 at 5x, unless something else is asked. */
function actions(world: World = {}) {
  const { base = 50n * G, margin = usd(40), orders = [], tickets = [], lateMs = 0 } = world;
  const fresh = world.account === null;
  const held: PlanHolding | null = fresh ? null : { base, margin, profit: 0n, leverage: 5, orders, tickets };
  const waiting = (side: "buy" | "sell") => orders.reduce((sum, { side: of, left }) => (of === side ? sum + left * G : sum), 0n);
  const holding: Holding | null = fresh ? null : { margin: margin * 10n ** 12n, base: base * G, quote: base * 2n * G, ratio: WAD / 5n, bids: waiting("buy"), asks: waiting("sell") };
  const all = createWaitingActions({
    read: async (_caller, marketId): Promise<WaitingState> => ({
      now: { market: { ...marketOf(marketId.slice(2, 4)), ...(world.mostOpenInterest !== undefined && { mostOpenInterest: world.mostOpenInterest }) }, book, holding, blastFee: world.approved === undefined ? 0n : WAD / 2_000n, nowMs: NOW + lateMs }, held, account: fresh ? null : world.accountOf?.(marketId) ?? account,
      fee: world.approved === undefined ? null : { partner: { integratorId: 9, fee: 500_000 }, approved: world.approved },
    }),
    settings: () => ({ limit: world.limit ?? true, cancelAllMarkets: 10 }),
  });
  const price = (action: AppPerpAction, request: object) => all[action]!.price({ accountId: "a", wallet: { chain: "sui", walletId: "w", address: SENDER }, listedFee: { partner: 9, most: 500_000, per: 1_000_000_000, of: "size" }, signal: AbortSignal.timeout(1_000) }, { action, ...request });
  // As the plan comes back from the database.
  const build = async (action: AppPerpAction, priced: PerpPriced<Record<string, unknown>>) => {
    const built = await all[action]!.build({ sender: SENDER, orderId: ORDER_ID, signal: AbortSignal.timeout(1_000) }, JSON.parse(JSON.stringify(priced.plan)));
    assert.ok(!("refused" in built));
    return { commands: built.transaction.getData().commands, inputs: built.transaction.getData().inputs, exact: built.toApprove!.exact as Record<string, unknown> };
  };
  return { price, build };
}
const NOTHING = {
  action: "", position_id: null, direction: null, leverage: null, spend_usd: "0.00", margin_usd: null, max_size_usd: null, size_usd: null, size: null, price_usd: null, worst_price_usd: null, price_limit: null, fees: null, liquidation: null,
  most_you_can_lose_usd: null, max_payout_usd: null, before: null, after: null, closing: null, opening: null, removes: null, stop_loss_usd: null, take_profit_usd: null, stop_expires_at_ms: null, waiting: null,
  returns_usd: null, least_returns_usd: null, max_take_out_usd: null, exact: null, setup_needed: false, allows_fee_bps: null,
};
/** The answer has to fit the locked shape once the shared part has filled the rest. */
const shownOf = ({ shown, refusal }: PerpPriced<Record<string, unknown>>): AppPerpShown => {
  assert.equal(refusal, null);
  return appPerpShownSchema.parse({ ...NOTHING, ...shown });
};
const MARKET = `aftermath:${id("a9")}`;
const POSITION = `aftermath:812:${id("a9")}`;
const terms = { limit_price_usd: "1.80", mode: "standard", expires_in_s: WEEK };
const open = { market_id: MARKET, direction: "long", spend_usd: "20.00", leverage: 5, ...terms };

test("a first limit order shows its margin and builds exactly the numbers it showed", async () => {
  const { price, build } = actions({ account: null, approved: false });
  const priced = await price("limit_open", open);
  const shown = shownOf(priced);
  assert.equal(shown.exact?.side, false);
  assert.deepEqual([shown.allows_fee_bps, shown.exact?.fee], [5, { partner: 9, billionths: 500_000, allows: 500_000 }]);
  assert.deepEqual([shown.setup_needed, shown.margin_usd, shown.most_you_can_lose_usd, shown.worst_price_usd, shown.before, shown.waiting?.held_usd, shown.waiting?.expires_at_ms], [true, "20.00", "20.00", "1.8", null, "20.00", NOW + WEEK * 1_000]);
  assert.equal(shown.after?.entry_price_usd, "1.8");
  assert.equal(priced.spend, usd(20));

  const { commands, inputs, exact } = await build("limit_open", priced);
  const partner = { integratorId: 9, fee: 500_000 };
  const direct = limitOpenTransaction({
    sender: SENDER, market: marketOf("a9").refs, account: null, direction: "long", size: BigInt(exact.size as string), worstPrice: 1_800_000_000n, mode: "standard", orderId: ORDER_ID, expiresAtMs: NOW + WEEK * 1_000,
    fee: partner, approveFee: partner, spend: usd(20), leverage: 5, holds: null, cancelTickets: [], cancelOrders: [],
  }).getData();
  assert.deepEqual([commands, inputs], [direct.commands, direct.inputs]);
  assert.deepEqual(exact, { ...shown.exact, client_number: String(clientNumber(ORDER_ID)) });
});

test("a limit order beside a position keeps its leverage and counts all its margin as at risk", async () => {
  const { price } = actions({ margin: usd(30) });
  const shown = shownOf(await price("limit_open", { ...open, leverage: undefined, spend_usd: "20" }));
  assert.deepEqual([shown.leverage, shown.spend_usd, shown.most_you_can_lose_usd, shown.before?.size, shown.setup_needed], [5, "20.00", "50.00", "50", false]);
  assert.ok(Number(shown.after!.size) > 90 && Number(shown.after!.entry_price_usd) < 2);
  assert.equal((await price("limit_open", { ...open, direction: "short", limit_price_usd: "2.2" })).refusal?.code, "other_direction_open");
});

test("what an earlier position left is cancelled in the same signature", async () => {
  const { price, build } = actions({ base: 0n, margin: 0n, tickets: [id("71")], orders: [order({ side: "sell", reduceOnly: true, margin: null })] });
  const priced = await price("limit_open", open);
  assert.deepEqual(shownOf(priced).removes, { stop: true, waiting_orders: 1 });
  const { commands, exact } = await build("limit_open", priced);
  assert.ok(commands.some((command) => command.MoveCall?.function === "cancel_orders"));
  assert.deepEqual(exact.order_numbers, ["7"]);
});

test("a limit that closes moves no money, sells a long, and pays no fee that the account doesn't allow", async () => {
  for (const [approved, bps] of [[true, 5], [false, 0]] as const) {
    const { price, build } = actions({ approved });
    const priced = await price("limit_close", { position_id: POSITION, share_bps: 5_000, limit_price_usd: "2.10", mode: "post_only", expires_in_s: WEEK });
    const shown = shownOf(priced);
    assert.deepEqual([priced.spend, priced.least, shown.size, shown.after?.size, shown.fees?.blast.bps], [0n, 0n, "25", "25", bps]);
    assert.ok(Number(shown.closing?.profit_usd) === 2.5, String(shown.closing?.profit_usd));
    const { exact } = await build("limit_close", priced);
    assert.deepEqual([exact.fee, shown.allows_fee_bps], [approved ? { partner: 9, billionths: 500_000, allows: null } : null, null]);
    assert.deepEqual([exact.order_type, exact.side, exact.price, exact.margin], [2, true, "2100000000", "0"]);
  }
});

test("a switch that is off stops new orders, and never a cancel or money back", async () => {
  const { price } = actions({ base: 0n, orders: [order()], limit: false });
  assert.equal((await price("limit_open", open)).refusal?.code, "limit_off");
  assert.equal((await price("cancel_waiting", { waiting_order_ids: [`${MARKET}:7`] })).refusal, null);
  assert.equal((await price("take_back", { market_ids: [MARKET] })).refusal, null);
});

test("orders of several markets go in one signature, with all their money", async () => {
  const { price, build } = actions({ base: 0n, orders: [order(), order({ number: 8n })] });
  const other = `aftermath:${id("e7")}`;
  const priced = await price("cancel_waiting", { waiting_order_ids: [`${MARKET}:7`, `${other}:8`, `${MARKET}:8`, `${other}:7`] });
  const shown = shownOf(priced);
  assert.deepEqual([shown.market_id, shown.returns_usd, shown.removes, priced.least], [null, "80.00", { stop: false, waiting_orders: 4 }, usd(80)]);
  const { commands, inputs } = await build("cancel_waiting", priced);
  const direct = removeOrdersTransaction({
    sender: SENDER, account, markets: [{ market: marketOf("a9").refs, orders: [7n, 8n], returns: usd(40) }, { market: marketOf("e7").refs, orders: [8n, 7n], returns: usd(40) }],
  }).getData();
  assert.deepEqual([commands, inputs], [direct.commands, direct.inputs]);
  const many = Array.from({ length: 11 }, (_, index) => `aftermath:${id(String(index + 10))}:7`);
  assert.deepEqual((await price("cancel_waiting", { waiting_order_ids: many })).refusal, { code: "too_large", most: 10 });
});

test("one order that is gone stops the whole cancel before it is built", async () => {
  const { price } = actions({ orders: [order()] });
  const priced = await price("cancel_waiting", { waiting_order_ids: [`${MARKET}:7`, `${MARKET}:9`] });
  assert.deepEqual([priced.refusal?.code, priced.plan], ["already_gone", null]);
});

test("a cancel waits for a late price, but goes without the money when no price comes", async () => {
  const request = { waiting_order_ids: [`${MARKET}:7`] };
  assert.equal((await actions({ orders: [order()], lateMs: 30_000 }).price("cancel_waiting", request)).refusal?.code, "price_stale");
  const { price, build } = actions({ orders: [order()], lateMs: 90_000 });
  const priced = await price("cancel_waiting", request);
  assert.equal(shownOf(priced).returns_usd, "0.00");
  const { commands } = await build("cancel_waiting", priced);
  assert.deepEqual(commands.map((command) => command.MoveCall?.function), ["cancel_orders"]);
});

test("money is taken back from a market without a position only", async () => {
  const { price } = actions({ base: 0n, margin: 19_999_999n });
  assert.deepEqual([(await price("take_back", { market_ids: [MARKET, MARKET] })).least, (await actions().price("take_back", { market_ids: [MARKET] })).refusal?.code], [19_999_999n, "position_open"]);
});

test("a new leverage shows what it needs or frees, and names the position that it is for", async () => {
  const { price, build } = actions({ margin: usd(30) });
  const lower = await price("set_leverage", { position_id: POSITION, leverage: 2, take_out_usd: "0.00" });
  assert.deepEqual([shownOf(lower).spend_usd, lower.spend], ["20.50", 20_500_000n]);
  const higher = await price("set_leverage", { position_id: POSITION, leverage: 10, take_out_usd: "19.90" });
  assert.deepEqual([shownOf(higher).max_take_out_usd, shownOf(higher).after?.margin_usd, higher.least], ["19.90", "10.10", 19_900_000n]);
  assert.deepEqual((await build("set_leverage", higher)).exact, { leverage_ratio: String(WAD / 10n), holds: String(50n * G), margin: "0", returns: "19900000" });
  const over = await price("set_leverage", { position_id: POSITION, leverage: 10, take_out_usd: "19.91" });
  assert.deepEqual([over.refusal?.code, over.shown.max_take_out_usd], ["margin_too_low", "19.90"]);
});

test("an account that changes between two markets, and a market that is full, stop before anything is built", async () => {
  const other = { account: ref("bb"), cap: ref("cb") };
  const { price } = actions({ base: 0n, orders: [order()], accountOf: (marketId) => (marketId === id("e7") ? other : account) });
  assert.equal((await price("cancel_waiting", { waiting_order_ids: [`${MARKET}:7`, `aftermath:${id("e7")}:7`] })).refusal?.code, "account_changing");
  assert.equal((await actions({ account: null, mostOpenInterest: 40n * WAD }).price("limit_open", open)).refusal?.code, "market_full");
});

test("a close shows a small loss as a loss, and what the venue pays for waiting as money back", async () => {
  const { price } = actions();
  const close = { position_id: POSITION, share_bps: 5_000, expires_in_s: WEEK };
  const loss = shownOf(await price("limit_close", { ...close, limit_price_usd: "1.9999", mode: "standard" }));
  assert.deepEqual([loss.closing?.profit_usd, loss.fees?.venue.usd], ["-0.01", "0.03"]);
  const waits = shownOf(await price("limit_close", { ...close, limit_price_usd: "19", mode: "post_only" }));
  assert.deepEqual([waits.fees?.venue.usd, waits.closing?.fees_usd], ["-0.02", "0.00"]);
});
