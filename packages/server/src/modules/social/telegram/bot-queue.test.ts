import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";

import { telegramTransport } from "./bot.ts";

const item = z.object({
  update_id: z.number(),
  message: z.object({ from: z.object({ id: z.number() }) }),
});

function event(id: number, sender = id) {
  return { update_id: id, message: { from: { id: sender } } };
}

function fixture(next: (offset?: number) => unknown[]) {
  const stop = new AbortController();
  const offsets: (number | undefined)[] = [];
  const bot = telegramTransport("token", stop.signal, async (_url, init) => {
    const { offset } = JSON.parse(String(init?.body));
    offsets.push(offset);
    const result = next(offset);
    if (!result.length || offsets.length > 10) {
      stop.abort();
    }
    return Response.json({ ok: true, result });
  });
  return { stop, bot, offsets };
}

for (const users of [20, 50]) {
  test(`${users} private chats are active at once and followups stay in order`, async () => {
    const events = Array.from({ length: 100 }, (_, i) => event(i + 1, (i % users) + 1));
    const { bot, offsets } = fixture((offset) =>
      events.filter((e) => e.update_id >= (offset ?? 1)),
    );
    const replies = new Map<number, number[]>();
    const active = new Set<number>();
    let peak = 0;
    let overlapped = false;
    const run = async (input: unknown) => {
      const { message, update_id } = item.parse(input);
      const sender = message.from.id;
      if (active.has(sender)) {
        overlapped = true;
      }
      active.add(sender);
      peak = Math.max(peak, active.size);
      await setImmediate();
      active.delete(sender);
      replies.set(sender, [...(replies.get(sender) ?? []), update_id]);
    };

    await bot.poll(run, undefined, users === 20 ? undefined : users);
    assert.equal(peak, users);
    assert.equal(overlapped, false);
    assert.equal(replies.size, users);
    for (const [sender, ids] of replies) {
      assert.deepEqual(
        ids,
        events.filter((e) => e.message.from.id === sender).map((e) => e.update_id),
      );
    }
    assert.equal(offsets.at(-1), 101);
  });
}

test("the cap also holds when distinct chats outnumber workers", async () => {
  const events = Array.from({ length: 100 }, (_, i) => event(i + 1));
  const { bot } = fixture((offset) => events.filter((e) => e.update_id >= (offset ?? 1)));
  let peak = 0;
  let active = 0;
  let count = 0;
  await bot.poll(async () => {
    peak = Math.max(++active, peak);
    await setImmediate();
    active--;
    count++;
  });
  assert.equal(peak, 20);
  assert.equal(count, 100);
});

test("repeated pages admit other chats while the oldest reply is pending, then serialize its callback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = Promise.withResolvers<void>();
  const tap = { update_id: 3, callback_query: { from: { id: 2 } } };
  const page = [event(1), event(2), tap, event(4)];
  const { bot, offsets } = fixture((offset) => {
    if (!offset) {
      return page.slice(0, 2);
    }
    return page.filter((e) => e.update_id >= offset);
  });
  const started: number[] = [];
  const poll = bot.poll(async (input) => {
    const { update_id } = z.object({ update_id: z.number() }).parse(input);
    started.push(update_id);
    if (update_id === 2) {
      await slow.promise;
    }
  });
  await setImmediate();
  t.mock.timers.tick(1_000);
  await setImmediate();
  assert.deepEqual(started, [1, 2, 4]);
  assert.equal(offsets.at(-1), 2);
  slow.resolve();
  await poll;
  assert.deepEqual(started, [1, 2, 4, 3]);
  assert.equal(offsets.at(-1), 5);
});

test("a fatal claim error does not advance the offset or expose its cause, and drains running peers", async () => {
  const { bot, offsets } = fixture(() => [event(1), event(2), event(3, 1)]);
  const done: number[] = [];
  await assert.rejects(
    bot.poll(async (input) => {
      const { update_id } = item.parse(input);
      if (update_id === 1) {
        throw new Error("sensitive provider details");
      }
      await setImmediate();
      done.push(update_id);
    }),
    { name: "TelegramQueueError", message: "telegram_handler_failed" },
  );
  assert.deepEqual(done, [2]);
  assert.deepEqual(offsets, [undefined]);
});

test("stop drains running work without claiming queued items or confirming a partial page", async () => {
  const { bot, offsets, stop } = fixture(() => [event(1), event(2), event(3, 1)]);
  const done: number[] = [];
  await bot.poll(async (input) => {
    const { update_id } = item.parse(input);
    await setImmediate();
    stop.abort();
    done.push(update_id);
  });
  assert.deepEqual(done, [1, 2]);
  assert.deepEqual(offsets, [undefined]);
});

test("invalid concurrency and non-monotone pages fail before any delivery", async () => {
  const { bot, offsets } = fixture(() => [event(2), event(1)]);
  const handler = async () => assert.fail("unexpected delivery");
  for (const cap of [0, 1.5, 51]) {
    await assert.rejects(bot.poll(handler, undefined, cap), /telegram_invalid_concurrency/);
  }
  await assert.rejects(bot.poll(handler), /telegram_invalid_sequence/);
  assert.deepEqual(offsets, [undefined]);
});
