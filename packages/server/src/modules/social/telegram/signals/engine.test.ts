import assert from "node:assert/strict";
import test from "node:test";
import { createSignalEngine } from "./engine.ts";
import type { MarketEvent, Subscription, Action, Condition } from "./types.ts";

const launchId = "0x" + "1".repeat(64);
const wallet = "0x" + "2".repeat(64);
const at = Date.now();
const event: MarketEvent = {
  id: "e1",
  at,
  checkpoint: 1,
  launchId,
  venue: "blast",
  kind: "buy",
  symbol: "CAT",
  wallet,
  mist: "1000000000",
  price: "1",
};
const buy: Action = {
  kind: "paperBuy",
  amount: "1",
  slippageBps: 100,
  count: 1,
  intervalMinutes: 0,
};
function sub(
  id: number,
  condition: Condition = { kind: "everyTrade" },
  action: Action = { kind: "notify" },
): Subscription {
  const key = String(id);
  return {
    link: {
      accountId: key,
      telegramId: key,
      grantId: key,
      address: wallet,
      linkedAtMs: 1,
    },
    rule: {
      id: key,
      createdAt: 1,
      state: "active",
      condition,
      action,
      scope: { venues: ["blast"], launchId },
    },
  };
}
function batch(checkpoint: number, events: Partial<MarketEvent>[] = [], gap = false) {
  return {
    at,
    checkpoint,
    complete: true,
    gap,
    events: events.map((data) => ({ ...event, ...data, checkpoint })),
  };
}
function setup(subscriptions: Subscription[]) {
  const calls = {
    reads: 0,
    grants: [] as string[],
    fail: false,
    inFlight: 0,
    peak: 0,
  };
  const engine = createSignalEngine({
    smart: new Set([wallet]),
    access: {
      deliveryAccess: async (link) =>
        link.telegramId === "expired" ? "denied" : link.telegramId === "held" ? "held" : "ready",
    },
    store: {
      subscriptions: async () => {
        calls.reads++;
        return subscriptions;
      },
      enqueue: async ({ rule }) => {
        if (calls.fail) throw new Error("Temporary database failure");
        calls.peak = Math.max(calls.peak, ++calls.inFlight);
        await Promise.resolve();
        calls.grants.push(rule.id);
        calls.inFlight--;
        return true;
      },
    },
  });
  return { ...engine, calls };
}

test("50 matching chats receive one job each, excluding foreign scopes and expired access", async () => {
  const other = sub(51);
  other.rule.scope.launchId = wallet;
  const expired = sub(52);
  expired.link = { ...expired.link, telegramId: "expired" };
  const { accept, calls } = setup([
    ...Array.from({ length: 50 }, (_, i) => sub(i)),
    other,
    expired,
  ]);
  await accept(batch(1, [event, event]));
  await accept(batch(1, [event]));
  await accept(batch(2, [event]));
  assert.equal(calls.reads, 1);
  assert.equal(calls.grants.length, 50);
  assert.equal(new Set(calls.grants).size, 50);
  assert.ok(calls.peak > 1 && calls.peak <= 8);
  assert.ok(!calls.grants.includes("51") && !calls.grants.includes("52"));
});
test("a temporary hold preserves matching events for later delivery", async () => {
  const held = sub(1);
  held.link = { ...held.link, telegramId: "held" };
  const { accept, calls } = setup([held]);
  await accept(batch(1, [event]));
  assert.deepEqual(calls.grants, ["1"]);
});

test("no paper trigger on gaps or incomplete batches, reset first-ten-minute totals", async () => {
  const { accept, calls, healthy } = setup([
    sub(1, { kind: "volume", minutes: 10, minSui: "1" }),
    sub(2, { kind: "smartBuy" }, buy),
  ]);
  await accept(batch(1, [{ kind: "open", id: "open" }]));
  await accept(batch(2, [event]));
  assert.equal(healthy(), true);
  await accept(batch(4, [{ id: "gap" }]));
  assert.equal(healthy(), false);
  await accept({ ...batch(5, [{ id: "partial" }]), complete: false });
  await accept(batch(6, [{ id: "other", wallet: launchId, smart: true }]));
  assert.deepEqual(calls.grants, ["2"]);
});

test("retry keeps a first-window crossing after a write error, and paper takes priority over an alert burst", async () => {
  const plan = sub(2, { kind: "volume", minutes: 10, minSui: "1" }, buy);
  plan.link = sub(1).link;
  const { accept, calls } = setup([sub(1), plan]);
  await accept(batch(1, [{ kind: "open", id: "open", mist: undefined }]));
  const frame = batch(
    2,
    Array.from({ length: 55 }, (_, i) => ({ id: "trade" + i })),
  );
  calls.fail = true;
  await assert.rejects(accept(frame));
  calls.fail = false;
  await accept(frame);
  assert.equal(calls.grants[0], "2");
  assert.equal(calls.grants.length, 51);
});

test("a pending write cannot rewind the matcher or start a paper plan after expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at });
  const { accept, calls, healthy } = setup([sub(1, { kind: "smartBuy" }, buy)]);
  await accept(batch(4));
  calls.fail = true;
  await assert.rejects(accept(batch(5, [event])));
  calls.fail = false;
  t.mock.timers.tick(15001);
  const next = { ...batch(6, [{ ...event, id: "fresh", at: Date.now() }]), at: Date.now() };
  await accept(next);
  assert.equal(healthy(), false);
  assert.deepEqual(calls.grants, []);
  await accept({ ...batch(7, [{ ...event, id: "eligible", at: Date.now() }]), at: Date.now() });
  assert.equal(healthy(), true);
  assert.deepEqual(calls.grants, ["1"]);
});

test("a retry can expire while checking eligibility, without losing the alert", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at });
  const plan = sub(2, { kind: "smartBuy" }, buy);
  const alert = sub(1);
  plan.link = alert.link;
  const writes: string[] = [];
  let first = true;
  const { accept } = createSignalEngine({
    smart: new Set([wallet]),
    access: {
      async deliveryAccess() {
        if (first) {
          first = false;
          throw new Error("temporarily unavailable");
        }
        t.mock.timers.tick(100);
        return "ready";
      },
    },
    store: {
      subscriptions: async () => [alert, plan],
      async enqueue({ rule }) {
        writes.push(rule.action.kind);
        return true;
      },
    },
  });
  await accept(batch(1));
  const match = batch(2, [event]);
  await assert.rejects(accept(match));
  t.mock.timers.tick(14950);
  await accept(match);
  assert.deepEqual(writes, ["notify"]);
});

test("only fresh trading notifications offer an explicit paper preview", async () => {
  const { createDelivery } = await import("./delivery.ts");
  const jobs = [
    { ...event, kind: "open" as const },
    event,
    { ...event, kind: "created" as const },
    { ...event, kind: "bonded" as const },
    { ...event, kind: "sell" as const, venue: "popular" as const },
    { ...event, at: Date.now() - 40_000 },
  ].map((entry, i) => ({
    ...sub(i + 1),
    id: String(i),
    event: entry,
    reason: "test",
    tick: 1,
    dueAt: Date.now(),
  }));
  const offered: string[] = [];
  const delivery = createDelivery({
    store: {
      claim: async () => jobs,
      current: async () => true,
      defer: async () => false,
      finish: async () => true,
    },
    access: { deliveryAccess: async () => "ready" },
    paper: async () => assert.fail(),
    async send(id, _, buttons) {
      if (buttons?.flat().some((button) => button.data.startsWith("t:buy:"))) offered.push(id);
    },
  });
  await delivery.drain();
  assert.deepEqual(offered.sort(), ["1", "2"]);
});
