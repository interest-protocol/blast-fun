import assert from "node:assert/strict";
import { test } from "node:test";

import type { PerpCaller, PerpPriced, PerpPlan } from "../actions.ts";
import type { Book } from "./api.ts";
import { WAD, type AccountOnChain, type AftermathChain, type MarketOnChain, type PositionOnChain, type TicketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { waitingOrderId } from "./lists.ts";
import { createAftermathState } from "./state.ts";
import { newStopOf } from "./trade-actions.ts";
import { stopHash, storedStop, WHOLE_POSITION, type StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";
import { createAftermathVenue } from "./venue.ts";
import { clientNumber } from "./waiting-orders.ts";

const G = 10n ** 9n;
const NOW = 1_798_420_000_000;
const id = (byte: string) => `0x${byte.repeat(32)}`;
const OWNER = id("a7");
const MARKET = id("a9");
const EXECUTOR = id("e7");
const SALT = new Uint8Array(16).fill(5);
const ref = (byte: string) => ({ objectId: id(byte), initialSharedVersion: "7" });
const feed = (price: bigint, goodForMs: number) => ({ price, average: price, atMs: NOW - 1_000, goodForMs });
const market: MarketOnChain = {
  marketId: MARKET, symbol: "SUI", name: "Sui", refs: { clearingHouse: { objectId: MARKET, initialSharedVersion: "7" }, price: ref("b1") }, paused: 0, lot: 10_000_000n, tick: 10_000n,
  bestBid: 1_999_000_000n, bestAsk: 2_001_000_000n, initialRatio: WAD / 15n + 1n, maintenanceRatio: WAD / 20n, takerFee: 450_000_000_000_000n, makerFee: 0n, leastOrderUsd: WAD,
  openInterest: 0n, mostOpenInterest: 9_000n * WAD, openInterestThreshold: 9_000n * WAD, mostShareOfOpenInterest: WAD,
  funding: { long: 0n, short: 0n, updatedAtMs: NOW, premium: 0n, everyMs: 3_600_000, periodMs: 28_800_000 }, spread: 0n, index: feed(2n * WAD, 15_000), money: feed(WAD, 30_000),
};
const account: AccountOnChain = { number: 812n, accountId: id("ac"), capId: id("ca"), free: 1_500_000n, assisted: false, refs: { account: ref("ac"), cap: ref("ca") } };
/** Long 50 from $2 with $20. */
const long: PositionOnChain = { margin: 20n * WAD, base: 50n * WAD, quote: 100n * WAD, fundingLong: 0n, fundingShort: 0n, asks: 0n, bids: 0n, orders: 0, initialRatio: WAD / 5n };
const BUY = (((1n << 64n) - 1n - 1_800_000_000n) << 64n) + 7n;
const waitingBuy = { ...long, bids: 10n * WAD, orders: 1 };
const pending = [{ orderId: BUY, currentSize: 10n * G, initialSize: 10n * G }];
const ownStop: StopTicket = { executor: EXECUTOR, market: MARKET, direction: "long", stopLoss: (18n * WAD) / 10n, takeProfit: null, expiresAtMs: BigInt(NOW + 9), salt: SALT };
const hashOf = (stop: StopTicket) => Buffer.from(stopHash(stop)).toString("hex");
const ticket = (stop: StopTicket): TicketOnChain => ({ id: id("71"), executors: [stop.executor], hash: hashOf(stop) });
const ID = `aftermath:812:${MARKET}`;

type World = Readonly<{
  market?: MarketOnChain; accounts?: readonly AccountOnChain[]; position?: PositionOnChain | null; /** Null when Aftermath's service doesn't answer. */ pending?: typeof pending | null; tickets?: readonly TicketOnChain[]; book?: Book | null; executor?: string | null;
  settlement?: Readonly<{ price: bigint; money: bigint }>;
}>;
function actions(world: World = {}) {
  const { position = null } = world;
  const chain: Omit<AftermathChain, "standing" | "accountRefs"> = {
    markets: async () => [world.market ?? market], accounts: async () => world.accounts ?? [account], positions: async () => new Map(position ? [[MARKET, position]] : []),
    tickets: async () => world.tickets ?? [], settlement: async () => world.settlement ?? null,
  };
  const book = world.book === undefined ? { bids: [{ price: 1.999, size: 900 }], asks: [{ price: 2.001, size: 900 }] } : world.book;
  const state = createAftermathState({
    chain, now: () => NOW,
    api: {
      book: async () => { if (!book) throw new Error("Aftermath is away."); return book; },
      markets: async () => {
        if (world.pending === null) throw new Error("Aftermath is away.");
        return [{ marketId: MARKET, collateralUsd: 0, baseAssetAmount: 0, bidsQuantity: 0, asksQuantity: 0, leverage: 5, pendingOrders: world.pending ?? [] }];
      },
    },
    orderDetails: async () => new Map([[waitingOrderId(MARKET, BUY), { account: account.number, left: pending[0]!.currentSize, reduceOnly: false, expiresAtMs: null, clientId: String(clientNumber("mine")) }]]),
    stopsOf: async () => new Map([[hashOf(ownStop), ownStop]]),
  });
  return createAftermathVenue({
    state, executor: () => (world.executor === undefined ? EXECUTOR : world.executor), salt: () => SALT,
    settings: () => ({ limit: true, cancelAllMarkets: 5 }), limitOrdersOf: async () => [{ orderId: "mine", spend: 4_000_000n }],
  }).actions;
}
const caller: PerpCaller = { accountId: "person", wallet: { chain: "sui", walletId: "w", address: OWNER }, contractsVersion: 1, signal: new AbortController().signal };
type Name = keyof ReturnType<typeof actions>;
const price = (world: World, action: Name, ask: Record<string, unknown>) => actions(world)[action]!.price(caller, { action, ...ask });

const build = (action: Name, plan: PerpPlan | null, world: World) => actions(world)[action]!.build({ sender: OWNER, orderId: "o", signal: caller.signal }, JSON.parse(JSON.stringify(plan)));
/** The calls that the stored plan becomes, after a round through JSON as in the database. */
async function calls(action: Name, { plan }: PerpPriced<PerpPlan>, world: World = {}) {
  const built = await build(action, plan, world);
  assert.ok("transaction" in built);
  return { proof: built.toApprove?.proof, names: built.transaction.getData().commands.flatMap(({ MoveCall: call }) => (call ? [call.function] : [])) };
}
const OPEN = { market_id: `aftermath:${MARKET}`, direction: "long", spend_usd: "20", leverage: 5 };

test("a first trade says that it makes the account, and the stored plan makes it", async () => {
  const priced = await price({ accounts: [] }, "open", { ...OPEN, stop_loss_usd: "1.8" });
  assert.equal(priced.refusal, null);
  assert.deepEqual([priced.spend, priced.shown.setup_needed, priced.shown.most_you_can_lose_usd, priced.shown.stop_loss_usd, priced.shown.exact?.holds], [20_000_000n, true, "20.00", "1.8", null]);
  const { names, proof } = await calls("open", priced);
  assert.deepEqual([names[0], names.includes("create_stop_order_ticket"), names.at(-1)], ["create_account", true, "public_party_transfer"]);
  assert.equal((proof as { salt: string }).salt, "05".repeat(16));
  assert.equal(newStopOf(priced.plan!)?.perpsAccount, null, "nobody knows the account yet");
});

test("a stop is kept with its account, so that it can be found and run", async () => {
  const set = await price({ position: long }, "set_stop", { position_id: ID, stop_loss_usd: "1.9", take_profit_usd: null });
  const kept = newStopOf(JSON.parse(JSON.stringify(set.plan)))!;
  assert.deepEqual([kept.perpsAccount, storedStop(kept.ticket).stopLoss, kept.hash], [account.accountId, (19n * WAD) / 10n, hashOf(storedStop(kept.ticket))]);
  const removed = await price({ position: long, tickets: [ticket(ownStop)] }, "set_stop", { position_id: ID, stop_loss_usd: null, take_profit_usd: null });
  assert.equal(newStopOf(removed.plan!), null);
});

test("an open is refused where a position is, and an increase leaves the position's stop alone", async () => {
  const world = { position: long, tickets: [ticket(ownStop)] };
  assert.equal((await price(world, "open", OPEN)).refusal?.code, "position_open");
  const more = await price(world, "increase", { position_id: ID, spend_usd: "10" });
  assert.deepEqual([more.shown.direction, more.shown.leverage, more.shown.most_you_can_lose_usd, more.shown.exact?.holds, more.shown.removes], ["long", 5, "30.00", "50000000000", { stop: false, waiting_orders: 0 }]);
});

test("a full close takes the stop and every waiting order with it, and brings the free money too", async () => {
  const priced = await price({ position: waitingBuy, pending, tickets: [ticket(ownStop), { ...ticket(ownStop), id: id("72"), hash: "00" }] }, "close", { position_id: ID, share_bps: 10_000 });
  assert.deepEqual([priced.shown.exact?.size, priced.shown.exact?.cancel_tickets, priced.shown.exact?.cancel_orders, priced.shown.after], [String(WHOLE_POSITION), [id("71")], [String(BUY)], null]);
  // $20 of margin, $1.50 free, a cent a coin lost to the spread and the fee.
  assert.equal(priced.shown.closing?.returns_usd, "21.40");
  assert.ok(priced.least > 20_800_000n && priced.least < 21_400_000n);
  assert.deepEqual((await calls("close", priced, { position: waitingBuy })).names.filter((name) => /cancel|withdraw/.test(name)), ["cancel_orders", "cancel", "withdraw_collateral"]);
});

test("a full close and a flip are not built once another order waits, which would open the position again", async () => {
  for (const action of ["close", "flip"] as const) {
    const { plan } = await price({ position: long }, action, { position_id: ID, share_bps: 10_000 });
    assert.deepEqual(await build(action, plan, { position: waitingBuy }), { refused: "price_changed" }, action);
    assert.ok("transaction" in await build(action, plan, { position: long }), action);
  }
});

test("without Aftermath's service a position with waiting orders still closes, and says that they stay", async () => {
  const world = { position: waitingBuy, pending: null };
  const closed = await price(world, "close", { position_id: ID, share_bps: 10_000 });
  assert.deepEqual([closed.refusal, closed.shown.removes, closed.shown.exact?.cancel_orders], [null, { stop: false, waiting_orders: 0, waiting_orders_left: 1 }, []]);
  // Ten coins still wait at $2 and five times leverage, so $4 of margin stays with them.
  assert.deepEqual([closed.shown.closing?.returns_usd, closed.shown.closing?.stays_usd], ["17.40", "4.00"]);
  assert.ok(closed.least < 17_400_000n - 20_000n);
  assert.ok((await calls("close", closed, world)).names.includes("withdraw_collateral"));
  assert.equal((await price(world, "remove_margin", { position_id: ID, amount_usd: "0.01" })).refusal?.code, "margin_too_low", "it is answered");
  assert.equal((await price({ ...world, tickets: [ticket(ownStop)] }, "set_stop", { position_id: ID, stop_loss_usd: null, take_profit_usd: null })).refusal, null);
  await assert.rejects(price(world, "flip", { position_id: ID }));
  await assert.rejects(price(world, "set_stop", { position_id: ID, stop_loss_usd: "1.8", take_profit_usd: null }));
});

test("what a price said about a position counts only for that position", async () => {
  const asks: readonly (readonly [Name, Record<string, unknown>])[] = [
    ["flip", {}], ["close", { share_bps: 5_000 }], ["add_margin", { amount_usd: "5" }], ["remove_margin", { amount_usd: "5" }], ["set_stop", { stop_loss_usd: "1.8", take_profit_usd: null }],
  ];
  const world = { position: { ...long, margin: 30n * WAD } };
  for (const [action, ask] of asks) {
    const priced = await price(world, action, { position_id: ID, ...ask });
    assert.equal(priced.shown.exact?.holds, String(50n * G), action);
    const { names } = await calls(action, priced, world);
    assert.ok(names.indexOf("base_and_quote_amounts") >= 0 && names.indexOf("base_and_quote_amounts") < names.findIndex((name) => /place|allocate|deallocate|ticket$/.test(name)), action);
  }
  assert.equal((await price(world, "close", { position_id: ID, share_bps: 10_000 })).shown.exact?.holds, null, "all of it, however large");
});

test("nothing is priced while the lists and Sui disagree about waiting orders", async () => {
  for (const action of ["close", "flip"] as const) assert.equal((await price({ position: waitingBuy, pending: [] }, action, { position_id: ID, share_bps: 10_000 })).refusal?.code, "account_changing");
});

test("without Aftermath's service a position still closes, and none opens", async () => {
  const closed = await price({ position: long, book: null }, "close", { position_id: ID, share_bps: 5_000 });
  assert.deepEqual([closed.refusal, closed.shown.price_usd], [null, "1.999"]);
  assert.equal((await price({ book: null }, "open", OPEN)).refusal?.code, "price_stale");
});

test("a stop must stand between the liquidation and the price, and needs our address", async () => {
  const wrong = async (more: object, world: World = {}) => (await price({ position: long, ...world }, "set_stop", { position_id: ID, stop_loss_usd: null, take_profit_usd: null, ...more })).refusal;
  assert.equal(await wrong({ stop_loss_usd: "1.8" }), null);
  assert.deepEqual(await wrong({ stop_loss_usd: "2.1" }), { code: "stop_wrong", which: "stop_loss" });
  assert.deepEqual(await wrong({ stop_loss_usd: "1.6" }), { code: "stop_wrong", which: "stop_loss" });
  assert.deepEqual(await wrong({ take_profit_usd: "1.9" }), { code: "stop_wrong", which: "take_profit" });
  assert.equal((await wrong({ stop_loss_usd: "1.8" }, { executor: null }))?.code, "stop_off");
  assert.equal((await wrong({ stop_loss_usd: "1.8" }, { position: waitingBuy, pending }))?.code, "order_is_waiting");
  assert.equal((await wrong({}))?.code, "already_gone");
});

test("a stop is changed in its place, made again after a new address, and removed without one", async () => {
  const of = async (more: object, world: World = {}) => (await calls("set_stop", await price({ position: long, tickets: [ticket(ownStop)], ...world }, "set_stop", { position_id: ID, stop_loss_usd: "1.9", take_profit_usd: null, ...more }))).names;
  const first = ["account_id", "position", "base_and_quote_amounts", "singleton", "remove"];
  assert.deepEqual(await of({}), [...first, "edit_stop_order_ticket_details"]);
  assert.deepEqual(await of({}, { executor: id("e8") }), [...first, "cancel", "create_stop_order_ticket"]);
  assert.deepEqual(await of({ stop_loss_usd: null }, { executor: null }), ["cancel"], "whatever the position is by then");
});

test("a flip names the new direction and builds with the old one", async () => {
  const priced = await price({ position: long }, "flip", { position_id: ID, stop_loss_usd: "2.1" });
  assert.deepEqual([priced.refusal, priced.shown.direction, priced.plan?.direction, priced.shown.closing?.stays_usd], [null, "short", "long", "19.90"]);
  assert.deepEqual((await calls("flip", priced, { position: long })).names.filter((name) => name === "place_limit_order").length, 2);
});

test("only money that is spare leaves a position, and only a wallet's own account pays out", async () => {
  assert.deepEqual((await price({ position: long }, "remove_margin", { position_id: ID, amount_usd: "5" })).refusal, { code: "margin_too_low", most_usd: "0.00" });
  const richer = await price({ position: { ...long, margin: 30n * WAD } }, "remove_margin", { position_id: ID, amount_usd: "5" });
  assert.deepEqual([richer.refusal, richer.least, richer.shown.after?.margin_usd], [null, 5_000_000n, "25.00"]);
  assert.equal((await price({}, "withdraw", { account_id: account.accountId })).least, 1_500_000n);
  assert.equal((await price({}, "withdraw", { account_id: id("99") })).refusal?.code, "already_gone");
  assert.equal((await price({ position: long }, "close", { position_id: `aftermath:813:${MARKET}`, share_bps: 10_000 })).refusal?.code, "already_gone");
});

test("a market that Aftermath closed for good is left at its last price", async () => {
  const world = { position: long, market: { ...market, paused: 1 } };
  const ask = { position_id: ID, share_bps: 10_000 };
  assert.equal((await price(world, "close", ask)).refusal?.code, "market_closed");
  const priced = await price({ ...world, settlement: { price: (19n * WAD) / 10n, money: WAD } }, "close", ask);
  assert.deepEqual([priced.shown.closing?.returns_usd, priced.shown.closing?.profit_usd, priced.least], ["16.50", "-5.00", 16_330_000n]);
  assert.equal((await calls("close", priced)).names[0], "close_position_at_settlement_prices");
});

test("cancelling a limit order brings back the margin that it put in", async () => {
  const cancel = { waiting_order_ids: [waitingOrderId(MARKET, BUY)] };
  const priced = await price({ position: { ...waitingBuy, margin: 30n * WAD }, pending }, "cancel_waiting", cancel);
  assert.deepEqual([priced.refusal, priced.least], [null, 4_000_000n]);
  // Sui counts an order that Aftermath's list doesn't show yet.
  assert.deepEqual((await price({ position: { ...waitingBuy, orders: 2 }, pending }, "cancel_waiting", cancel)).refusal, { code: "account_changing" });
});
