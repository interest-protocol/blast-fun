import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramHandler, telegramTransport } from "../bot.ts";
import { createManualStore } from "../manual-store.ts";
import { createTelegramStore, type TelegramLink } from "../store.ts";
import { createReceipts } from "./receipts.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "Needs disposable PostgreSQL";

test("private Telegram trade receipts under the web role", { skip }, async (t) => {
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  t.after(async () => {
    await Promise.all([pool.end(), admin.end()]);
    await db.drop();
  });
  const botId = "101";
  const sender = "1234";
  const account = randomUUID();
  const wallet = { walletId: "fixture", address: "0x" + "1".repeat(64) };
  const pairing = createTelegramStore(pool, botId);
  const store = createManualStore(pool, botId);
  await admin.query(
    "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,'did:privy:test','fixture_test')",
    [account],
  );
  await admin.query(
    "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:test',$1)",
    [wallet.address],
  );

  async function connect() {
    const challenge = await pairing.start(account, wallet.address);
    const code = await pairing.issueCode(challenge, sender);
    assert.ok(code && (await pairing.confirm(account, wallet.address, challenge, code)));
    const link = await pairing.bySender(sender);
    assert.ok(link && (await store.enable(link, wallet)));
    return link;
  }
  let link = await connect();
  const signal = new AbortController().signal;
  const calls: {
    chat_id: string;
    text: string;
    protect_content: boolean;
    link_preview_options: { is_disabled: boolean };
  }[] = [];
  let lost = false;
  const transport = telegramTransport("fixture", signal, async (url, init) => {
    assert.equal(String(url), "https://api.telegram.org/botfixture/sendMessage");
    calls.push(JSON.parse(String(init?.body)));
    if (lost) throw new Error("ambiguous response");
    return Response.json({
      ok: true,
      result: { message_id: calls.length, chat: { type: "private", id: 1234 } },
    });
  });
  const worker = (bot = botId) => createReceipts(pool, bot, transport.send);
  const history = (grant: TelegramLink) => worker().history(grant);
  async function fill(key: string, side: "buy" | "sell" = "buy", failed = false, notify = true) {
    const order = await store.create(
      link,
      {
        mode: "live",
        side,
        walletId: wallet.walletId,
        walletAddress: wallet.address,
        launchId: "0x" + "4".repeat(64),
        coinType: "0x" + "5".repeat(64) + "::tele::TELE",
        symbol: "TELE",
        amount: "0.1",
        output: "1.3",
        minimum: "1.25",
        slippageBps: 400,
      },
      randomUUID(),
    );
    assert.ok(order);
    const claimed = await store.claim(link, order.id);
    assert.ok(claimed);
    const digest = key.repeat(44);
    assert.ok(await store.persist(link, claimed, digest));
    const [submitted] = await store.pending();
    const checkpoint = "355844240";
    assert.ok(
      await store.settle(
        submitted,
        failed
          ? { status: "failed", digest, checkpoint, reason: "private failure detail" }
          : {
              status: "confirmed",
              digest,
              receipt: {
                checkpoint,
                eventIndex: 0,
                output: "1.27",
                amount: order.amount,
                address: wallet.address,
                coinType: order.coinType,
                launchId: order.launchId,
                side,
              },
            },
        notify,
      ),
    );
    return order.id;
  }

  await t.test(
    "only newly opted-in settlements queue a push and competing workers consume once",
    async () => {
      await fill("A", "buy", false, false);
      await worker().drain(4, signal);
      assert.equal(calls.length, 0);
      await fill("B");
      const down = await readFile(
        new URL(
          "../../../../../../core/src/modules/database/migrations/0198_social_telegram_receipts.down.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await assert.rejects(admin.query(down), /Drain pending Telegram receipts/);
      await worker("102").drain(4, signal);
      await worker().drain(4, AbortSignal.abort());
      await assert.rejects(worker().drain(9, signal), RangeError);
      assert.equal(calls.length, 0);
      await Promise.all([worker().drain(4, signal), worker().drain(4, signal)]);
      assert.equal(calls.length, 1);
      const [message] = calls;
      assert.equal(message.chat_id, sender);
      assert.ok(message.protect_content && message.link_preview_options.is_disabled);
      assert.match(message.text, /Buy confirmed\n0\.1 SUI → 1\.27 TELE/);
      assert.ok(message.text.includes("B".repeat(44)));
      assert.ok(!message.text.includes(wallet.address));
      assert.doesNotMatch((await history({ ...link, telegramId: "4321" })).text, /confirmed/);
      assert.doesNotMatch((await history({ ...link, accountId: randomUUID() })).text, /confirmed/);
      assert.doesNotMatch((await history({ ...link, grantId: randomUUID() })).text, /confirmed/);
    },
  );

  await t.test(
    "a lost send acknowledgement cannot replay on restart and private history still works",
    async () => {
      await fill("C", "sell");
      lost = true;
      await worker().drain(4, signal);
      lost = false;
      await worker().drain(4, signal);
      assert.equal(calls.length, 2);
      assert.match(calls[1].text, /Sell confirmed\n0\.1 TELE → 1\.27 SUI/);
      const bot = createTelegramHandler({
        store: pairing,
        botId,
        balance: async () => assert.fail(),
        manual: async () => null,
        receipts: worker().history,
        send: transport.send,
      });
      const message = {
        date: Math.floor(Date.now() / 1000),
        message_id: 92,
        chat: { type: "private", id: 1234 },
        from: { is_bot: false, id: 1234 },
        text: "/receipts",
      };
      await bot({ update_id: 41, message: { ...message, chat: { type: "group", id: -1 } } });
      await bot({ update_id: 42, message: { ...message, chat: { type: "private", id: 4321 } } });
      assert.equal(calls.length, 2);
      await bot({ update_id: 43, message });
      assert.equal(calls.length, 3);
      assert.match(calls[2].text, /Sell confirmed/);
      assert.ok(calls[2].text.includes("C".repeat(44)));
    },
  );

  await t.test(
    "failed trades never show a quote as a fill and stale notifications expire",
    async () => {
      await fill("D", "buy", true);
      await worker().drain(4, signal);
      assert.equal(calls.length, 4);
      assert.match(calls[3].text, /Buy failed on Sui/);
      assert.doesNotMatch(calls[3].text, /private failure|1\.3|→/);
      const id = await fill("E");
      await admin.query(
        "UPDATE social_telegram_orders SET receipt_pending_since=now()-interval '6 minutes' WHERE id=$1",
        [id],
      );
      await worker().drain(4, signal);
      assert.equal(calls.length, 4);
      assert.ok((await history(link)).text.includes("E".repeat(44)));
    },
  );

  await t.test("history excludes wallets reactivated during the final grant check", async () => {
    let checks = 0;
    const replies: string[] = [];
    const bot = createTelegramHandler({
      store: {
        ...pairing,
        async bySender(id) {
          if (++checks === 2) {
            await store.disable(link, wallet.walletId);
            await store.enable(link, wallet);
          }
          return pairing.bySender(id);
        },
      },
      botId,
      balance: async () => assert.fail(),
      manual: async () => null,
      receipts: worker().history,
      send: async (_, text) => {
        replies.push(text);
      },
    });
    await bot({
      update_id: 44,
      message: {
        date: Math.floor(Date.now() / 1000),
        message_id: 93,
        chat: { type: "private", id: 1234 },
        from: { is_bot: false, id: 1234 },
        text: "/receipts",
      },
    });
    assert.equal(checks, 2);
    assert.deepEqual(replies, ["No verified trades for your connected wallets yet."]);
  });

  await t.test("delivery rechecks the notification deadline before sending", async (t) => {
    await fill("J");
    const sent: string[] = [];
    // Let the queue claim finish on time. Advance the clock only when
    // PostgreSQL returns the recipient authorization read to the pool.
    const now = Date.now.bind(Date);
    let completed = 0;
    const released = () => {
      completed++;
    };
    pool.on("release", released);
    t.after(() => {
      pool.off("release", released);
    });
    t.mock.method(Date, "now", () => now() + (completed >= 2 ? 301_000 : 0));
    await createReceipts(pool, botId, async (_, text) => {
      sent.push(text);
    }).drain(4, signal);
    assert.equal(completed, 2);
    assert.equal(sent.length, 0);
  });

  await t.test(
    "wallet reactivation, grant replacement and lost primary membership cannot redirect a pending receipt",
    async () => {
      await fill("F");
      assert.ok(await store.disable(link, wallet.walletId));
      assert.ok(await store.enable(link, wallet));
      await worker().drain(4, signal);
      assert.doesNotMatch((await history(link)).text, /confirmed/);
      await fill("G");
      assert.ok(await pairing.revoke(link.grantId));
      link = await connect();
      await worker().drain(4, signal);
      assert.doesNotMatch((await history(link)).text, /confirmed/);
      await fill("H");
      await admin.query(
        "UPDATE social_accounts SET privacy='private', sharing_since=NULL, portfolio_public=false, sui_address=NULL, deleted_at=now() WHERE account_id=$1",
        [account],
      );
      await worker().drain(4, signal);
      assert.doesNotMatch((await history(link)).text, /confirmed/);
      assert.equal(calls.length, 4);
    },
  );
});
