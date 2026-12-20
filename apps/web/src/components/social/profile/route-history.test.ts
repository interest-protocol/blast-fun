import assert from "node:assert/strict";
import test from "node:test";
import type { RoutedTrades } from "@blast/core/web/contracts/routed-trades.ts";
import { loadRouteHistory, reserveHistoryRead, ROUTE_PAGE_CAP } from "./route-history.ts";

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
