import assert from "node:assert/strict";
import test from "node:test";

import type { ChatEvent, ChatRequest } from "@blast/core/modules/assistant/contract.ts";

import { answering, askedAgain, EMPTY_CHAT, nextChat, type Chat } from "./chat-state.ts";

const conversation = "6d0b3f52-64d0-4f3c-8a0b-1a9d0c5b7e22";
const request = (turn: string): ChatRequest => ({ turn, conversation: null, text: "Is JOEY safe?", context: { page: "home" }, via: "text" });
const ask = (chat: Chat, turn: string, again?: string) => nextChat(chat, { kind: "ask", request: request(turn), at: 0, again });
const event = (chat: Chat, turn: string, ...events: readonly ChatEvent[]) =>
  events.reduce((now, one) => nextChat(now, { kind: "event", turn, event: one }), chat);
const words = (text: string): ChatEvent => ({ kind: "answer", parts: [{ kind: "words", text }] });

test("an answer grows, takes words back, and ends", () => {
  const written = event(ask(EMPTY_CHAT, "a"), "a", { kind: "started", conversation }, words("Up a lot. Nobody sold."));
  assert.equal(written.conversation, conversation);
  const shorter = event(written, "a", words("Up a lot."));
  assert.deepEqual(shorter.turns[0]?.parts, [{ kind: "words", text: "Up a lot." }]);
  const done = event(shorter, "a", { kind: "done", at: 1, usedUsd: null, spoken: false });
  assert.equal(answering(done), null);
  assert.equal(done.turns[0]?.parts.length, 1);
});

test("what arrives after Stop changes nothing, and what was written stays", () => {
  const stopped = nextChat(event(ask(EMPTY_CHAT, "a"), "a", words("Up a lot.")), { kind: "stop", turn: "a" });
  assert.equal(event(stopped, "a", words("Something else.")), stopped);
  assert.deepEqual(stopped.turns[0]?.parts, [{ kind: "words", text: "Up a lot." }]);
});

test("a failed answer leaves nothing standing, and asking again takes its place", () => {
  const lost = nextChat(event(ask(EMPTY_CHAT, "a"), "a", words("Up a lot.")), { kind: "fail", turn: "a", failure: { why: "lost" } });
  assert.deepEqual(lost.turns[0]?.parts, []);
  assert.deepEqual(ask(lost, "b", "a").turns.map(({ request: { turn } }) => turn), ["b"]);
});

test("a broken line asks for the same turn, so it is paid once; a refused one is a new turn", () => {
  const turn = ask(EMPTY_CHAT, "a").turns[0]!;
  assert.equal(askedAgain({ ...turn, failure: { why: "lost" } }, () => "b").turn, "a");
  assert.equal(askedAgain({ ...turn, failure: { why: "busy" } }, () => "b").turn, "b");
});

test("a second question waits until the first is answered", () => {
  const first = ask(EMPTY_CHAT, "a");
  assert.equal(ask(first, "b"), first);
});
