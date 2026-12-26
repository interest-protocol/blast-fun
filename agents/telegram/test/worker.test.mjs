import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  createAgentClient,
  createRevocationClient,
} from "../../../packages/server/src/modules/social/telegram/agent-client.ts";
import { apiEnv, env, runtime, secret } from "./runtime.mjs";

const coin = "0x" + "a".repeat(64);

test("isolated focus survives restart, one model request per message, no replay after revoke", async (t) => {
  const { client, calls, events, restart } = await runtime(t);
  assert.equal(await client.ready(), true);
  const grant = "private-grant-for-one-chat";
  const text = "Buy it for 0.1 SUI";
  assert.equal(await client.focus(grant, coin), true);
  assert.equal(await client.launch(grant, coin), true);
  await restart();
  assert.equal(await client.launch(grant, coin), false);
  assert.equal((await client.plan(grant, 1, text, "haiku")).lastCoin, coin);
  await assert.rejects(client.plan(grant, 1, text, "haiku"));
  assert.equal((await client.plan("another", 1, text, "haiku")).lastCoin, null);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.deepEqual(JSON.parse(calls[0].body.messages[1].content), { text, hasLastCoin: true });
  assert.equal(JSON.stringify(calls).includes(coin), false);
  assert.equal(JSON.stringify(events).includes(grant), false);
  assert.equal(await client.focus(grant, null), true);
  assert.equal((await client.plan(grant, 2, text, "haiku")).lastCoin, null);
  assert.equal(await client.revoke(grant), true);
  await restart();
  await assert.rejects(client.plan(grant, 3, text, "haiku"));
  assert.equal(await client.focus(grant, coin), false);
  assert.equal(await client.launch(grant, "another"), false);
  assert.equal(calls.length, 3);
});

test("reject public SDK routes, forged requests, stale signatures and unknown tools before dispatch", async (t) => {
  const { post, calls, events, client } = await runtime(t);
  await client.focus("grant", coin);
  const init = events[0];
  const send = (options) => post(env.BLAST_AGENT_URL, options);
  assert.equal((await post("https://agent.example/agents/blast-assistant/test", init)).status, 404);
  assert.equal((await send({ ...init, body: init.body + " " })).status, 401);
  assert.equal((await send({ ...init, headers: {} })).status, 401);
  assert.equal((await send({ ...init, body: "x".repeat(5000) })).status, 400);
  const signed = (patch) => {
    const body = JSON.stringify({ ...JSON.parse(init.body), ...patch });
    const signature = createHmac("sha256", secret)
      .update("wake-v2/poller\n" + body)
      .digest("hex");
    return { ...init, body, headers: { ...init.headers, "x-blast-signature": signature } };
  };
  assert.equal((await send(signed({ at: Date.now() - 90_000 }))).status, 401);
  assert.equal((await send(signed({ command: { kind: "sign" } }))).status, 400);
  assert.equal(calls.length, 0);
});

test("no accidental downgrade to an unsigned or insecure endpoint", () => {
  assert.equal(createAgentClient({}), undefined);
  for (const invalid of [
    { BLAST_AGENT_SECRET: "bad" },
    { BLAST_AGENT_URL: "http://agent.example/v1/wake" },
  ]) {
    assert.throws(() => createAgentClient({ ...env, ...invalid }));
  }
});

test("every hosted call requires a service token and an independently signed body", async (t) => {
  for (const key of Object.keys(env)) {
    assert.throws(
      () => createAgentClient({ ...env, [key]: undefined }),
      /INVALID_AGENT_CONFIGURATION/,
    );
  }
  assert.throws(() => createAgentClient({ ...env, BLAST_AGENT_ACCESS_CLIENT_SECRET: secret }));
  const { client, post, events, calls, restart } = await runtime(t);
  assert.equal(await client.ready(), true);
  const init = { ...events[0], signal: undefined };
  assert.equal(init.redirect, "error");
  assert.equal(init.headers["cf-access-client-id"], env.BLAST_AGENT_ACCESS_CLIENT_ID);
  assert.equal(init.headers["cf-access-client-secret"], env.BLAST_AGENT_ACCESS_CLIENT_SECRET);
  assert.equal(init.body.includes(env.BLAST_AGENT_ACCESS_CLIENT_SECRET), false);
  assert.equal((await post(env.BLAST_AGENT_URL + "?trace=1", init)).status, 404);
  assert.equal(
    (
      await post(env.BLAST_AGENT_URL, {
        ...init,
        headers: { ...init.headers, "x-blast-signature": "f".repeat(64) },
      })
    ).status,
    401,
  );
  for (const aud of [null, "wrong-application"]) {
    await restart({ aud });
    assert.equal(
      (
        await post(env.BLAST_AGENT_URL, {
          ...init,
          headers: { ...init.headers, "cf-access-jwt-assertion": "fake" },
        })
      ).status,
      403,
    );
  }
  await restart({ key: "  " });
  assert.equal(await client.ready(), false);
  assert.deepEqual(await client.plan("one", 1, "Explain", "haiku"), {
    candidate: null,
    lastCoin: null,
    usage: null,
  });
  assert.equal(calls.length, 0);
});

test("out of order intent cannot borrow newer focus or initiate usage", async (t) => {
  const { client, post, events, calls } = await runtime(t);
  await client.focus("grant", coin);
  const init = events[0];
  const input = JSON.parse(init.body);
  const body = JSON.stringify({
    ...input,
    at: input.at - 100,
    event: "b".repeat(64),
    command: { kind: "plan", text: "Buy it", model: "haiku" },
  });
  const signature = createHmac("sha256", secret)
    .update("wake-v2/poller\n" + body)
    .digest("hex");
  const response = await post(env.BLAST_AGENT_URL, {
    ...init,
    body,
    headers: { ...init.headers, "x-blast-signature": signature },
  });
  assert.deepEqual(await response.json(), { candidate: null, lastCoin: null, usage: null });
  assert.equal(calls.length, 0);
});

test("hosted smoke pins the exact hostname and runs without Telegram, a database or real keys", async (t) => {
  const { smoke } = await import("./hosted-smoke.mjs");
  const { provider } = await import("./stream-fixture.mjs");
  const { post, calls, events } = await runtime(t, (body) =>
    provider(body, { id: "gen-smoke-answer" }),
  );
  const transport = (url, init) =>
    init.headers["cf-access-client-id"] ? post(url, init) : new Response(null, { status: 403 });
  await assert.rejects(smoke(env, ["unrelated.example", "access"], transport));
  await assert.rejects(smoke(env, ["agent.example", "all"], transport));
  assert.equal(events.length, 0);
  assert.deepEqual(await smoke(env, ["agent.example", "access"], transport), {
    mode: "access",
    calls: 0,
    tokens: 0,
    costUsd: 0,
  });
  assert.equal(calls.length, 0);
  assert.deepEqual(await smoke(env, ["agent.example", "deepseek"], transport), {
    mode: "deepseek",
    calls: 2,
    tokens: 900,
    costUsd: 0.00012,
  });
  assert.equal(calls.length, 2);
});

test("the API has only revoke and cannot inherit poller credentials", () => {
  assert.equal(createRevocationClient({}), undefined);
  assert.deepEqual(Object.keys(createRevocationClient(apiEnv)), ["revoke"]);
  for (const key of Object.keys(apiEnv)) {
    assert.throws(
      () => createRevocationClient({ ...apiEnv, [key]: undefined }),
      /INVALID_AGENT_CONFIGURATION/,
    );
  }
  for (const build of [createRevocationClient, createAgentClient]) {
    assert.throws(() => build({ ...apiEnv, ...env }), /INVALID_AGENT_CONFIGURATION/);
  }
  assert.throws(() => createAgentClient(apiEnv), /INVALID_AGENT_CONFIGURATION/);
  assert.throws(() => createRevocationClient(env), /INVALID_AGENT_CONFIGURATION/);
});

test("revoke-only signatures cannot reach any other command, even when valid", async (t) => {
  const { client, post, events, calls, restart } = await runtime(t);
  const api = createRevocationClient(apiEnv, post);
  const grant = "0f96c3fe-95d2-406c-85cc-c4b600f77995";
  assert.equal(await client.focus(grant, coin), true);
  const init = events[0];
  const actor = JSON.parse(init.body).actor;
  const signed = async (
    command,
    scope = "revoke",
    key = apiEnv.BLAST_AGENT_REVOKE_SECRET,
    domain = scope,
  ) => {
    const body = JSON.stringify({
      ...JSON.parse(init.body),
      event: "b".repeat(64),
      at: Date.now(),
      command,
    });
    const signature = createHmac("sha256", key)
      .update("wake-v2/" + domain + "\n" + body)
      .digest("hex");
    const headers = { "x-blast-scope": scope, "x-blast-signature": signature };
    return (await post(env.BLAST_AGENT_URL, { ...init, headers, body })).status;
  };
  for (const command of [
    { kind: "plan", text: "show latest launches", model: "haiku" },
    { kind: "answer", text: "Explain slippage", model: "haiku", evidence: "" },
    { kind: "ready" },
    { kind: "launch" },
    { kind: "focus", launch: null },
  ]) {
    assert.equal(await signed(command), 403);
  }
  assert.equal(await signed({ kind: "revoke" }, "poller"), 401);
  assert.equal(await signed({ kind: "revoke" }, "revoke", secret), 401);
  assert.equal(
    await signed({ kind: "revoke" }, "revoke", apiEnv.BLAST_AGENT_REVOKE_SECRET, "poller"),
    401,
  );
  assert.equal(await signed({ kind: "revoke" }, "unexpected"), 401);
  assert.equal(calls.length, 0);
  assert.equal((await client.plan(grant, 1, "show latest launches", "haiku")).lastCoin, coin);
  assert.equal(await api.revoke(grant), true);
  const revoke = events.at(-1);
  assert.equal(revoke.headers["x-blast-scope"], "revoke");
  assert.equal(revoke.headers["cf-access-client-id"], apiEnv.BLAST_AGENT_ACCESS_CLIENT_ID);
  assert.equal(JSON.parse(revoke.body).actor, actor);
  assert.ok(!JSON.stringify(events).includes(grant));
  await restart();
  assert.equal(await api.revoke(grant), true);
  await assert.rejects(client.plan(grant, 2, "show latest launches", "haiku"));
  assert.equal(calls.length, 1);
  assert.equal(await client.focus("later-grant", coin), true);
  assert.equal(await client.revoke("later-grant"), true);
});

test("the worker fails closed with missing or reused signing keys", async (t) => {
  const { client, post, calls, restart } = await runtime(t);
  const api = createRevocationClient(apiEnv, post);
  for (const revokeKey of ["", secret]) {
    await restart({ revokeKey });
    await assert.rejects(client.ready(), /AGENT_UNAVAILABLE/);
    await assert.rejects(api.revoke("grant"), /AGENT_UNAVAILABLE/);
  }
  assert.equal(calls.length, 0);
});

test("revoking a fresh grant needs no prior receipt and stays terminal after restart", async (t) => {
  const { client, post, calls, restart } = await runtime(t);
  const api = createRevocationClient(apiEnv, post);
  const grant = "unused-grant";
  assert.equal(await api.revoke(grant), true);
  assert.equal(await client.revoke(grant), true);
  await restart();
  assert.equal(await api.revoke(grant), true);
  assert.equal(await client.launch(grant, coin), false);
  assert.equal(await client.focus(grant, coin), false);
  await assert.rejects(client.plan(grant, 1, "show latest launches", "haiku"));
  assert.equal(calls.length, 0);
});

test("a lost revoke response can be retried without restoring context or bypassing auth", async (t) => {
  const { client, post, events, calls, restart } = await runtime(t);
  const grant = "lost-response-grant";
  assert.equal(await client.focus(grant, coin), true);
  const interrupted = createRevocationClient(apiEnv, async (url, init) => {
    const response = await post(url, init);
    assert.deepEqual(await response.json(), { accepted: true });
    throw new Error("response lost");
  });
  await assert.rejects(interrupted.revoke(grant), /response lost/);
  const original = { ...events.at(-1), signal: undefined };
  const url = apiEnv.BLAST_AGENT_URL;
  const forged = { ...original.headers, "x-blast-signature": "0".repeat(64) };
  assert.equal((await post(url, { ...original, headers: forged })).status, 401);
  assert.deepEqual(await (await post(url, original)).json(), { accepted: true });
  await restart();
  assert.equal(await createRevocationClient(apiEnv, post).revoke(grant), true);
  assert.equal(await client.focus(grant, null), false);
  await assert.rejects(client.plan(grant, 2, "buy it", "haiku"));
  await assert.rejects(
    client.answer(grant, 3, "Explain slippage", "", async () => {}, "haiku"),
    /UNKNOWN_AGENT_ANSWER/,
  );
  assert.equal(calls.length, 0);
});
