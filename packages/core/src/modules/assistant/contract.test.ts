import assert from "node:assert/strict";
import test from "node:test";

import { chatBlockSchema, chatEventSchema, chatRequestSchema, keyStateSchema, settingsChangeSchema, settingsSchema } from "./contract.ts";

const turn = "0b5e7f0e-3c1a-4c55-9c55-0a4b1f0f7d11";
const coin = { network: "sui:mainnet", id: "0x2::sui::SUI" };
const ask = { turn, conversation: null, text: "Is this one safe?", context: { page: "coin", coin }, via: "text" };

test("a question carries the coin on screen and nothing the agent did not ask for", () => {
  assert.equal(chatRequestSchema.safeParse(ask).success, true);
  assert.equal(chatRequestSchema.safeParse({ ...ask, text: "   " }).success, false);
  assert.equal(chatRequestSchema.safeParse({ ...ask, account: "someone else" }).success, false);
  assert.equal(chatRequestSchema.safeParse({ ...ask, context: { page: "coin", balance: "12" } }).success, false);
});

test("an open tab reads an event with a field added later, and refuses a kind it cannot draw", () => {
  const event = chatEventSchema.parse({ kind: "text", delta: "Up 12%", later: true });
  assert.deepEqual(event, { kind: "text", delta: "Up 12%" });
  assert.equal(chatEventSchema.safeParse({ kind: "dance" }).success, false);
});

test("a table with a hole in a row is refused, and an unknown figure is null", () => {
  const table = {
    kind: "table", title: "Top coins", columns: ["Market cap", "24h"], gaps: [],
    rows: [{ n: 1, label: "NOGAS", cells: [{ kind: "usd", value: null }, { kind: "change", bps: -40 }] }],
  };
  assert.equal(chatBlockSchema.safeParse(table).success, true);
  assert.equal(chatBlockSchema.safeParse({ ...table, columns: ["Market cap"] }).success, false);
});

test("a proposed trade drops anything that could be signed", () => {
  const block = chatBlockSchema.parse({
    kind: "trade", n: 1, side: "buy", amount: { kind: "exact", value: "5", coin, symbol: "SUI" }, bytes: "AAAC", minimum: "1",
  });
  assert.deepEqual(Object.keys(block).sort(), ["amount", "kind", "n", "side"]);
});

test("a saved key never comes back", () => {
  const state = keyStateSchema.parse({ provider: "openai", addedAt: 1, working: true, key: "sk-secret", last4: "cret" });
  assert.deepEqual(state, { provider: "openai", addedAt: 1, working: true });
});

test("a settings change holds only settings", () => {
  assert.deepEqual(settingsChangeSchema.parse({ tone: "beginner" }), { tone: "beginner" });
  assert.equal(settingsChangeSchema.safeParse({ credits: "100" }).success, false);
  assert.equal(settingsChangeSchema.safeParse({ spoken: "always" }).success, false);
});

test("an old tab reads a newer choice of spoken replies as off", () => {
  const settings = { name: null, tone: "concise", buttons: true, slippageBps: null, model: null };
  assert.equal(settingsSchema.parse({ ...settings, spoken: "always" }).spoken, "off");
  assert.equal(settingsSchema.parse({ ...settings, spoken: "whenISpeak" }).spoken, "whenISpeak");
});
