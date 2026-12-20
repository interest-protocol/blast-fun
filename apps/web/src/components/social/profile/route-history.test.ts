import assert from "node:assert/strict";
import test from "node:test";
import type { RoutedTrades } from "@blast/core/web/contracts/routed-trades.ts";
import { clearHistory, joinHistory, loadRouteHistory, reserveHistoryRead, ROUTE_PAGE_CAP } from "./route-history.ts";

const address = "0x" + "1".repeat(64);
const empty = (next: string | null): RoutedTrades => ({
  address, next, trades: [], scope: "single_router_receipts", skipped: 25,
});
const instant = async () => {};
const fresh = () => new AbortController().signal;

test("manual batches stop at 120 additional pages and resume from the existing cursor", async () => {
  const pages = [empty("first")];
  const next = async () => {
    pages.push(empty(String(pages.length)));
    return pages.slice();
  };
  assert.equal(await loadRouteHistory(pages.slice(), 0, fresh(), next, instant), "limit");
  assert.equal(ROUTE_PAGE_CAP, 120);
  assert.equal(pages.length, 121);
  assert.equal(await loadRouteHistory(pages, 0, fresh(), async () => [...pages, empty(null)], instant), "ended");
});

test("an interrupted wait or failed request never starts an automatic retry", async () => {
  const abort = new AbortController();
  const pages = [empty("first")];
  let calls = 0;
  const fail = async () => { calls++; return undefined; };
  assert.equal(await loadRouteHistory(pages, 0, abort.signal, fail, async () => abort.abort()), "paused");
  assert.equal(calls, 0);
  assert.equal(await loadRouteHistory(pages, 0, fresh(), fail, instant), "failed");
  assert.equal(calls, 1);
  assert.equal(await loadRouteHistory(pages, 0, fresh(), async () => pages, instant), "failed");
});

test("empty pages advance up to the exact lower bound and a cursor cycle is a gap", async () => {
  const first = empty("first");
  const second = empty("second");
  const time = Date.UTC(2026, 1, 1);
  const input = { coin_type: address + "::a::A", atoms: "1" };
  const last = { ...empty("third"), skipped: 0, trades: [{ timestamp: new Date(time).toISOString(),
    checkpoint: 1, payer: address, recipient: address, input, output: input, digest: "x", net_gas_mist: "0" }] };
  let reads = 0;
  const next = async () => ++reads === 1 ? [first, second] : [first, second, last];
  assert.equal(await loadRouteHistory([first], time, fresh(), next, instant), "ended");
  assert.equal(reads, 2);
  assert.equal(await loadRouteHistory([first, second], time, fresh(), async () => [first, second, first], instant), "stalled");
});

test("manual and resumed reads share the same sliding start budget", async t => {
  const starts: number[] = [];
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { hidden: false }, configurable: true });
  t.after(() => {
    if (doc) Object.defineProperty(globalThis, "document", doc);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const wait = async (_signal: AbortSignal, delay: number) => t.mock.timers.tick(delay);
  for (let i = 0; i < 41; i++) await reserveHistoryRead(starts, fresh(), wait);
  assert.equal(starts.length, 40);
  assert.equal(starts[0], 100_550);
  assert.equal(starts.at(-1), 160_001);
  await assert.rejects(reserveHistoryRead(starts, AbortSignal.abort(), wait));
});

const cursor = (cp: number) => address + "." + cp;
function route(through: number, next: string | null, digest: string) {
  const input = { coin_type: address + "::a::A", atoms: "1" };
  return { scope: "single_router_history" as const, address, through, next, skipped: 1,
    trades: [{ timestamp: new Date(through * 1000).toISOString(), digest, checkpoint: through, payer: address,
      recipient: address, input, output: input, net_gas_mist: "0" }] };
}

test("a fresh cutoff reconnects only by exact wallet and opaque cursor, without renewing expiry", () => {
  const client = {};
  const token = cursor(8) + ".abc";
  const head = route(12, token, "new");
  const middle = route(8, cursor(6), "middle");
  const tail = route(6, null, "last");
  joinHistory(client, null, route(8, cursor(6), "other-head"), 0);
  assert.deepEqual(joinHistory(client, null, head, 0), head);
  joinHistory(client, token, middle, 0);
  joinHistory(client, cursor(6), tail, 1);
  const recent = joinHistory(client, null, head, 899999);
  assert.deepEqual(recent.trades.map(t => t.digest), ["new", "middle", "last"]);
  assert.equal(recent.skipped, 3);
  assert.equal(recent.next, null);
  assert.equal(head.trades.length, 1);
  assert.deepEqual(joinHistory({}, null, head, 2), head);
  assert.deepEqual(joinHistory(client, null, { ...head, next: cursor(8) + ".abd" }, 2).trades, head.trades);
  assert.deepEqual(joinHistory(client, null, head, 900000), head);
  assert.deepEqual(joinHistory(client, null, empty(token), 3), empty(token));
  clearHistory(client);
  assert.deepEqual(joinHistory(client, null, head, 3), head);
});

test("never splice mismatched, overlapping or out-of-order receipts, or jump an evicted page", () => {
  const client = {};
  const head = route(12, cursor(8), "new");
  const match = route(8, null, "older");
  for (const bad of [route(8, null, "new"), { ...match, address: "another" }, route(9, null, "other"),
    { ...match, trades: route(14, null, "later").trades }]) {
    joinHistory(client, cursor(8), bad);
    assert.deepEqual(joinHistory(client, null, head), head);
  }
  joinHistory(client, cursor(8), { ...match, trades: [], next: cursor(6) });
  assert.equal(joinHistory(client, null, head).next, cursor(6));
  for (let cp = 20; cp < 84; cp++) joinHistory(client, cursor(cp), route(cp, null, String(cp)));
  assert.deepEqual(joinHistory(client, null, head), head);
});
