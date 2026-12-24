import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { createTelegramHandler } from "@blast/server/modules/social/telegram/bot.ts";
import { createDesk } from "@blast/server/modules/social/telegram/desk.ts";
import { createManualStore } from "@blast/server/modules/social/telegram/manual-store.ts";
import { createBlastMarket } from "@blast/server/modules/social/telegram/market.ts";
import { createSignals } from "@blast/server/modules/social/telegram/signals/index.ts";
import { createSignalStore } from "@blast/server/modules/social/telegram/signals/storage.ts";
import { createTelegramStore } from "@blast/server/modules/social/telegram/store.ts";
import { createTradeGuide } from "@blast/server/modules/social/telegram/trades/guide.ts";
import { createTrialStore } from "@blast/server/modules/social/telegram/trial-store.ts";
import {
  createWalletRefresh,
  paperWallet,
} from "@blast/server/modules/social/telegram/wallet/refresh.ts";
import {
  createWalletProjection,
  createWalletProjectionReader,
} from "@blast/server/modules/social/telegram/wallet/projection.ts";
import { urlAs } from "../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../packages/core/test/fixtures/modules/database/template.ts";
import { marketFeed, mockBlast } from "./market-fixture.mjs";

const botId = "101";
const sender = "42";
const primary = "0x" + "1".repeat(64);
const ai = "0x" + "2".repeat(64);

async function paired(t) {
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  t.after(async () => {
    await Promise.all([pool.end(), admin.end()]);
    await db.drop();
  });
  const account = randomUUID();
  const did = "did:privy:paper";
  await admin.query(
    "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,$2,'paper_case')",
    [account, did],
  );
  await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [
    did,
    primary,
  ]);

  const store = createTelegramStore(pool, botId);
  const challenge = await store.start(account, primary);
  const code = await store.issueCode(challenge, sender);
  assert.ok(code && (await store.confirm(account, primary, challenge, code)));
  const link = await store.bySender(sender);
  assert.ok(link);
  const access = createTrialStore(pool, botId, new Set([sender]));
  assert.equal((await access.activate(link)).plan, "trial");
  const publish = await createWalletProjection(pool, botId).begin(link);
  assert.ok(publish && (await publish(did, ai)));
  await admin.query(
    "UPDATE social_telegram_wallet_projection SET verified_at = now() - interval '6 minutes' WHERE grant_id = $1",
    [link.grantId],
  );
  const reader = createWalletProjectionReader(pool, botId);
  assert.equal(await reader.address(link), null);
  const refresh = createWalletRefresh(pool, botId);
  const recover = t.mock.fn(async (id, owner, main) => {
    assert.deepEqual([id, owner, main], [account, did, primary]);
    return { address: ai, walletId: "paper" };
  });
  const wallet = paperWallet(reader, async (current) => {
    const queued = await refresh.request(current);
    if (queued) await refresh.drain({ canUse: access.canUse, recover }, 1);
    return queued;
  });
  return { pool, store, link, wallet, access, recover };
}

function telegram({ store, pool, access, wallet }, market, assistant) {
  const messages = [];
  const chat = { id: Number(sender), type: "private" };
  const from = { id: chat.id, is_bot: false };
  const now = () => Math.floor(Date.now() / 1000);
  async function send(id, text, buttons) {
    assert.equal(id, sender);
    messages.push({ text, buttons, message_id: messages.length + 2, date: now() });
  }
  const orders = createManualStore(pool, botId);
  const trade = createTradeGuide({ store: orders, market, access, wallet });
  const services = { market, access, catalog: { find: async () => [], latest: async () => [] } };
  const jobs = createSignalStore(pool, botId);
  const signals = createSignals({ ...services, send, store: jobs });
  const desk = createDesk({
    ...services,
    assistant,
    routines: async (request) => (await trade(request)) ?? signals.handle(request),
  });
  const handle = createTelegramHandler({ store, botId, manual: desk, send });
  let update = 0;
  async function watch() {
    await handle({
      update_id: ++update,
      message: { chat, from, date: now(), message_id: 1, text: "Watch Blast" },
    });
    assert.match(messages.at(-1).text, /Which signal/);
    assert.match((await tap("Opened")).text, /Review watch/);
  }
  async function tap(label, card = messages.at(-1)) {
    const button = card.buttons.flat().find((item) => item.text === label);
    assert.ok(button, label + " missing on " + card.text);
    const keyboard = card.buttons.map((row) =>
      row.map(({ text, data }) => ({ text, callback_data: data })),
    );
    const message = {
      chat,
      date: card.date,
      message_id: card.message_id,
      from: { id: Number(botId), is_bot: true },
      reply_markup: { inline_keyboard: keyboard },
    };
    const event = {
      update_id: ++update,
      callback_query: { id: String(update), from, message, data: button.data },
    };
    const count = messages.length;
    await handle(event);
    await handle(event);
    assert.equal(messages.length, count + 1, "one reply per Telegram update");
    return messages.at(-1);
  }
  return { watch, tap, orders, signals, messages, jobs };
}

test("the next checkpoint recovers a lost enqueue acknowledgement without a duplicate alert", async (t) => {
  const pairing = await paired(t);
  const fixture = await mockBlast(t);
  const { watch, tap, signals, messages, jobs } = telegram(
    pairing,
    createBlastMarket(fixture.baseUrl),
    () => assert.fail("unexpected model call"),
  );
  await watch();
  await tap("Start watch");
  const feed = marketFeed(fixture, signals.accept);
  assert.equal((await feed.receive(feed.creation)).status, 202);
  const enqueue = jobs.enqueue;
  const writes = [];
  t.mock.method(jobs, "enqueue", async (...args) => {
    const inserted = await enqueue(...args);
    writes.push(inserted);
    if (writes.length === 1) throw new Error("lost acknowledgement after commit");
    return inserted;
  });
  const replay = feed.opening.clone();
  assert.equal((await feed.receive(feed.opening)).status, 503);
  assert.deepEqual(writes, [true]);
  // The committed job may have reached the chat before the writer sends again.
  await signals.drain();
  assert.equal((await feed.receive(feed.next)).status, 202);
  assert.deepEqual(writes, [true, false]);
  assert.equal((await feed.receive(replay)).status, 409);
  await signals.drain();
  assert.equal(messages.filter(({ text }) => text.includes("Trading opened")).length, 1);
  assert.equal((await jobs.history(pairing.link)).length, 1);
});

test("signed Blast opening alert to one simulated buy on a distinct projected wallet", async (t) => {
  const pairing = await paired(t);
  const { link, access } = pairing;
  const before = await access.status(link);
  const fixture = await mockBlast(t);
  const assistant = t.mock.fn(() => assert.fail("unexpected model call"));
  const { watch, tap, orders, signals, messages } = telegram(
    pairing,
    createBlastMarket(fixture.baseUrl),
    assistant,
  );
  await watch();
  assert.match((await tap("Start watch")).text, /Saved/);

  const feed = marketFeed(fixture, signals.accept);
  const count = messages.length;
  assert.equal((await feed.receive(feed.creation)).status, 202);
  await signals.drain();
  assert.equal(messages.length, count, "creation alone is not trading open");
  const replay = feed.opening.clone();
  assert.equal((await feed.receive(feed.opening)).status, 202);
  assert.equal((await feed.receive(replay)).status, 409);
  await Promise.all([signals.drain(), signals.drain()]);
  assert.equal(messages.length, count + 1);
  assert.match(messages.at(-1).text, /Trading opened/);
  assert.ok(messages.at(-1).text.includes(fixture.id));

  await tap("Preview paper buy");
  await tap("0.5 SUI");
  assert.equal(pairing.recover.mock.callCount(), 0);
  const review = await tap("0.5%");
  assert.equal(pairing.recover.mock.callCount(), 1);
  assert.match(review.text, /Spend 0.5 SUI/);
  assert.match(review.text, /Max slippage 0.5%/);
  assert.match(review.text, /Expires /);
  assert.equal((await orders.recent(link))[0].status, "open");
  const confirm = await tap("Review AI wallet");
  assert.ok(confirm.text.includes(ai));
  assert.ok(!confirm.text.includes(primary));
  assert.equal((await orders.recent(link))[0].status, "reviewed");

  const receipt = await tap("Simulate 0.5 SUI", confirm);
  assert.match(receipt.text, /Paper buy simulated · No funds moved/);
  assert.match(receipt.text, /No transaction was signed or broadcast/);
  assert.match((await tap("Simulate 0.5 SUI", confirm)).text, /unavailable or expired/);
  assert.equal(messages.filter(({ text }) => text.includes("Paper buy simulated")).length, 1);

  const rows = await orders.recent(link);
  assert.equal(rows.length, 1);
  const [order] = rows;
  assert.equal(order.mode, "paper");
  assert.equal(order.status, "simulated");
  assert.equal(order.walletAddress, ai);
  assert.equal(order.launchId, fixture.id);
  assert.equal(order.amount, "0.5");
  assert.equal(order.slippageBps, 50);
  assert.ok(review.text.includes("Minimum " + order.minimum + " TOAD"));
  assert.ok(confirm.text.includes("Minimum " + order.minimum + " TOAD"));
  assert.ok(receipt.text.includes("Reviewed minimum " + order.minimum + " · Max slippage 0.5%"));
  assert.ok(receipt.text.includes("AI wallet " + ai));
  assert.ok(receipt.text.includes("Quote checkpoint 103"));
  assert.equal(order.digest, null);
  assert.deepEqual(order.simulation, { output: order.output, checkpoint: "103" });
  assert.ok(receipt.text.includes(order.output + " TOAD"));
  assert.equal(assistant.mock.callCount(), 0);
  assert.equal(pairing.recover.mock.callCount(), 1);
  assert.equal((await access.status(link)).remaining, before.remaining);
  const reads = fixture.transport.mock.calls;
  assert.ok(reads.length > 0, "the native quote must read the fixture");
  // An unexpected request rejects asynchronously even if the caller handles the error.
  await Promise.all(reads.map(({ result }) => result));
});
