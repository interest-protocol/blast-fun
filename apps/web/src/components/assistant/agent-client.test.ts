import assert from "node:assert/strict";
import test from "node:test";

import type { ChatEvent, ChatRequest } from "@blast/core/modules/assistant/contract.ts";

import { askAgent, CHAT_PATH } from "./agent-client.ts";

const request: ChatRequest = {
  turn: "0b5e7f0e-3c1a-4c55-9c55-0a4b1f0f7d11", conversation: null, text: "Is JOEY safe?", context: { page: "home" }, via: "text",
};
const answer: ChatEvent = { kind: "answer", parts: [{ kind: "words", text: "Größe 🚀" }] };
const done: ChatEvent = { kind: "done", at: 1, usedUsd: null, spoken: false };
const line = (event: object) => `data: ${JSON.stringify(event)}\n\n`;

/** A stream that hands over `chunks`, then ends or stays open. */
function stream(chunks: readonly Uint8Array[], open = false) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!open) controller.close();
    },
  });
}
const bytes = (text: string) => new TextEncoder().encode(text);

async function run(response: () => Response, options: { signal?: AbortSignal; silenceMs?: number } = {}) {
  const events: ChatEvent[] = [];
  const calls: { url: string; init?: RequestInit }[] = [];
  const failure = await askAgent(request, {
    onEvent: (event) => events.push(event),
    getAccessToken: async () => "token",
    signal: options.signal ?? new AbortController().signal,
    silenceMs: options.silenceMs,
    fetcher: async (url, init) => {
      calls.push({ url: String(url), init });
      const { body, status } = response();
      // As the browser does: aborting the request breaks its body.
      return new Response(body?.pipeThrough(new TransformStream(), { signal: init?.signal ?? undefined }) ?? null, { status });
    },
  });
  return { failure, events, calls };
}

test("events arrive whole however the network cuts them, and a newer kind is skipped", async () => {
  const all = bytes(": still here\n\n" + line(answer) + line({ kind: "map" }) + line(done) + line(answer));
  const cut = Array.from(all, (byte) => Uint8Array.of(byte));
  const { failure, events, calls } = await run(() => new Response(stream(cut)));
  assert.equal(failure, null);
  assert.deepEqual(events, [answer, done]);
  assert.equal(calls[0]?.url, CHAT_PATH);
  assert.equal(new Headers(calls[0]?.init?.headers).get("authorization"), "Bearer token");
});

test("a stream that ends early or goes silent is a lost line, and one that cannot be read is no answer", async () => {
  assert.deepEqual((await run(() => new Response(stream([bytes(line(answer))])))).failure, { why: "lost" });
  assert.deepEqual((await run(() => new Response(stream([bytes(line({ kind: "answer", parts: "?" }))], true)))).failure, { why: "unavailable" });
  assert.deepEqual((await run(() => new Response(stream([bytes(line(answer))], true)), { silenceMs: 20 })).failure, { why: "lost" });
});

test("Stop closes the stream", async () => {
  const stop = new AbortController();
  const asked = run(() => new Response(stream([bytes(line(answer))], true)), { signal: stop.signal });
  setTimeout(() => stop.abort(), 10);
  assert.deepEqual((await asked).failure, { why: "lost" });
});

test("a refusal says why", async () => {
  const refused = (status: number, body: object | null) => run(() => new Response(body && JSON.stringify(body), { status }));
  assert.deepEqual((await refused(403, { kind: "notAdmitted" })).failure, { why: "notAdmitted" });
  assert.deepEqual((await refused(429, { kind: "busy" })).failure, { why: "busy" });
  assert.deepEqual((await refused(401, null)).failure, { why: "signIn" });
  assert.deepEqual((await refused(404, { error: "x" })).failure, { why: "unavailable" });
});
