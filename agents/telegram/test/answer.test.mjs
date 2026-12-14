import assert from "node:assert/strict";
import test from "node:test";
import { provider } from "./stream-fixture.mjs";
import { runtime } from "./runtime.mjs";

const evidence = "Latest Blast launches: CAT, DOG";
const noop = async () => {};
const ask = (client, id, question = "Explain slippage", draft = noop, grant = "one") =>
  client.answer(grant, id, question, evidence, draft, "haiku");

test(
  "actual DO streams a safe draft before upstream completion and settles one receipt",
  { timeout: 12_000 },
  async (t) => {
    const paused = Promise.withResolvers();
    const initial = Promise.withResolvers();
    const { client, calls, events } = await runtime(t, (body) =>
      provider(body, { barrier: paused.promise }),
    );
    const drafts = [];
    const response = ask(client, 1, "Explain slippage", async (text) => {
      drafts.push(text);
      initial.resolve();
    });
    try {
      await Promise.race([initial.promise, response.then(() => assert.fail("buffered"))]);
      assert.deepEqual(drafts, ["Slippage is a price difference."]);
    } finally {
      paused.resolve();
    }
    assert.deepEqual(await response, {
      text: "Slippage is a price difference. Preview quotes can change.",
      usage: { id: "gen-1", tokens: 400, cost: 0.00006 },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
    const { body } = calls[0];
    assert.equal(body.model, "anthropic/claude-haiku-5.5");
    assert.equal(body.stream, true);
    assert.equal(body.max_tokens, 512);
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 3000);
    assert.equal(body.provider.allow_fallbacks, false);
    assert.deepEqual(body.provider.max_price, { prompt: 0.1, completion: 0.5, request: 0 });
    assert.equal(JSON.parse(events[0].body).command.kind, "answer");
    await assert.rejects(ask(client, 1));
    await assert.rejects(client.plan("one", 1, "Show launches", "haiku"));
    assert.equal(calls.length, 1);
  },
);

test("topic memory survives restart, isolates grants, forgets and cannot revive after revoke", async (t) => {
  const { client, calls, restart } = await runtime(t, (body) => provider(body));
  const history = () => JSON.parse(calls.at(-1).body.messages[1].content).previousTopics;
  await ask(
    client,
    1,
    "Can you explain how slippage changes the final quote on a private-example launch?",
  );
  assert.equal(calls.length, 1);
  await restart();
  await client.answer("one", 2, "What about that?", evidence, noop, "deepseek");
  assert.equal(calls.at(-1).body.model, "deepseek/deepseek-v4.1-flash-1017");
  assert.deepEqual(history(), [["slippage", "preview", "quote"]]);
  assert.ok(!JSON.stringify(calls.at(-1)).includes("private-example"));
  await ask(client, 2, "Hello", noop, "two");
  assert.deepEqual(history(), []);
  assert.equal(await client.focus("one", null), true);
  await ask(client, 3);
  assert.deepEqual(history(), []);
  assert.equal(await client.revoke("one"), true);
  await restart();
  await assert.rejects(ask(client, 4));
  assert.equal(calls.length, 4);
});

test("known declines release only unbilled calls, unsafe answers retain receipts and ambiguous calls throw", async (t) => {
  const scenarios = [
    () => new Response(null, { status: 402 }),
    (body) => provider(body, { first: "I executed a buy.", second: "" }),
    (body) => provider(body, { first: "CAT costs 9 SUI.", second: "" }),
    (body) => provider(body, { first: "Visit evil.invalid.", second: "" }),
    (body) => provider(body, { first: "MOON is live.", second: "" }),
    (body) => provider(body, { incomplete: true }),
    (body) => provider(body, { total: 4097 }),
    (body) => provider(body, { output: 513 }),
    (body) => provider(body, { cost: 0.003 }),
    () => new Response(null, { status: 503 }),
  ];
  const { client, calls } = await runtime(t, (body) => scenarios.shift()(body));
  assert.deepEqual(await ask(client, 10, "my seed phrase"), { text: null, usage: null });
  assert.equal(calls.length, 0);
  assert.deepEqual(await ask(client, 11), { text: null, usage: null });
  const drafts = [];
  for (let id = 12; id <= 15; id++) {
    const reply = await ask(client, id, "Hello", async (text) => drafts.push(text));
    assert.equal(reply.text, null);
    assert.equal(reply.usage.tokens, 400);
  }
  assert.deepEqual(drafts, []);
  for (let id = 16; id <= 20; id++) await assert.rejects(ask(client, id), /UNKNOWN_AGENT_ANSWER/);
  assert.equal(calls.length, 10);
});

test(
  "revoking mid-stream suppresses later drafts and the answer without losing billing",
  { timeout: 12_000 },
  async (t) => {
    const paused = Promise.withResolvers();
    const initial = Promise.withResolvers();
    const { client } = await runtime(t, (body) => provider(body, { barrier: paused.promise }));
    const drafts = [];
    const response = ask(client, 1, "Explain slippage", async (text) => {
      drafts.push(text);
      initial.resolve();
    });
    try {
      await Promise.race([initial.promise, response.then(() => assert.fail("buffered"))]);
      assert.equal(await client.revoke("one"), true);
    } finally {
      paused.resolve();
    }
    assert.deepEqual(await response, {
      text: null,
      usage: { id: "gen-1", tokens: 400, cost: 0.00006 },
    });
    assert.equal(drafts.length, 1);
  },
);

test("input byte limit, numeric evidence and draft errors preserve settlement", async (t) => {
  const { client, calls } = await runtime(t, (body) =>
    provider(body, { first: "CAT on Blast.", second: " Checkpoint: 100." }),
  );
  const send = (evidence) =>
    client.answer(
      "one",
      evidence.length,
      "What about CAT?",
      evidence,
      async () => {
        throw new Error("Telegram is temporarily unavailable");
      },
      "deepseek",
    );
  assert.deepEqual(await send("界".repeat(900)), { text: null, usage: null });
  assert.equal(calls.length, 0);
  assert.equal(
    (await send("CAT on Blast. Checkpoint: 100.")).text,
    "CAT on Blast. Checkpoint: 100.",
  );
  const unmatched = await send("CAT on Blast. Checkpoint: 1100.");
  assert.equal(unmatched.text, null);
  assert.ok(unmatched.usage);
});

test(
  "one generation per grant, independent peers, and a mid-turn forget preserves billing",
  { timeout: 12000 },
  async (t) => {
    const paused = Promise.withResolvers();
    const first = Promise.withResolvers();
    const { client, calls } = await runtime(t, (body) =>
      provider(body, { barrier: paused.promise }),
    );
    const reply = ask(client, 1, "Explain slippage", async () => first.resolve());
    try {
      await Promise.race([
        first.promise,
        reply.then(() => assert.fail("no draft before completion")),
      ]);
      assert.deepEqual(await ask(client, 2), { text: null, usage: null });
      assert.deepEqual(await client.plan("one", 3, "show latest launches", "haiku"), {
        candidate: null,
        lastCoin: null,
        usage: null,
      });
      assert.equal(
        (await client.plan("peer", 3, "show latest launches", "haiku")).candidate.kind,
        "launches",
      );
      assert.equal(calls.length, 2);
      assert.equal(await client.focus("one", null), true);
    } finally {
      paused.resolve();
    }
    const receipt = await reply;
    assert.equal(receipt.text, null);
    assert.equal(receipt.usage.tokens, 400);
    const next = await ask(client, 4);
    assert.ok(next.text);
    assert.deepEqual(JSON.parse(calls.at(-1).body.messages[1].content).previousTopics, []);
  },
);
