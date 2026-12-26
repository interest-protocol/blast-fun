import assert from "node:assert/strict";
import test from "node:test";
import { createLocalAgent } from "./local-smoke.mjs";
import { provider } from "./stream-fixture.mjs";

const fields = { mode: "haiku", key: "test-fixture", allowPaid: "yes" };
const capped = { limit: 1, limit_reset: null, limit_remaining: 1 };

test("offline mode has zero external calls, and model modes require opt-in plus a nonrenewing key", async () => {
  let calls = 0;
  const noNetwork = async () => {
    calls++;
    throw new Error("unexpected call");
  };
  const offline = await createLocalAgent({ mode: "access" }, noNetwork);
  try {
    assert.equal((await offline.probe()).calls, 0);
  } finally {
    await offline.close();
  }
  await assert.rejects(createLocalAgent({ ...fields, allowPaid: "" }, noNetwork));
  await assert.rejects(createLocalAgent({ ...fields, key: "" }, noNetwork));
  await assert.rejects(createLocalAgent({ ...fields, mode: "unknown" }, noNetwork));
  assert.equal(calls, 0);
  for (const record of [{ limit: null }, { limit_reset: "monthly" }, { limit_remaining: 0.0001 }]) {
    await assert.rejects(
      createLocalAgent(fields, async (url, init) => {
        assert.equal(url, "https://openrouter.ai/api/v1/key");
        assert.equal(init.method, "GET");
        return Response.json({ data: { ...capped, ...record } });
      }),
      /nonrenewing/,
    );
  }
});

for (const mode of ["haiku", "deepseek"]) {
  test(
    mode + " loopback uses the real worker and limits synthetic traffic to one plan and one answer",
    async () => {
      const calls = [];
      const local = await createLocalAgent({ ...fields, mode }, async (url, init) => {
        assert.equal(init.redirect, "error");
        assert.equal(init.headers.authorization, "Bearer " + fields.key);
        if (init.method === "GET") return Response.json({ data: capped });
        assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
        assert.ok(!init.body.includes(fields.key));
        const body = JSON.parse(init.body);
        calls.push(body);
        assert.equal(
          body.model,
          mode === "haiku" ? "anthropic/claude-haiku-5.5" : "deepseek/deepseek-v4.1-flash-1017",
        );
        assert.deepEqual(body.provider, {
          allow_fallbacks: false,
          require_parameters: true,
          data_collection: "deny",
          max_price: { prompt: 0.1, completion: 0.5, request: 0 },
        });
        assert.deepEqual(body.reasoning, { effort: "none" });
        if (body.stream) return provider(body, { id: "gen-stream" });
        assert.equal(body.temperature, mode === "haiku" ? undefined : 0);
        assert.equal(body.response_format.type, "json_schema");
        assert.equal(body.response_format.json_schema.strict, true);
        return Response.json({
          model: body.model,
          id: "gen-plan",
          usage: { total_tokens: 500, cost: 0.00006 },
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify({ kind: "launches", query: "", amount: "" }),
              },
            },
          ],
        });
      });
      try {
        assert.deepEqual(await local.probe(), { mode, calls: 2, tokens: 900, costUsd: 0.00012 });
        assert.equal(
          (await local.agent.plan("another", 9, "show latest launches", mode)).usage,
          null,
        );
        assert.equal(calls.length, 2);
      } finally {
        await local.close();
      }
    },
  );
}
