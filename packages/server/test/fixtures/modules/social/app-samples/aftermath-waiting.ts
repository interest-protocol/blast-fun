import { bcs } from "@mysten/sui/bcs";
import { deriveDynamicFieldID } from "@mysten/sui/utils";

import { AFTERMATH_PACKAGE, AFTERMATH_TYPES } from "@blast/server/modules/social/app-orders/perps/aftermath/contract.ts";
import { leverageTransaction } from "@blast/server/modules/social/app-orders/perps/aftermath/leverage.ts";
import { readOrderNumber } from "@blast/server/modules/social/app-orders/perps/aftermath/lists.ts";
import {
  clientNumber, limitCloseTransaction, limitOpenTransaction, removeOrdersTransaction, type LimitOpening,
} from "@blast/server/modules/social/app-orders/perps/aftermath/waiting-orders.ts";

import {
  ACCOUNT, address, bool, DAY, ETH_MARKET, EXISTING, G, MORE_LEAVES, NOW, OLD_TICKET, OPENING, OPEN_SEEN, opening, order, OTHER_POSITION, sampleFile, seen, SENDER,
  SUI_MARKET, TO_STRANGER, u64, type Refusal, type Sample,
} from "./aftermath.ts";

/** Samples of orders that wait, of taking them back, and of a new leverage. */

const ORDER_ID = "0191f3a4-5b6c-7d8e-9f00-112233445566";
const EXPIRES = Number(NOW + 7n * DAY);
const LIMIT = 550_000_000n;
const TERMS = { orderId: ORDER_ID, mode: "standard", expiresAtMs: EXPIRES } as const;
const BUY_NUMBER = (((1n << 64n) - 1n - LIMIT) << 64n) + 46_653_425n;
const SELL_NUMBER = (700_000_000n << 64n) + 46_653_426n;
const text = String;
const some = (value: bigint) => bcs.option(bcs.u64()).serialize(value).toBytes();
const numbers = (values: readonly bigint[]) => bcs.vector(bcs.u128()).serialize(values.map(text)).toBytes();
const ratio = (value: bigint) => bcs.u256().serialize(value).toBytes();

const LIMIT_OPENING: LimitOpening = { ...OPENING, worstPrice: LIMIT, ...TERMS };
const WAITS_SEEN = { order_type: 0, limit_price: text(LIMIT), order_id: ORDER_ID, client_number: text(clientNumber(ORDER_ID)), expires_at_ms: EXPIRES };
const LIMIT_SEEN = { ...OPEN_SEEN, worst_price: text(LIMIT), ...WAITS_SEEN };

const waits = (refusals: readonly Refusal[]): readonly Refusal[] => [
  ...refusals.filter(({ check }) => check !== "order_type"),
  { name: "it fills at once or not at all", check: "order_type", change: (_, { set }) => { set("place_limit_order", 4, u64(1n)); } },
  { name: "another number for the order", check: "client_number", change: (_, { set }) => { set("place_limit_order", 5, some(5n)); } },
  { name: "no number for the order", check: "client_number", change: (_, { set }) => { set("place_limit_order", 5, bcs.option(bcs.u64()).serialize(null).toBytes()); } },
  { name: "it waits longer than shown", check: "expiry", change: (_, { set }) => { set("place_limit_order", 7, some(NOW + 60n * DAY)); } },
  { name: "it waits for ever", check: "expiry", change: (_, { set }) => { set("place_limit_order", 7, bcs.option(bcs.u64()).serialize(null).toBytes()); } },
];

const cancels = (more: readonly Refusal[]): readonly Refusal[] => [
  ...EXISTING, ...more,
  { name: "another order is cancelled", check: "cancel_orders", change: (_, { set }) => { set("cancel_orders", 3, numbers([BUY_NUMBER + 1n])); } },
  { name: "one more order is cancelled", check: "cancel_orders", change: (_, { set }) => { set("cancel_orders", 3, numbers([BUY_NUMBER, SELL_NUMBER])); } },
  { name: "a cancel that goes on when an order is gone", check: "program", change: (_, { find }) => { find("cancel_orders").function = "try_cancel_orders"; } },
  { name: "it places an order too", check: "extra", change: (_, { add, shared, pure }) => {
    add({ $kind: "MoveCall", MoveCall: { package: AFTERMATH_PACKAGE, module: "clearing_house", function: "place_market_order", typeArguments: [], arguments: [shared(SUI_MARKET.clearingHouse), pure(bool(false)), pure(u64(G)), pure(bool(false))] } });
  } },
];
const LESS_BACK: Refusal = { name: "less comes back", check: "receive_amount", change: (_, { set }) => { set("withdraw_collateral", 3, u64(1_000_000n)); } };
const OTHER_MARGIN: Refusal = { name: "more margin leaves the market than comes back", check: "margin", change: (_, { set }) => { set("deallocate_collateral", 5, u64(29_000_000n)); } };
const OTHER_LEVERAGE: Refusal = { name: "another leverage", check: "leverage", change: (_, { set }) => { set("set_position_initial_margin_ratio", 3, ratio(10n ** 18n / 20n)); } };

const SAMPLES: readonly Sample[] = [
  {
    file: "sui-aftermath-limit-first", name: "A first trade that waits: makes the account and places a buy below the market", pays: true, money: { pay: 20_000_000n },
    tx: () => limitOpenTransaction({ ...LIMIT_OPENING, account: null, holds: null }),
    perp: seen("limit_open", { ...LIMIT_SEEN, account_id: null, key_id: null, new_account: true, holds: null }), refuse: [...waits(opening(true)), MORE_LEAVES],
  },
  {
    file: "sui-aftermath-limit-open", name: "Place a buy that waits, and clear what an old position left", pays: true, money: { pay: 20_000_000n },
    tx: () => limitOpenTransaction({ ...LIMIT_OPENING, cancelTickets: [OLD_TICKET], cancelOrders: [SELL_NUMBER] }),
    perp: seen("limit_open", { ...LIMIT_SEEN, cancel_tickets: [OLD_TICKET], cancel_orders: [text(SELL_NUMBER)] }),
    refuse: [...EXISTING, ...waits(opening(true)), MORE_LEAVES, OTHER_POSITION,
      { name: "an old ticket stays", check: "cancel_tickets", change: (_, { set }) => { set("cancel", 3, address(`0x${"73".repeat(32)}`)); } }],
  },
  {
    file: "sui-aftermath-limit-open-post-only", name: "Place a sell above the market that only waits", pays: true, money: { pay: 20_000_000n },
    tx: () => limitOpenTransaction({ ...LIMIT_OPENING, direction: "short", worstPrice: 600_000_000n, mode: "post_only" }),
    perp: seen("limit_open", { ...LIMIT_SEEN, direction: "short", worst_price: "600000000", limit_price: "600000000", order_type: 2 }),
    refuse: [...EXISTING, ...waits(opening(false)), MORE_LEAVES, OTHER_POSITION],
  },
  {
    file: "sui-aftermath-limit-close", name: "Place a sell that closes half of a long at a better price", money: {},
    tx: () => limitCloseTransaction({ ...LIMIT_OPENING, account: ACCOUNT, size: 50n * G, worstPrice: 700_000_000n }),
    perp: seen("limit_close", { ...WAITS_SEEN, size: "50000000000", worst_price: "700000000", limit_price: "700000000" }),
    refuse: [...EXISTING, ...waits(order(false)),
      { name: "it can open a position", check: "reduce_only", change: (_, { set }) => { set("place_limit_order", 6, bool(false)); } }],
  },
  {
    file: "sui-aftermath-cancel-waiting", name: "Cancel a waiting order and bring its money back", money: { receive: 20_000_000n },
    tx: () => removeOrdersTransaction({ sender: SENDER, account: ACCOUNT, markets: [{ market: SUI_MARKET, orders: [BUY_NUMBER], returns: 20_000_000n }] }),
    perp: seen("cancel_waiting", { margin: "20000000", cancel_orders: [text(BUY_NUMBER)] }), refuse: cancels([TO_STRANGER, LESS_BACK, OTHER_MARGIN]),
  },
  {
    file: "sui-aftermath-cancel-waiting-keep", name: "Cancel a waiting order whose money the position needs", money: {},
    tx: () => removeOrdersTransaction({ sender: SENDER, account: ACCOUNT, markets: [{ market: SUI_MARKET, orders: [BUY_NUMBER], returns: 0n }] }),
    perp: seen("cancel_waiting", { cancel_orders: [text(BUY_NUMBER)] }), refuse: cancels([]),
  },
  {
    file: "sui-aftermath-cancel-all", name: "Cancel all waiting orders of two markets", money: { receive: 45_000_000n },
    tx: () => removeOrdersTransaction({ sender: SENDER, account: ACCOUNT, markets: [
      { market: SUI_MARKET, orders: [BUY_NUMBER, SELL_NUMBER], returns: 20_000_000n }, { market: ETH_MARKET, orders: [77n], returns: 25_000_000n },
    ] }),
    perp: seen("cancel_waiting", { market: null, direction: null, markets: [
      { market: SUI_MARKET.clearingHouse.objectId, margin: "20000000", cancel_orders: [text(BUY_NUMBER), text(SELL_NUMBER)] },
      { market: ETH_MARKET.clearingHouse.objectId, margin: "25000000", cancel_orders: ["77"] },
    ] }),
    refuse: [...EXISTING, TO_STRANGER, LESS_BACK, OTHER_MARGIN,
      { name: "an order of the second market stays", check: "cancel_orders", change: (_, { set }) => { set("cancel_orders", 3, numbers([78n]), 1); } }],
  },
  {
    file: "sui-aftermath-take-back", name: "Take back money that an ended order left in a market", money: { receive: 20_000_000n },
    tx: () => removeOrdersTransaction({ sender: SENDER, account: ACCOUNT, markets: [{ market: SUI_MARKET, orders: [], returns: 20_000_000n }] }),
    perp: seen("take_back", { margin: "20000000", cancel_orders: [], direction: null }), refuse: [...EXISTING, TO_STRANGER, LESS_BACK, OTHER_MARGIN],
  },
  {
    file: "sui-aftermath-leverage-up", name: "Raise the leverage of a long and take the freed money out", money: { receive: 9_000_000n },
    tx: () => leverageTransaction({ sender: SENDER, market: SUI_MARKET, account: ACCOUNT, leverage: 10, holds: 100n * G, spend: 0n, returns: 9_000_000n }),
    perp: seen("set_leverage", { leverage: 10, holds: "100000000000", margin: "0", returns: "9000000" }),
    refuse: [...EXISTING, OTHER_POSITION, TO_STRANGER, LESS_BACK, OTHER_MARGIN, OTHER_LEVERAGE],
  },
  {
    file: "sui-aftermath-leverage-down", name: "Lower the leverage of a long with the margin it needs", pays: true, money: { pay: 10_000_000n },
    tx: () => leverageTransaction({ sender: SENDER, market: SUI_MARKET, account: ACCOUNT, leverage: 3, holds: 100n * G, spend: 10_000_000n, returns: 0n }),
    perp: seen("set_leverage", { leverage: 3, holds: "100000000000", margin: "10000000", returns: "0" }),
    refuse: [...EXISTING, OTHER_POSITION, MORE_LEAVES, OTHER_LEVERAGE,
      { name: "less margin than the money that leaves", check: "margin", change: (_, { set }) => { set("allocate_collateral", 3, u64(1_000_000n)); } }],
  },
];

/** What the phone reads out of an order's number, and works out from the app's own order id. */
const numberExample = {
  format: 1, name: "What an order's number says",
  recipe: "The low 64 bits count orders. Below 2^127 it is a sell, and the high 64 bits are its price. From 2^127 it is a buy, and its price is 2^64 - 1 less the high 64 bits. Prices count billionths of a dollar.",
  examples: [BUY_NUMBER, SELL_NUMBER].map((number) => { const { side, price } = readOrderNumber(number); return { order_number: text(number), side, price: text(price) }; }),
  client_number: { recipe: "The first 8 bytes of SHA-256 of the order id as UTF-8, big end first.", order_id: ORDER_ID, number: text(clientNumber(ORDER_ID)) },
};

/** Where the phone finds a position to check it by itself. */
const accountKey = bcs.u64().serialize(ACCOUNT.number).toBytes();
const positionExample = {
  format: 1, name: "Where a position is on Sui",
  recipe: "Sui's dynamic field id: of the market, with the account's number as u64 under the key type.",
  market: SUI_MARKET.clearingHouse.objectId, account_number: text(ACCOUNT.number), key_type: `${AFTERMATH_TYPES}::keys::PositionKey`, key_bytes: Buffer.from(accountKey).toString("hex"),
  position_id: deriveDynamicFieldID(SUI_MARKET.clearingHouse.objectId, `${AFTERMATH_TYPES}::keys::PositionKey`, accountKey),
};

export async function waitingSamples(): Promise<ReadonlyMap<string, object>> {
  const files = await Promise.all(SAMPLES.map(async (sample) => [sample.file, await sampleFile(sample)] as const));
  return new Map<string, object>([...files, ["sui-aftermath-order-number", numberExample], ["sui-aftermath-position-id", positionExample]]);
}
