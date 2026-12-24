import assert from "node:assert/strict";
import test from "node:test";

import type { DeliveryAccess } from "../trial-store.ts";
import { createDelivery } from "./delivery.ts";
import type { SignalJob } from "./types.ts";

function fixture(count: number, states: DeliveryAccess[]) {
  const job: SignalJob = {
    id: "job",
    leaseId: "lease",
    event: null,
    dueAt: Date.now(),
    tick: 1,
    reason: "Scheduled paper action",
    link: {
      accountId: "account",
      grantId: "grant",
      telegramId: "42",
      address: "0x" + "1".repeat(64),
      linkedAtMs: 1,
    },
    rule: {
      id: "rule",
      createdAt: 1,
      state: "active",
      scope: { venues: ["blast"], launchId: "0x" + "2".repeat(64), symbol: "CAT" },
      condition: { kind: "timer" },
      action: {
        kind: "paperBuy",
        amount: "1",
        slippageBps: 100,
        count,
        intervalMinutes: count > 1 ? 5 : 0,
      },
    },
  };
  const events: string[] = [];
  const delivery = createDelivery({
    access: { deliveryAccess: async () => states.shift() ?? "ready" },
    store: {
      claim: async () => [job],
      current: async () => true,
      defer: async (j) => {
        events.push("deferred " + j.tick);
        return true;
      },
      finish: async (j, summary) => {
        events.push(summary.includes("access expired") ? "expired" : "finished " + j.tick);
        return true;
      },
    },
    paper: async () => {
      events.push("quote");
      return { text: "ok", skipped: false };
    },
    send: async () => {
      events.push("sent");
    },
  });
  return { events, drain: delivery.drain };
}

test("a pending hold neither completes a one-shot nor advances DCA", async () => {
  for (const count of [1, 3]) {
    const { events, drain } = fixture(count, ["held"]);
    await drain();
    assert.deepEqual(events, ["deferred 1"]);
    await drain();
    assert.deepEqual(events, ["deferred 1", "quote", "finished 1", "sent"]);
  }
});

test("a reservation made during a quote defers the job until a fresh quote", async () => {
  const { events, drain } = fixture(2, ["ready", "held"]);
  await drain();
  assert.deepEqual(events, ["quote", "deferred 1"]);
  await drain();
  assert.deepEqual(events, ["quote", "deferred 1", "quote", "finished 1", "sent"]);
});

test("access loss closes the job and blocks sending, including after a quote", async () => {
  for (const states of [["denied"], ["ready", "denied"]] as DeliveryAccess[][]) {
    const { events, drain } = fixture(1, states);
    await drain();
    assert.equal(events.at(-1), "expired");
    assert.ok(!events.includes("sent"));
  }
});

test("a later hold cannot suppress a committed receipt, but revocation can", async () => {
  for (const state of ["held", "denied"] as const) {
    const { events, drain } = fixture(1, ["ready", "ready", state]);
    await drain();
    assert.equal(events.includes("sent"), state === "held");
  }
});
