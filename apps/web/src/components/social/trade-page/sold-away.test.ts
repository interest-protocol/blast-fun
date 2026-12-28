import assert from "node:assert/strict";
import test from "node:test";

import type { Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { soldBetween } from "./sold-away.ts";

const order = (id: string, at: number, { buy = false, status = "Filled" } = {}) => ({ id, buy, received: 5n, limit: { status, finished: { timestamp: at } } }) as unknown as Order;
const ids = (orders: readonly Order[]) => orders.map(({ id }) => id);

test("only sales that filled between the two visits, the newest first", () => {
  const orders = [order("old", 50), order("a", 150), order("b", 180), order("now", 250), order("bought", 160, { buy: true }), order("cancelled", 160, { status: "Canceled" }), order("stopped", 170, { status: "StopLossTriggered" })];
  assert.deepEqual(ids(soldBetween(orders, 100, 200)), ["b", "stopped", "a"]);
});

test("a first visit has no before", () => assert.deepEqual(soldBetween([order("a", 150)], null, 200), []));
