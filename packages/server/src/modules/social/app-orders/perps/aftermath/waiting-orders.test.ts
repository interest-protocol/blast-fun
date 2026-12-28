import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import type { Transaction } from "@mysten/sui/transactions";

import type { SharedRef } from "@blast/core/modules/perps/aftermath/contract.ts";
import { leverageTransaction } from "./leverage.ts";
import { closeTransaction } from "./transactions.ts";
import { clientNumber, limitCloseTransaction, limitOpenTransaction, removeOrdersTransaction } from "./waiting-orders.ts";

const id = (byte: string) => `0x${byte.repeat(32)}`;
const ref = (byte: string): SharedRef => ({ objectId: id(byte), initialSharedVersion: "7" });
const sender = id("aa");
const market = { clearingHouse: ref("01"), price: ref("02") };
const account = { account: ref("03"), cap: ref("04") };
const order = {
  sender, market, account, direction: "long", size: 54_300_000_000n, worstPrice: 1_700_000_000n, fee: null,
  orderId: "0f1c", mode: "standard", expiresAtMs: 1_799_017_220_000,
} as const;
const entry = { spend: 20_000_000n, leverage: 5, holds: 0n, approveFee: null, cancelTickets: [], cancelOrders: [] };

/** Each call's name with its plain values, in order, as the phone reads them. */
function calls(tx: Transaction) {
  const { commands, inputs } = tx.getData();
  return commands.flatMap((command) => {
    if (!command.MoveCall) return [];
    const values = command.MoveCall.arguments.flatMap((argument) => {
      const input = argument.$kind === "Input" ? inputs[argument.Input]! : null;
      return input?.Pure ? [Buffer.from(input.Pure.bytes, "base64").toString("hex")] : [];
    });
    return [{ name: `${command.MoveCall.module}::${command.MoveCall.function}`, values }];
  });
}
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const u64 = (value: bigint | number) => hex(bcs.u64().serialize(value).toBytes());
const some = (value: bigint | number) => hex(bcs.option(bcs.u64()).serialize(value).toBytes());
const find = (tx: Transaction, name: string) => calls(tx).filter((call) => call.name === `clearing_house::${name}`);
const names = (tx: Transaction) => calls(tx).map((call) => call.name);

test("a waiting order carries its limit, type, our number and expiry, and holds exactly the margin shown", () => {
  const tx = limitOpenTransaction({ ...order, ...entry });
  assert.deepEqual(find(tx, "place_limit_order")[0]!.values, [
    "00", u64(order.size), u64(order.worstPrice), u64(0), some(clientNumber("0f1c")), "00", some(order.expiresAtMs),
  ]);
  assert.deepEqual(find(tx, "allocate_collateral")[0]!.values, [u64(20_000_000n)]);
  assert.deepEqual(find(tx, "end_session")[0]!.values, ["00", "00"]);
  const only = limitOpenTransaction({ ...order, ...entry, mode: "post_only" });
  assert.equal(find(only, "place_limit_order")[0]!.values[3], u64(2));
});

test("an opening order first clears what an earlier position left, and always names the leverage", () => {
  const tx = limitOpenTransaction({ ...order, ...entry, cancelTickets: [id("05")], cancelOrders: [5n] });
  const steps = names(tx);
  const at = steps.indexOf("clearing_house::set_position_initial_margin_ratio");
  assert.ok(steps.indexOf("stop_orders::cancel") >= 0 && steps.indexOf("stop_orders::cancel") < at);
  assert.ok(steps.indexOf("clearing_house::cancel_orders") >= 0 && steps.indexOf("clearing_house::cancel_orders") < at);
  assert.ok(at < steps.indexOf("clearing_house::place_limit_order"));
  assert.ok(!steps.includes("clearing_house::create_market_position"));
  assert.equal(find(limitOpenTransaction({ ...order, ...entry, holds: null }), "create_market_position").length, 1);
});

test("a waiting close sells a long, only reduces, and moves no money", () => {
  const tx = limitCloseTransaction(order);
  const [side, , , , , reduceOnly] = find(tx, "place_limit_order")[0]!.values;
  assert.deepEqual([side, reduceOnly], ["01", "01"]);
  assert.deepEqual(names(tx), ["option::none", "clearing_house::start_session", "clearing_house::place_limit_order", "clearing_house::end_session", "clearing_house::share"]);
});

test("cancelling returns exactly what was shown, or nothing when a position needs it", () => {
  const orders = [2n ** 64n + 1n, 5n];
  const remove = (...markets: { orders: bigint[]; returns: bigint }[]) => removeOrdersTransaction({ sender, account, markets: markets.map((each) => ({ market, ...each })) });
  const tx = remove({ orders, returns: 9n });
  assert.deepEqual(names(tx), ["clearing_house::cancel_orders", "clearing_house::deallocate_collateral", "account::withdraw_collateral"]);
  assert.deepEqual(find(tx, "cancel_orders")[0]!.values, [hex(bcs.vector(bcs.u128()).serialize(orders).toBytes())]);
  assert.deepEqual(names(remove({ orders, returns: 0n })), ["clearing_house::cancel_orders"]);
  const both = calls(remove({ orders, returns: 9n }, { orders: [6n], returns: 4n }));
  assert.deepEqual(both.filter(({ name }) => /collateral/.test(name)).map(({ values }) => values), [[u64(9)], [u64(4)], [u64(13)]]);
  assert.deepEqual(names(remove({ orders: [], returns: 9n })), ["clearing_house::deallocate_collateral", "account::withdraw_collateral"]);
  assert.throws(() => remove({ orders: [], returns: 0n }), RangeError);
  assert.throws(() => remove(), RangeError);
});

test("a full close first cancels the market's waiting orders", () => {
  const close = { ...order, returns: { of: "all", least: 1n } as const, cancelTickets: [] };
  assert.equal(names(closeTransaction({ ...close, cancelOrders: [5n] }))[0], "clearing_house::cancel_orders");
  assert.deepEqual(find(closeTransaction({ ...close, cancelOrders: [] }), "cancel_orders"), []);
});

test("a lower leverage brings its margin first; a higher one returns exactly what was shown, or nothing", () => {
  const ask = { sender, market, account, leverage: 3, holds: 100n, spend: 0n, returns: 0n };
  const steps = (change: object) => names(leverageTransaction({ ...ask, ...change })).filter((name) => !/position$|account_id|base_and_quote|vec_set/.test(name));
  assert.deepEqual(steps({ spend: 5n }), [
    "account::deposit_collateral", "clearing_house::allocate_collateral", "clearing_house::set_position_initial_margin_ratio",
  ]);
  assert.deepEqual(steps({}), ["clearing_house::set_position_initial_margin_ratio"]);
  assert.deepEqual(calls(leverageTransaction({ ...ask, returns: 9n })).map(({ name, values }) => [name, values.at(-1)]).slice(-2), [
    ["clearing_house::deallocate_collateral", u64(9)], ["account::withdraw_collateral", u64(9)],
  ]);
  assert.throws(() => leverageTransaction({ ...ask, spend: 5n, returns: 9n }), RangeError);
});

test("our number for an order is the start of its id's SHA-256", () => {
  assert.equal(clientNumber("abc"), 0xba7816bf8f01cfean);
});
