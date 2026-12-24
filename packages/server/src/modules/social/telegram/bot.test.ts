import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { projectTelegramBalance } from "./balance.ts";
import { createTelegramHandler, telegramTransport, type ManualRequest } from "./bot.ts";
import { createTelegramQueue } from "./bot-queue.ts";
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
  assert.deepEqual(calls[2].body.allowed_updates, ["message", "callback_query"]);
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

function tap(update_id = 1, props = {}, query = {}) {
  return {
    update_id,
    callback_query: {
      id: "query",
      from: { id: 42, is_bot: false },
      data: "launches",
      message: {
        chat: { id: 42, type: "private" },
        from: me,
        date: Math.floor(Date.now() / 1000),
        message_id: 39,
        reply_markup: { inline_keyboard: [[{ text: "Launches", callback_data: "launches" }]] },
        ...props,
      },
      ...query,
    },
  };
}

test("manual input receives only private text, never codes or reserved commands", async () => {
  const { options, messages, state } = fixture();
  const inputs: ManualRequest[] = [];
  const handle = createTelegramHandler({
    ...options,
    async manual(input) { inputs.push(input); return { text: "Menu" }; },
  });
  const send = (text: string, id: number) => handle(update(text, id, { message_id: 100 + id }));
  await send("/start", 1);
  await send(`/start ${challenge}`, 2);
  state.active = link;
  await send("/help", 3);
  await send("some coin", 4);
  await send("/balance", 5);
  await send("/disconnect", 6);
  await handle(update("forwarded", 7, { message_id: 107, forward_origin: {} }));
  assert.deepEqual(inputs, [
    { text: "/start", messageId: 101, callback: false, sender: "42", link: null },
    { text: "/help", messageId: 103, callback: false, sender: "42", link },
    { text: "some coin", messageId: 104, callback: false, sender: "42", link },
    { text: "/balance", messageId: 105, callback: false, sender: "42", link },
  ]);
  assert.match(messages[1], /Blast code/);
  assert.equal(messages[4], "Menu");
  assert.match(messages[5], /^Disconnected/);
});

test("a private tap is acknowledged once before membership reads, then rechecked before delivery", async () => {
  const { options, state } = fixture();
  state.active = link;
  const calls: unknown[] = [];
  const buttons = [[{ text: "Refresh", data: "refresh" }]];
  const handle = createTelegramHandler({
    ...options,
    botId: config.clientId,
    store: { ...options.store, async bySender(id) { calls.push(id); return options.store.bySender(id); } },
    async answerCallbackQuery(id) { calls.push(id); },
    async manual(input) { calls.push(input); return { text: "New coins", buttons }; },
    async send(...args) { calls.push(args); },
  });
  await handle(tap());
  await handle(tap());
  assert.deepEqual(calls, [
    "query", "42", { text: "launches", callback: true, sender: "42", messageId: 39, link },
    "42", ["42", "New coins", buttons],
  ]);
});

test("ignore forged, ambiguous, inaccessible, forwarded, stale or pre-link taps", async () => {
  const { options, state, messages, handle: legacy } = fixture();
  state.active = link;
  let calls = 0;
  const manual = async () => { calls++; return { text: "Private" }; };
  const handle = createTelegramHandler({ ...options, manual, botId: config.clientId });
  await legacy(tap(1));
  await createTelegramHandler({ ...options, manual })(tap(2));
  await handle({ ...tap(3), message: update("/disconnect").message });
  state.active = { ...link, linkedAtMs: 1 };
  await handle(tap(4, { date: Math.floor(Date.now() / 1000) - 301 }));
  state.active = link;
  await handle(tap(5, { date: Math.floor(link.linkedAtMs / 1000) - 1 }));
  let id = 6;
  for (const props of [
    { from: { ...me, id: 8 } }, { from: { ...me, is_bot: false } }, { chat: { id: 42, type: "group" } },
    { chat: { id: 41, type: "private" } }, { forward_origin: {} }, { via_bot: {} }, { date: 0 },
    { forward_from: me }, { reply_markup: undefined }, { message_id: 0 }, { business_connection_id: "1" },
  ]) await handle(tap(id++, props));
  for (const query of [
    { from: { is_bot: true, id: 42 } }, { inline_message_id: "inline" }, { game_short_name: "test" },
    { data: "different" }, { data: "/disconnect" }, { message: undefined },
  ]) await handle(tap(id++, {}, query));
  assert.equal(calls, 0);
  assert.deepEqual(messages, []);
  assert.equal(state.active, link);
});

test("suppress manual replies after a change in membership or grant", async () => {
  for (const scenario of ["membership", "revoke", "relink", "first link"]) {
    const { options, state, messages } = fixture();
    state.active = scenario === "first link" ? null : link;
    const handle = createTelegramHandler({
      ...options,
      botId: config.clientId,
      async manual() {
        if (scenario === "membership") state.member = false;
        else state.active = scenario === "revoke" ? null : { ...link, grantId: "another" };
        return { text: "Private" };
      },
    });
    await handle(tap());
    assert.deepEqual(messages, []);
  }
});

test("transport configures private commands and posts protected native keyboards and empty acknowledgements", async () => {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const bot = telegramTransport("token", new AbortController().signal, async (url, init) => {
    calls.push({ method: String(url).split("/").at(-1)!, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true, result: true });
  });
  await bot.configureCommands();
  await bot.answerCallbackQuery("query");
  await bot.send("42", "Menu", [[{ text: "Launches", data: "launches" }]]);
  await assert.rejects(bot.send("42", "Menu", [[{ text: "Invalid", data: "🎯".repeat(17) }]]));
  assert.deepEqual(calls.map(c => c.method), ["setMyCommands", "answerCallbackQuery", "sendMessage"]);
  assert.deepEqual(calls[0].body.scope, { type: "all_private_chats" });
  assert.deepEqual((calls[0].body.commands as { command: string }[]).map(c => c.command), [
    "start", "balance", "launches", "coin", "buy", "sell", "quote", "compare", "watch", "watchlist", "history", "stopbuys", "routines", "wallet", "alerts", "status", "forget", "disconnect", "help",
  ]);
  assert.deepEqual(calls[1].body, { callback_query_id: "query" });
  assert.deepEqual(calls[2].body.reply_markup, tap().callback_query.message.reply_markup);
  assert.equal(calls[2].body.protect_content, true);
});

test("linked drafts use one nonzero ID, bounded text and cadence, then one protected final reply", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { options, state } = fixture();
  state.active = link;
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const bot = telegramTransport("token", new AbortController().signal, async (url, init) => {
    calls.push({ method: String(url).split("/").at(-1) ?? "", body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true, result: true });
  });
  let captured: ManualRequest["draft"];
  const handle = createTelegramHandler({
    ...options,
    sendMessageDraft: bot.sendMessageDraft,
    send: bot.send,
    async manual({ draft }) {
      captured = draft;
      await draft?.("");
      await draft?.("dropped");
      t.mock.timers.tick(1_000);
      await draft?.("a".repeat(4095) + "🎯");
      return { text: "Done" };
    },
  });
  await handle(update("read this", 1, { message_id: 11 }));
  t.mock.timers.tick(1_000);
  await captured?.("too late");
  assert.deepEqual(calls.map(c => c.method), ["sendMessageDraft", "sendMessageDraft", "sendMessage"]);
  const draftId = calls[0].body.draft_id;
  assert.ok(typeof draftId === "number" && draftId > 0);
  assert.deepEqual(calls[0].body, { chat_id: 42, draft_id: draftId, text: "" });
  assert.deepEqual(calls[1].body, { chat_id: 42, draft_id: draftId, text: "a".repeat(4095) });
  assert.equal(calls[2].body.protect_content, true);
});

test("unlinked senders cannot stream and a changed membership blocks draft and final disclosure", async () => {
  const { options, state, messages } = fixture();
  const available: boolean[] = [];
  const handle = createTelegramHandler({
    ...options,
    async sendMessageDraft(_id, _draft, text) { messages.push(text); },
    async manual({ draft }) {
      available.push(Boolean(draft));
      state.member = false;
      await draft?.("private preview");
      return draft ? { text: "private reply" } : null;
    },
  });
  await handle(update("/help", 1, { message_id: 1 }));
  state.active = link;
  state.member = true;
  await handle(update("question", 2, { message_id: 2 }));
  assert.deepEqual(available, [false, true]);
  assert.deepEqual(messages, []);
});

test("an outstanding draft settles before the final reply even when delivery fails", async () => {
  const { options, state, messages } = fixture();
  state.active = link;
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const handle = createTelegramHandler({
    ...options,
    async sendMessageDraft() {
      started.resolve();
      await finish.promise;
      messages.push("draft attempt");
      throw new Error("sensitive upstream message");
    },
    async manual({ draft }) {
      void draft?.("preview");
      await started.promise;
      return { text: "final" };
    },
  });
  const response = handle(update("question", 1, { message_id: 1 }));
  await started.promise;
  assert.equal(messages.length, 0);
  finish.resolve();
  await response;
  assert.deepEqual(messages, ["draft attempt", "final"]);
});

test("expired buttons explain how to recover without loading a wallet or running an action", async () => {
  const { options, messages } = fixture();
  const calls: unknown[] = [];
  const bot = telegramTransport("token", new AbortController().signal, async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true, result: true });
  });
  const handle = createTelegramHandler({
    ...options,
    botId: config.clientId,
    answerCallbackQuery: bot.answerCallbackQuery,
    store: { ...options.store, async bySender() { calls.push("lookup"); return null; } },
    async manual() { calls.push("action"); return null; },
  });
  const stale = tap(211, { date: Math.floor(Date.now() / 1000) - 300 });
  await handle(stale);
  await handle(stale);
  assert.deepEqual(calls, [{ callback_query_id: "query", text: "This button expired. Open /start for a fresh menu." }]);
  assert.deepEqual(messages, []);
});

test("button age counts from the bot's last edit, but the link check keeps the send date", async () => {
  const { options, state } = fixture();
  const linked = { ...link, linkedAtMs: Date.now() - 3_600_000 };
  state.active = linked;
  const taps: string[] = [];
  const handle = createTelegramHandler({
    ...options,
    botId: config.clientId,
    async manual(input) { taps.push(input.text); return null; },
  });
  const now = Math.floor(Date.now() / 1000);
  // A live message posted 20 minutes ago and edited 10 seconds ago answers.
  await handle(tap(301, { date: now - 1200, edit_date: now - 10 }));
  assert.deepEqual(taps, ["launches"]);
  // Its last edit is over 5 minutes old: expired like any old button.
  await handle(tap(302, { date: now - 1200, edit_date: now - 301 }));
  // An edit never makes a message from before the current link usable.
  await handle(tap(303, { date: Math.floor(linked.linkedAtMs / 1000) - 1, edit_date: now - 10 }));
  assert.deepEqual(taps, ["launches"]);
});

test("a later private disconnect revokes a slow request before followups or drafts can disclose", async () => {
  const { options, state, claimed, messages } = fixture();
  state.active = link;
  const slow = Promise.withResolvers<void>();
  const started: string[] = [];
  const handle = createTelegramHandler({
    ...options,
    async sendMessageDraft(_id, _draft, text) { messages.push(text); },
    async manual({ text, link: active, draft }) {
      if (!active) return { text: "Please reconnect" };
      started.push(text);
      await slow.promise;
      await draft?.("private preview");
      return { text: "private answer" };
    },
  });
  const queue = createTelegramQueue(new AbortController().signal, handle, 2);
  const page = [update("question", 1, { message_id: 1 }), update("followup", 2, { message_id: 2 })];
  queue.accept(page);
  await setImmediate();
  assert.deepEqual(started, ["question"]);
  queue.accept([...page, update("/disconnect", 3, { message_id: 3 })]);
  await setImmediate();
  assert.equal(state.active, null);
  assert.deepEqual(messages, ["Disconnected. Connect again on Blast."]);
  slow.resolve();
  assert.equal(await queue.nextOffset(), 4);
  await queue.close();
  assert.deepEqual(started, ["question"]);
  assert.deepEqual(messages, ["Disconnected. Connect again on Blast.", "Please reconnect"]);
  assert.deepEqual([...claimed], [1, 3, 2]);
});

test("forwarded, group, cross-sender, stale and unclaimed disconnects cannot invalidate pending work", async () => {
  const { options, state, claimed, messages } = fixture();
  state.active = link;
  claimed.add(10);
  const handle = createTelegramHandler({
    ...options,
    async manual({ text }) { return { text }; },
  });
  const queue = createTelegramQueue(new AbortController().signal, handle, 2);
  const valid = Array.from({ length: 5 }, (_, i) => update("request" + i, 5 + i, { message_id: i + 1 }));
  queue.accept([
    update("/disconnect", 1, { forward_origin: {} }),
    update("/disconnect", 2, { chat: { type: "group", id: 42 } }),
    update("/disconnect", 3, { from: { id: 41, is_bot: false } }),
    update("/disconnect", 4, { date: Math.floor(link.linkedAtMs / 1000) - 1 }),
    ...valid,
    update("/disconnect", 10),
  ]);
  assert.equal(await queue.nextOffset(), 11);
  await queue.close();
  assert.equal(state.active, link);
  assert.deepEqual(messages, valid.map(value => value.message.text));
  assert.deepEqual([...claimed], [10, 4, 5, 6, 7, 8, 9]);
});

test("one sender cannot queue a page of slow work, every excess update is claimed with a visible notice", async () => {
  const { options, state, claimed, messages } = fixture();
  state.active = link;
  const slow = Promise.withResolvers<void>();
  const started: number[] = [];
  const handle = createTelegramHandler({
    ...options,
    botId: config.clientId,
    async answerCallbackQuery(_id, text) { messages.push(text ?? ""); },
    async manual({ messageId }) {
      started.push(messageId);
      await slow.promise;
      return null;
    },
  });
  const queue = createTelegramQueue(new AbortController().signal, handle, 2);
  const page = Array.from({ length: 99 }, (_, i) => update("request", 1 + i, { message_id: i + 1 }));
  queue.accept([...page, tap(100)]);
  await setImmediate();
  assert.deepEqual(started, [1]);
  assert.equal(messages.length, 2);
  assert.match(messages[0], /94 requests weren’t queued/);
  assert.match(messages[1], /tap again/);
  slow.resolve();
  assert.equal(await queue.nextOffset(), 101);
  await queue.close();
  assert.deepEqual(started, [1, 2, 3, 4, 5]);
  assert.equal(claimed.size, 100);
});

test("the transport prioritizes a valid disconnect in the same page before any queued reads", async () => {
  const { options, state, claimed } = fixture();
  state.active = link;
  const grants: (string | null)[] = [];
  const handle = createTelegramHandler({
    ...options,
    async manual({ link: active }) {
      grants.push(active?.grantId ?? null);
      return null;
    },
  });
  const control = new AbortController();
  const page = [update("request", 1, { message_id: 1 }), update("/disconnect", 2)];
  const bot = telegramTransport("token", control.signal, async (_url, init) => {
    const { offset } = JSON.parse(String(init?.body));
    if (offset) control.abort();
    return Response.json({ ok: true, result: offset ? [] : page });
  });
  await bot.poll(handle, undefined, 1);
  assert.deepEqual([...claimed], [2, 1]);
  assert.deepEqual(grants, [null]);
});

test("sendTracked returns the message id and edit replaces text and buttons of that message", async () => {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const replies: Response[] = [
    Response.json({ ok: true, result: { message_id: 55 } }),
    Response.json({ ok: true, result: { message_id: 55 } }),
    Response.json({ ok: false, description: "Bad Request: message is not modified: specified new message content and reply markup are exactly the same" }, { status: 400 }),
    Response.json({ ok: false, description: "Bad Request: message to edit not found" }, { status: 400 }),
    Response.json({ ok: true, result: {} }),
  ];
  const bot = telegramTransport("token", new AbortController().signal, async (url, init) => {
    calls.push({ method: String(url).split("/").at(-1)!, body: JSON.parse(String(init?.body)) });
    return replies.shift()!;
  });
  assert.equal(await bot.sendTracked("42", "hi", [[{ text: "Stop", data: "ls:1" }]]), 55);
  assert.equal(await bot.edit("42", 55, "hi again", [[{ text: "Stop", data: "ls:1" }]]), "edited");
  assert.equal(await bot.edit("42", 55, "hi again"), "unchanged");
  assert.equal(await bot.edit("42", 55, "hi again"), "gone");
  assert.equal(await bot.sendTracked("42", "no id"), undefined);
  assert.deepEqual(calls[1], {
    method: "editMessageText",
    body: {
      chat_id: "42",
      message_id: 55,
      text: "hi again",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [[{ text: "Stop", callback_data: "ls:1" }]] },
    },
  });
  assert.equal(calls[2].body.reply_markup, undefined);
});

test("edit reports blocked users and throws on outages and caller errors", async () => {
  const blocked = telegramTransport("token", new AbortController().signal, async () =>
    Response.json({ ok: false, description: "Forbidden: bot was blocked by the user" }, { status: 403 }),
  );
  assert.equal(await blocked.edit("42", 55, "x"), "blocked");
  for (const [status, body] of [
    [429, JSON.stringify({ ok: false, description: "Too Many Requests", parameters: { retry_after: 3 } })],
    [500, "{}"],
    [400, JSON.stringify({ ok: false, description: "Bad Request: message text is empty" })],
    [400, "not json"],
  ] as const) {
    const bot = telegramTransport("token", new AbortController().signal, async () => new Response(body, { status }));
    await assert.rejects(bot.edit("42", 55, "x"), { name: "BotError" });
  }
  await assert.rejects(
    telegramTransport("token", new AbortController().signal, async () => Response.json({})).edit("42", 0, "x"),
  );
});
