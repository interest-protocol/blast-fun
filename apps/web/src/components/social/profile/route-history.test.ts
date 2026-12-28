import assert from "node:assert/strict";
import test from "node:test";
import { reserveHistoryRead } from "./route-history.ts";
import { fetchRoutedTrades } from "./wallet-trades.ts";

const fresh = () => new AbortController().signal;

test("manual and scroll reads share the same sliding start budget", async t => {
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

test("a receipt whose evidence this page cannot read is refused, never shown as an ordinary swap", async (t) => {
  const address = "0x" + "a".repeat(64);
  const asset = { coin_type: `0x${"2".padStart(64, "0")}::sui::SUI`, atoms: "1" };
  const receipt = { digest: "d", timestamp: "2026-12-28T00:00:00Z", checkpoint: 5, payer: address, recipient: address, input: asset, output: asset, net_gas_mist: "1" };
  const read = (more: object) => {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      address, scope: "single_router_history", through: 9, skipped: 0, next: null, trades: [{ ...receipt, ...more }],
    }));
    return fetchRoutedTrades(address, null, fresh(), "9");
  };
  assert.equal((await read({})).trades.length, 1);
  await assert.rejects(read({ evidence: "a_new_kind" }));
  await assert.rejects(read({ evidence: "extra_credit", extra_credit: asset, extra_recipient: address, paid_atoms: 1 }));
});
