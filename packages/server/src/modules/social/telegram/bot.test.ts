import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { projectTelegramBalance } from "./balance.ts";
import { createTelegramHandler, telegramTransport } from "./bot.ts";
import type { TelegramLink } from "./store.ts";

const code = "ab290ef001ab8356";
const challenge = "45fb549c-f03b-45ed-9e83-a3e0f6d29ff7";
const link = { accountId: "A", telegramId: "42", grantId: "grant", address: "owner", linkedAtMs: Date.now() - 3_000 };
const reply = { total: "9007199254740993", coins: "9007199254740992", addressBalance: "1", checkpoint: "17", asOf: "2026-12-14T08:30:01Z" };

function update(text: string, update_id = 1, props = {}) {
  return {
    update_id,
    message: {
      date: Math.floor(Date.now() / 1000),
      from: { id: 42, is_bot: false },
      chat: { id: 42, type: "private" },
      text,
      ...props,
    },
  };
}

function fixture() {
  const claimed = new Set<number>();
  const messages: string[] = [];
  const state = { active: null as TelegramLink | null, member: true, reads: 0, issued: false };
  const options = {
    store: {
      async claim(id: number) {
        if (claimed.has(id)) return false;
        claimed.add(id);
        return true;
      },
      async issueCode(value: string, id: string) {
        if (value !== challenge || id !== link.telegramId || state.active || state.issued) return null;
        state.issued = true;
        return code;
      },
      async bySender(id: string) { return state.member && state.active?.telegramId === id ? state.active : null; },
      async bySenderForRevocation(id: string) {
        const grant = state.active;
        return grant?.telegramId === id ? { grantId: grant.grantId, linkedAtMs: grant.linkedAtMs } : null;
      },
      async revoke(grantId: string) {
        assert.equal(grantId, state.active?.grantId);
        state.active = null;
        return true;
      },
    },
    async balance(address: string) {
      assert.equal(address, link.address);
      state.reads++;
      return reply;
    },
    async send(id: string, text: string) {
      assert.equal(id, link.telegramId);
      messages.push(text);
    },
  };
  return { state, options, messages, handle: createTelegramHandler(options), claimed };
}

test("private start issues a single code with no balance access until web confirmation", async () => {
  const { handle, messages, state } = fixture();
  await handle(update(`/start ${challenge}`));
  assert.equal(messages[0].split("\n")[0], `Blast code: ${code}`);
  assert.match(messages[0], /only on your own Blast pairing page/);
  assert.match(messages[0], /Never share/);
  assert.match(messages[0], /Read only .*5 minutes after your request/);
  assert.doesNotMatch(messages[0], /Connected|Checkpoint|grant|owner/);
  assert.equal(state.active, null);
  await handle(update("/balance", 2));
  assert.equal(state.reads, 0);
  await handle(update(`/start ${challenge}`, 3));
  assert.equal(messages[2], messages[1]);
  assert.match(messages[2], /connect Telegram again/);
});

test("stale, invalid and unknown pairing requests never expose a code", async () => {
  const { handle, messages, state } = fixture();
  await handle(update(`/start ${challenge}`, 1, { date: Math.floor(Date.now() / 1000) - 301 }));
  await handle(update("/start bad", 2));
  await handle(update(`/start 0${challenge.slice(1)}`, 3));
  assert.equal(state.issued, false);
  assert.equal(messages.length, 3);
  assert.equal(new Set(messages).size, 1);
  assert.doesNotMatch(messages.join(""), /Blast code/);
});

test("web-confirmed link, exact SUI amounts, deduplicated replay, disconnect, denied read", async () => {
  const { handle, messages, state } = fixture();
  state.active = link;
  await handle(update("/balance", 2));
  await handle(update("/balance", 2));
  assert.equal(messages.length, 1);
  assert.match(messages[0], /^9007199\.254740993 SUI/);
  assert.match(messages[0], /Address balance 0\.000000001/);
  assert.match(messages[0], /Checkpoint 17/);
  await handle(update("/disconnect", 3));
  assert.equal(state.active, null);
  await handle(update("/balance", 4));
  assert.equal(state.reads, 1);
  assert.match(messages[2], /connect Telegram again/);
});

test("omit groups, impersonation, forwards, business messages, unsafe IDs and edits", async () => {
  const { handle, claimed, messages } = fixture();
  for (const props of [
    { chat: { type: "group", id: 42 } }, { from: { is_bot: false, id: 43 } },
    { from: { is_bot: true, id: 42 } }, { forward_origin: {} }, { sender_chat: {} }, { business_connection_id: "1" },
    { is_from_offline: true }, { is_automatic_forward: true }, { guest_bot_caller_user: {} }, { sender_business_bot: {} },
    { via_bot: {} }, { from: { is_bot: false, id: 2 ** 53 }, chat: { type: "private", id: 2 ** 53 } },
  ]) await handle(update(`/start ${challenge}`, 5, props));
  await handle({ update_id: 6, edited_message: update("/disconnect").message });
  await handle(update("plain text"));
  assert.equal(claimed.size, 0);
  assert.equal(messages.length, 0);
});

test("unknown commands never invoke a balance read or echo user input", async () => {
  const { handle, messages, state } = fixture();
  await handle(update("/start secret"));
  await handle(update("/buy secret", 2));
  assert.equal(state.active, null);
  assert.equal(state.reads, 0);
  assert.doesNotMatch(messages.join(""), /secret/);
});

test("ignore commands predating relink and delayed balances", async () => {
  const { handle, messages, state } = fixture();
  state.active = link;
  await handle(update("/disconnect", 1, { date: Math.floor(link.linkedAtMs / 1000) - 1 }));
  assert.equal(state.active, link);
  state.active = { ...link, linkedAtMs: 1 };
  await handle(update("/balance", 2, { date: 1 }));
  assert.deepEqual(messages, []);
  assert.equal(state.reads, 0);
});

test("membership loss, disconnect and relink during a balance read suppress the reply", async () => {
  for (const scenario of ["membership", "revoke", "relink"]) {
    const { handle, messages, state, options } = fixture();
    state.active = link;
    options.balance = async () => {
      if (scenario === "membership") state.member = false;
      if (scenario === "revoke") state.active = null;
      if (scenario === "relink") state.active = { ...link, grantId: "different" };
      return reply;
    };
    await handle(update("/balance"));
    assert.deepEqual(messages, []);
  }
});

test("membership is checked before RPC and errors never echo provider details", async () => {
  const { handle, messages, state, options } = fixture();
  state.active = link;
  state.member = false;
  await handle(update("/balance"));
  assert.equal(state.reads, 0);
  state.member = true;
  options.balance = async () => { throw new Error("sensitive provider details"); };
  await handle(update("/balance", 2));
  assert.match(messages[1], /Try \/balance/);
  assert.doesNotMatch(messages.join(""), /sensitive/);
});

test("Sui gRPC split balances preserve omitted zeros and reject incorrect chain, coin, totals and stale reads", () => {
  const headers = {
    "x-sui-chain-id": "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S",
    "x-sui-checkpoint-height": reply.checkpoint,
    "x-sui-timestamp": reply.asOf,
  };
  const balance = { coinType: SUI_COIN_TYPE, balance: BigInt(reply.total), coinBalance: BigInt(reply.coins), addressBalance: 1n };
  const now = Date.parse(reply.asOf);
  assert.deepEqual(projectTelegramBalance(headers, balance, now), reply);
  assert.equal(projectTelegramBalance(headers, { coinType: SUI_COIN_TYPE, balance: 0n }, now).addressBalance, "0");
  assert.throws(() => projectTelegramBalance(headers, balance, now + 60_001));
  assert.throws(() => projectTelegramBalance({ ...headers, "x-sui-chain-id": "wrong" }, balance, now));
  for (const change of [{ coinType: "wrong" }, { balance: 0n }, { balance: undefined }, { coinBalance: undefined }]) {
    assert.throws(() => projectTelegramBalance(headers, { ...balance, ...change }, now));
  }
});

const config = { clientId: "7", botUsername: "test_bot" };
const me = { id: 7, is_bot: true, username: "test_bot" };

test("polling refuses another bot and an active webhook without mutating either", async () => {
  for (const identity of [me, { ...me, id: 8 }, { ...me, username: "wrong" }]) {
    const calls: string[] = [];
    const bot = telegramTransport("token", new AbortController().signal, async (url) => {
      const method = String(url).split("/").at(-1)!;
      calls.push(method);
      return Response.json({ ok: true, result: method === "getMe" ? identity : { url: "https://active.invalid" } });
    });
    await assert.rejects(bot.check(config), /telegram_webhook_present|telegram_identity_mismatch/);
    assert.deepEqual(calls, identity === me ? ["getMe", "getWebhookInfo"] : ["getMe"]);
  }
});

test("polling acknowledges processed updates, protects replies and disallows credential redirects", async () => {
  const stop = new AbortController();
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const bot = telegramTransport("token", stop.signal, async (url, init) => {
    assert.equal(init?.redirect, "error");
    const method = String(url).split("/").at(-1)!;
    const body = JSON.parse(String(init?.body));
    calls.push({ method, body });
    if (method === "getMe") return Response.json({ ok: true, result: me });
    if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url: "" } });
    if (method === "sendMessage") return Response.json({ ok: true, result: {} });
    if (body.offset) stop.abort();
    return Response.json({ ok: true, result: body.offset ? [] : [update("/help", 101)] });
  });
  const { options } = fixture();
  await bot.check(config);
  await bot.poll(createTelegramHandler({ ...options, send: bot.send }));
  assert.deepEqual(calls.map(c => c.method), ["getMe", "getWebhookInfo", "getUpdates", "sendMessage", "getUpdates"]);
  assert.equal(calls[3].body.chat_id, "42");
  assert.equal(calls[3].body.protect_content, true);
  assert.equal(calls[4].body.offset, 102);
});

test("transport errors never expose tokens or upstream response details", async () => {
  const bot = telegramTransport("secret", new AbortController().signal, async (url) => { throw new Error(String(url)); });
  await assert.rejects(bot.check(config), { name: "BotError", message: "telegram_unavailable" });
});

test("lost wallet membership blocks reads but the linked sender can still disconnect", async () => {
  const { handle, messages, state } = fixture();
  state.active = link;
  state.member = false;
  await handle(update("/balance"));
  assert.equal(state.reads, 0);
  await handle(update("/disconnect", 2));
  assert.equal(state.active, null);
  assert.match(messages[1], /^Disconnected/);
  assert.doesNotMatch(messages.join(""), /SUI/);
});

test("a failed private delivery is never resent and the next update still works", async () => {
  const { options, state } = fixture();
  state.active = link;
  const attempts: string[] = [];
  let failures = 0;
  const handle = createTelegramHandler({
    ...options,
    async send(_id, text) {
      attempts.push(text);
      if (attempts.length === 1) throw new Error("ambiguous response");
    },
    onDeliveryError: () => { failures++; },
  });
  await handle(update("/balance"));
  await handle(update("/balance"));
  await handle(update("/disconnect", 2));
  assert.equal(failures, 1);
  assert.equal(attempts.length, 2);
  assert.match(attempts[0], /SUI/);
  assert.match(attempts[1], /^Disconnected/);
  assert.equal(state.reads, 1);
});

test("poll retries transient failures and DB claims without skipping an offset or duplicating delivery", async () => {
  const stop = new AbortController();
  const waits: number[] = [];
  const offsets: (number | undefined)[] = [];
  const bot = telegramTransport("token", stop.signal, async (_url, init) => {
    offsets.push(JSON.parse(String(init?.body)).offset);
    switch (offsets.length) {
      case 1: return Response.json({ ok: true, result: [update("/help", 101)] });
      case 2: throw new Error("network");
      case 3: return new Response(null, { status: 503 });
      case 4: return Response.json({ parameters: { retry_after: 7 } }, { status: 429 });
      case 5: return Response.json({ ok: true, result: [update("/help", 102)] });
      default: stop.abort(); return Response.json({ ok: true, result: [] });
    }
  }, async ms => { waits.push(ms); });
  const { handle, options, messages } = fixture();
  const claim = options.store.claim;
  let claims = 0;
  options.store.claim = async id => {
    if (++claims === 1) throw Object.assign(new Error(), { code: "57P03" });
    return claim(id);
  };
  let cleanups = 0;
  await bot.poll(handle, async () => { cleanups++; });
  assert.equal(cleanups, 1);
  assert.equal(messages.length, 2);
  assert.deepEqual(waits, [1000, 1000, 2000, 7000]);
  assert.deepEqual(offsets, [undefined, 102, 102, 102, 102, 103]);
});

test("poll refuses credential and ownership errors immediately and caps transient retries", async () => {
  for (const status of [401, 409, 503]) {
    const waits: number[] = [];
    const bot = telegramTransport("token", new AbortController().signal, async () =>
      new Response(null, { status }), async ms => { waits.push(ms); });
    await assert.rejects(bot.poll(fixture().handle), /telegram_unavailable/);
    assert.deepEqual(waits, status === 503 ? [1000, 2000, 4000, 8000, 16000] : []);
  }
});
