import assert from "node:assert/strict";
import test from "node:test";

import { answerPartSchema, chatRequestSchema, keyStateSchema, readChatEvent, settingsChangeSchema, settingsSchema } from "./contract.ts";

const turn = "0b5e7f0e-3c1a-4c55-9c55-0a4b1f0f7d11";
const coin = { network: "sui:mainnet", id: "0x2::sui::SUI" };
const ask = { turn, conversation: null, text: "Is this one safe?", context: { page: "coin", coin }, via: "text" };

test("a question carries the coin on screen and nothing the agent did not ask for", () => {
  assert.equal(chatRequestSchema.safeParse(ask).success, true);
  assert.equal(chatRequestSchema.safeParse({ ...ask, text: "   " }).success, false);
  assert.equal(chatRequestSchema.safeParse({ ...ask, account: "someone else" }).success, false);
  assert.equal(chatRequestSchema.safeParse({ ...ask, context: { page: "coin", balance: "12" } }).success, false);
});

test("an open tab reads a newer event as far as it knows it", () => {
  const words = { kind: "words", text: "Up a lot today." };
  assert.deepEqual(readChatEvent({ kind: "answer", parts: [words, { kind: "map" }], later: true }), { kind: "answer", parts: [words] });
  assert.deepEqual(readChatEvent({ kind: "doing", doing: { what: "dancing" } }), { kind: "doing", doing: { what: "data" } });
  assert.deepEqual(readChatEvent({ kind: "failed", why: "tired" }), { kind: "failed", why: "unavailable" });
  assert.equal(readChatEvent({ kind: "map" }), null);
});

test("a warning that cannot be read fails the answer instead of going missing", () => {
  const note = { kind: "note", about: "warning" };
  assert.throws(() => readChatEvent({ kind: "answer", parts: [{ kind: "words", text: "Looks fine." }, note] }));
  assert.throws(() => readChatEvent({ kind: "answer", parts: [{ text: "Looks fine." }] }));
});

test("an answer brings no picture's address, and only a Sui wallet to open", () => {
  const facts = { kind: "facts", name: "JOEY", coin, facts: [{ name: "Market cap", value: "$4.2M" }] };
  assert.deepEqual(answerPartSchema.parse({ ...facts, icon: "https://example.com/a.png?holds=5" }), facts);
  assert.equal(answerPartSchema.parse({ ...facts, wallet: "../settings" })["wallet" as never], undefined);
});

test("a proposed trade drops anything that could be signed", () => {
  const part = answerPartSchema.parse({
    kind: "trade", side: "buy", coin, symbol: "SUI", amount: { kind: "open" }, bytes: "AAAC", minimum: "1",
  });
  assert.deepEqual(Object.keys(part).sort(), ["amount", "coin", "kind", "side", "symbol"]);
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
