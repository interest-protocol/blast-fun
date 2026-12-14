import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant } from "./assistant.ts";
import { createDesk } from "./desk.ts";
import type { Access } from "./trial-store.ts";

const link = { accountId: "a", address: "0x" + "1".repeat(64), grantId: "grant", telegramId: "42", linkedAtMs: 1 };
const matches = ["2", "3"].map(n => ({
  launchId: "0x" + n.repeat(64), symbol: "CAT", coinType: "0x" + n.repeat(64) + "::cat::CAT",
}));

function fixture(connected = true) {
  let plan: Access = { plan: "eligible", untilMs: null, remaining: 0 };
  const events: string[] = [];
  const assistant = createAssistant(connected ? { OPENROUTER_API_KEY: "test-key" } : {}, async () => {
    events.push("model");
    const content = JSON.stringify({ kind: "buy", query: "CAT", amount: "1" });
    return Response.json({ model: "anthropic/claude-haiku-5.5", id: "gen-test", usage: { total_tokens: 500, cost: 0.00006 },
      choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
  });
  const denied = async (): Promise<never> => { throw new Error("unexpected access"); };
  const desk = createDesk({
    assistant,
    access: {
      status: async () => plan,
      activate: async () => {
        events.push("activate");
        plan = { plan: "trial", remaining: 100_000, untilMs: null };
        return plan;
      },
      reserve: async () => {
        events.push("reserve");
        if (!plan.remaining) return null;
        plan = { ...plan, remaining: 0 };
        return { id: "request", model: "haiku" };
      },
      settle: async (id, receipt) => { events.push([id, receipt.tokens, receipt.cost].join("/")); },
      choose: denied, release: denied,
      canUse: denied,
      deliveryAccess: denied,
    },
    alerts: async (_, enabled) => { events.push("alerts " + enabled); return !!enabled; },
    balance: denied,
    catalog: { latest: async () => matches, find: async () => matches },
    market: { read: denied, quote: () => { throw new Error("unexpected quote"); } },
  });
  const ask = (text: string, callback = false, sender = "42") => desk({ text, callback, sender, link, messageId: 1 });
  return { ask, events };
}

test("a missing provider or mismatched chat never activates a trial", async () => {
  const { ask, events } = fixture(false);
  assert.match((await ask("trial", true)).text, /No trial started/);
  assert.deepEqual(events, []);
  const connected = fixture();
  await connected.ask("trial", true, "43");
  await connected.ask("trial");
  assert.deepEqual(connected.events, []);
});

test("only external requests consume quota, duplicate symbols need a choice, and mute survives expiry", async () => {
  const { ask, events } = fixture();
  await ask("trial", true);
  await ask("private key");
  await ask("/launches");
  assert.deepEqual(events, ["activate"]);
  const card = await ask("buy 1 SUI of CAT");
  assert.match(card.text, /Several launches/);
  assert.notEqual(card.buttons?.[0][0].data, card.buttons?.[1][0].data);
  assert.deepEqual(events, ["activate", "reserve", "model", "request/500/0.00006"]);
  assert.match((await ask("notify", true)).text, /access paused/);
  assert.match((await ask("buy 1 SUI of CAT")).text, /access paused/);
  assert.match((await ask("mute", true)).text, /alerts off/);
  assert.deepEqual(events, ["activate", "reserve", "model", "request/500/0.00006", "alerts false"]);
});
