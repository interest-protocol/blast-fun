import assert from "node:assert/strict";
import { test } from "node:test";

import { createMatcher, evaluatePaperPrice } from "./matcher.ts";
import type { Condition, MarketEvent } from "./types.ts";

const minute = 60_000;
const full = "1000000000";

function feed() {
  const { observe, reset } = createMatcher();
  let checkpoint = 0;
  function send(at: number, kind: MarketEvent["kind"], fields: Partial<MarketEvent> = {}) {
    checkpoint++;
    return observe({
      id: "tx:" + checkpoint,
      at,
      checkpoint,
      venue: "blast",
      launchId: "market",
      symbol: "TEST",
      kind,
      ...fields,
    });
  }
  return { send, reset };
}

test("lifecycle and deterministic per-rule replay keys, timers are handled by storage", () => {
  const { send, reset } = feed();
  for (const kind of ["created", "open", "bonded", "migrated"] as const) {
    const match = send(10, kind, { id: kind });
    const result = match({ kind });
    assert.ok(result);
    assert.deepEqual(match({ kind }), result);
    assert.equal(match({ kind: "timer" }), null);
    assert.equal(match({ kind: "everyTrade" }), null);
    reset(10);
    assert.equal(match({ kind }), null);
    assert.deepEqual(send(10, kind, { id: kind })({ kind }), result);
  }
});

test("buy, sell, creator, and curated wallet conditions use the actual trade side and exact atoms", () => {
  const { send } = feed();
  send(1, "created", { creator: "alice" });
  const buy = send(2, "buy", { wallet: "alice", mist: "9007199254740993", smart: true });
  assert.equal(
    buy({ kind: "buy", minSui: "9007199.254740993" })?.reason,
    "Buy 9007199.254740993 SUI",
  );
  assert.equal(buy({ kind: "buy", minSui: "9007199.254740994" }), null);
  assert.equal(buy({ kind: "sell", minSui: "0" }), null);
  assert.ok(buy({ kind: "creatorBuy" }));
  assert.ok(buy({ kind: "smartBuy" }));
  assert.ok(buy({ kind: "everyTrade" }));
  const sell = send(3, "sell", { wallet: "alice", mist: "1", smart: true });
  assert.ok(sell({ kind: "creatorSell" }));
  assert.ok(sell({ kind: "sell", minSui: "0.000000001" }));
  assert.equal(sell({ kind: "smartBuy" }), null);
  assert.equal(sell({ kind: "creatorBuy" }), null);
  const unknown = send(4, "buy", { mist: full, smart: true });
  assert.equal(unknown({ kind: "smartBuy" }), null);
  assert.equal(unknown({ kind: "creatorBuy" }), null);
  assert.equal(send(5, "buy", { wallet: "alice", mist: "1.2" })({ kind: "everyTrade" }), null);
});

test("distinct buyers accumulate per wallet, exclude the creator, and cross only once", () => {
  const { send } = feed();
  const rule = { kind: "buyers", minutes: 1, minSui: "1", count: 2 } as const;
  send(1, "created", { creator: "alice" });
  send(2, "open");
  send(3, "buy", { wallet: "alice", mist: full });
  send(4, "buy", { wallet: "bob", mist: "500000000" });
  const bob = send(4, "buy", { wallet: "bob", mist: "500000000" });
  assert.equal(bob(rule), null);
  assert.ok(bob({ ...rule, count: 1 }));
  assert.equal(send(5, "sell", { wallet: "cat", mist: full })(rule), null);
  const cat = send(6, "buy", { wallet: "cat", mist: full });
  assert.ok(cat(rule));
  assert.ok(cat({ ...rule, minSui: "0" }));
  assert.equal(cat({ ...rule, minSui: "1.000000001" }), null);
  assert.equal(send(7, "buy", { wallet: "cat", mist: full })(rule), null);
  assert.equal(send(8, "buy", { wallet: "dog", mist: full })(rule), null);
});

test("verified opening, strict combined volume, half-open horizon, and market isolation", () => {
  const { send, reset } = feed();
  const rule = { kind: "volume", minutes: 1, minSui: "1" } as const;
  send(1, "created");
  assert.equal(send(2, "buy", { wallet: "alice", mist: "2000000000" })(rule), null);
  send(3, "open");
  assert.equal(send(4, "buy", { wallet: "alice", mist: full })(rule), null);
  assert.equal(send(4, "buy", { venue: "popular", wallet: "alice", mist: "1" })(rule), null);
  assert.equal(send(4, "buy", { launchId: "other", wallet: "alice", mist: "1" })(rule), null);
  assert.equal(
    send(5, "sell", { mist: "1" })(rule)?.reason,
    "Volume 1.000000001 SUI in the first 1m",
  );
  const later = send(3 + minute, "buy", { wallet: "bob", mist: full });
  assert.equal(later(rule), null);
  assert.equal(later({ ...rule, minSui: "2" }), null);
  assert.ok(later({ ...rule, minSui: "2", minutes: 2 }));
  assert.equal(later({ kind: "buyers", minutes: 1, minSui: "1", count: 2 }), null);
  reset(3 + minute);
  assert.equal(send(4 + minute, "buy", { wallet: "bob", mist: "3000000000" })(rule), null);
});

test("price-only observations match first inclusive level and re-entry without inventing trades", () => {
  const { send } = feed();
  const above = { kind: "above", price: "1.0000000000000000001" } as const;
  const first = send(1, "buy", { price: above.price });
  const result = first(above);
  assert.ok(result);
  assert.equal(first({ kind: "everyTrade" }), null);
  assert.equal(first({ kind: "buy", minSui: "0" }), null);
  assert.equal(send(2, "buy", { price: "2" })(above), null);
  assert.equal(send(3, "buy", { price: "0" })(above), null);
  assert.equal(send(4, "buy", { price: "1e1" })(above), null);
  assert.ok(send(5, "sell", { price: "1" })({ kind: "below", price: "1" }));
  const again = send(6, "buy", { price: above.price })(above);
  assert.ok(again);
  assert.notEqual(result.key, again.key);
});

test("rolling prices and liquidity use exact boundaries and do not replay held levels", () => {
  const { send } = feed();
  const rise = { kind: "rise", minutes: 1, bps: 1 } as const;
  const drain = { kind: "liquidityDrop", minutes: 1, bps: 10000 } as const;
  send(1, "buy", { price: "0.00000000000000000001", liquidityMist: full });
  assert.equal(send(minute, "buy", { price: "0.0000000000000000000100009" })(rise), null);
  const crossing = send(minute + 1, "buy", {
    price: "0.000000000000000000010001",
    liquidityMist: "0",
  });
  assert.ok(crossing(rise));
  assert.ok(crossing(drain));
  assert.equal(crossing({ ...rise, minutes: 2 }), null);
  assert.equal(send(minute + 2, "buy", { price: "0.000000000000000000011" })(rise), null);
  const drop = send(minute + 3, "sell", { price: "0.000000000000000000009" });
  assert.ok(drop({ kind: "drop", minutes: 1, bps: 1000 }));
  assert.equal(drop({ kind: "drop", minutes: 1, bps: 1001 }), null);
});

test("adjacent rolling volume windows exclude the left endpoint and include the right", () => {
  const { send } = feed();
  const rule = { kind: "volumeRise", minutes: 60, bps: 5000 } as const;
  send(1, "buy", { mist: "99999999999" });
  send(60 * minute + 1, "sell", { mist: full });
  assert.equal(send(120 * minute, "buy", { mist: "1499999999" })(rule), null);
  const crossing = send(120 * minute + 1, "buy", { mist: "1" });
  assert.equal(crossing(rule)?.reason, "Volume 60m vs prior window · 1 → 1.5 SUI");
  assert.equal(crossing({ ...rule, bps: 5001 }), null);
  assert.equal(send(120 * minute + 1, "buy", { mist: "1" })(rule), null);
});

test("gaps discard partial history and never treat an empty prior window as growth", () => {
  const { send, reset } = feed();
  const rule: Condition = { kind: "volumeRise", minutes: 1, bps: 100 };
  send(1, "buy", { price: "1", mist: "1" });
  reset(minute);
  assert.equal(send(1, "buy", { mist: "1" })({ kind: "everyTrade" }), null);
  const cold = send(minute + 1, "buy", { price: "2", mist: full });
  assert.equal(cold({ kind: "rise", minutes: 1, bps: 1000 }), null);
  assert.equal(cold(rule), null);
  assert.equal(send(minute * 2, "buy", { mist: "2000000000" })(rule), null);
  assert.equal(send(minute * 3, "buy", { mist: "0" })(rule), null);
  assert.equal(send(minute * 4, "buy", { mist: "5000000000" })(rule), null);
});

test("missing wallet or malformed amounts never manufacture qualifying opening activity", () => {
  const { send } = feed();
  const rule = { kind: "buyers", minutes: 1, count: 1, minSui: "0" } as const;
  send(1, "open");
  send(2, "buy", { mist: full });
  assert.equal(send(3, "buy", { wallet: "alice", mist: full })(rule), null);
  send(4, "sell", { mist: "-1" });
  assert.equal(
    send(5, "buy", { wallet: "bob", mist: full })({ kind: "volume", minutes: 1, minSui: "2" }),
    null,
  );
});

test("warm rolling conditions survive compaction but cold markets and missing reserves fail closed", () => {
  const { send } = feed();
  const rule = { kind: "rise", minutes: 60, bps: 1000 } as const;
  for (let i = 0; i < 300; i++) {
    send(1 + i * minute, "buy", { price: "10" });
  }
  assert.ok(send(1 + 300 * minute, "buy", { price: "11" })(rule));
  send(1 + 301 * minute, "sell", { mist: "1" });
  send(1 + 302 * minute, "buy", { price: "12" });
  assert.equal(send(1 + 361 * minute, "buy", { price: "14" })(rule), null);
  assert.equal(send(1 + 482 * minute, "buy", { price: "16" })(rule), null);
});

test("resolving a creator late cannot produce a second distinct opening notification", () => {
  const { send } = feed();
  const rule = { kind: "buyers", minutes: 1, minSui: "1", count: 1 } as const;
  send(1, "open");
  const early = send(2, "buy", { wallet: "alice", mist: full })(rule);
  assert.ok(early);
  const corrected = send(3, "buy", { wallet: "bob", mist: full, creator: "alice" })(rule);
  assert.equal(corrected?.key, early.key);
});

test("an already eligible limit can start on the first observation after paper approval", () => {
  const { observe } = createMatcher();
  const prior: MarketEvent = {
    id: "tx:1",
    at: 1,
    checkpoint: 1,
    venue: "blast",
    launchId: "market",
    symbol: "TEST",
    kind: "buy",
    price: "1",
  };
  const above = { kind: "above", price: "1" } as const;
  const below = { kind: "below", price: "1" } as const;
  observe(prior);
  const event = { ...prior, id: "tx:2", at: 2, checkpoint: 2 };
  const notify = observe(event);
  assert.equal(notify(above), null);
  assert.equal(notify(below), null);
  assert.ok(evaluatePaperPrice(event, above));
  assert.ok(evaluatePaperPrice(event, below));
  assert.equal(evaluatePaperPrice({ ...event, price: "1.000000000000000001" }, below), null);
  assert.equal(evaluatePaperPrice({ ...event, price: "0.999999999999999999" }, above), null);
  assert.equal(evaluatePaperPrice({ ...event, price: undefined }, above), null);
  assert.equal(evaluatePaperPrice({ ...event, price: "0" }, below), null);
  assert.equal(evaluatePaperPrice(event, { kind: "timer" }), null);
});
