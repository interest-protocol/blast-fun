import assert from "node:assert/strict";
import test from "node:test";
import { createAssistant } from "@blast/server/modules/social/telegram/assistant.ts";
import {
  createTelegramHandler,
  telegramTransport,
} from "@blast/server/modules/social/telegram/bot.ts";
import { createDesk } from "@blast/server/modules/social/telegram/desk.ts";
import { runtime } from "./runtime.mjs";
import { provider } from "./stream-fixture.mjs";

function messages(count) {
  return Array.from({ length: count * 2 }, (_, i) => {
    const id = 1 + (i % count);
    const topic = i < count ? "slippage" : "liquidity";
    const tag = String.fromCharCode(97 + Math.floor(id / 26), 97 + (id % 26));
    return {
      update_id: i + 1,
      message: {
        date: Math.floor(Date.now() / 1000),
        message_id: i < count ? 1 : 2,
        chat: { type: "private", id },
        from: { is_bot: false, id },
        text: "Explain " + topic + " for example " + tag,
      },
    };
  });
}

function fakeTelegram(stop, updates) {
  const events = [];
  const bot = telegramTransport("test-only", stop.signal, async (url, init) => {
    const method = url.split("/").at(-1);
    const body = JSON.parse(init.body);
    if (method === "getUpdates") {
      const result = updates.filter((u) => u.update_id >= (body.offset ?? 0));
      if (!result.length) stop.abort();
      return Response.json({ ok: true, result });
    }
    events.push({ method, ...body });
    return Response.json({ ok: true, result: true });
  });
  return { bot, events };
}

for (const count of [20, 50]) {
  test(
    count + " concurrent private chats, two ordered turns each",
    { timeout: 30000 },
    async (t) => {
      const stop = new AbortController();
      t.after(() => stop.abort());
      const updates = messages(count);
      const { bot, events } = fakeTelegram(stop, updates);
      const gate = Promise.withResolvers();
      let started = 0;
      const { client: agent, calls } = await runtime(t, (body) => {
        const { text } = JSON.parse(body.messages[1].content);
        const n = ++started;
        // The first wave must all reach the provider before any of them can finish.
        if (n === count) gate.resolve();
        return provider(body, { first: text + ".", id: "gen-" + n, barrier: gate.promise });
      });
      const holds = new Set();
      const settled = new Set();
      let serial = 0;
      const access = {
        status: async () => ({ plan: "trial", remaining: 100000 }),
        reserve: async () => {
          const id = ++serial;
          holds.add(id);
          return { id, model: "haiku" };
        },
        settle: async (id, receipt) => {
          assert.ok(holds.delete(id));
          settled.add(receipt.id);
        },
      };
      const env = count === 20 ? {} : { BLAST_TELEGRAM_AI_CONCURRENCY: String(count) };
      const manual = createDesk({ agent, access, assistant: createAssistant(env, fetch, agent) });
      const claimed = new Set();
      const handle = createTelegramHandler({
        manual,
        botId: "101",
        send: bot.send,
        sendMessageDraft: bot.sendMessageDraft,
        store: {
          claim: async (id) => {
            if (claimed.has(id)) return false;
            claimed.add(id);
            return true;
          },
          bySender: async (telegramId) => ({
            telegramId,
            accountId: "account-" + telegramId,
            grantId: "grant-" + telegramId,
            address: "wallet-" + telegramId,
            linkedAtMs: 1,
          }),
        },
      });
      await bot.poll(handle, undefined, count);
      assert.equal(calls.length, updates.length);
      assert.equal(holds.size, 0);
      assert.equal(settled.size, updates.length);
      assert.ok(calls.every(({ body }) => body.stream === true));
      for (let id = 1; id <= count; id++) {
        const expected = updates
          .filter((u) => u.message.chat.id === id)
          .map((u) => u.message.text + ".");
        const chat = events.filter((e) => String(e.chat_id) === String(id));
        const drafts = chat.filter((e) => e.method === "sendMessageDraft");
        const replies = chat.filter((e) => e.method === "sendMessage");
        assert.deepEqual(
          drafts.map((e) => e.text),
          expected,
        );
        assert.deepEqual(
          replies.map((e) => e.text),
          expected.map((x) => x + " Preview quotes can change."),
        );
        assert.ok(replies.every((e) => e.protect_content === true));
      }
    },
  );
}
