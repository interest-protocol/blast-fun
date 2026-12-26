import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { createPool } from "@blast/core/modules/database/pool.ts";
import { freshTestDatabase } from "../../../packages/core/test/fixtures/modules/database/template.ts";
import { urlAs } from "../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { createAssistant } from "@blast/server/modules/social/telegram/assistant.ts";
import { createTelegramHandler } from "@blast/server/modules/social/telegram/bot.ts";
import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { toBase58 } from "@mysten/sui/utils";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { mainnet } from "@blast/server/modules/social/telegram/signals/source-codec.ts";
import { createMarketSource } from "@blast/server/modules/social/telegram/signals/source.ts";
import { createSignals } from "@blast/server/modules/social/telegram/signals/index.ts";
import { createSignalStore } from "@blast/server/modules/social/telegram/signals/storage.ts";
import { routineHandler } from "@blast/server/modules/social/telegram/routines/index.ts";
import { createRoutineStore } from "@blast/server/modules/social/telegram/routines/storage.ts";
import { wake } from "@blast/server/modules/social/telegram/routines/wake.ts";
import { createDesk } from "@blast/server/modules/social/telegram/desk.ts";
import { createTelegramStore } from "@blast/server/modules/social/telegram/store.ts";
import {
  createTrialStore,
  trialInvites,
} from "@blast/server/modules/social/telegram/trial-store.ts";
import { provider } from "./stream-fixture.mjs";
import { runtime } from "./runtime.mjs";
import "./paper-journey.mjs";

test("linked Telegram chat to agent, token cap, prepaid choice, actual usage and disconnect", async (t) => {
  const {
    client: agent,
    calls,
    restart,
  } = await runtime(t, (body) => provider(body, { id: "gen-explain" }));
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  const payment = createPool(urlAs(db.url, "blast_telegram_payment"));
  t.after(async () => {
    await Promise.all([pool.end(), admin.end(), payment.end()]);
    await db.drop();
  });
  const account = randomUUID();
  const wallet = "0x" + "1".repeat(64);
  await admin.query(
    "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,'did:privy:test','pilot_case')",
    [account],
  );
  await admin.query(
    "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:test',$1)",
    [wallet],
  );
  const store = createTelegramStore(pool, "101", {
    async revoke(grant) {
      await agent.revoke(grant);
      throw new Error("lost acknowledgement");
    },
  });
  const invited = new Set(trialInvites());
  const access = createTrialStore(pool, "101", invited);
  const challenge = await store.start(account, wallet);
  const code = await store.issueCode(challenge, "42");
  assert.ok(await store.confirm(account, wallet, challenge, code));
  const link = await store.bySender("42");
  const sent = [];
  const drafts = [];
  const launch = {
    symbol: "CAT",
    launchId: "0x" + "a".repeat(64),
    coinType: "0x" + "b".repeat(64) + "::cat::CAT",
  };
  const routines = createRoutineStore(pool, "101");
  let sellOutput = "0.99";
  const services = {
    access,
    catalog: {
      latest: async () => [launch],
      find: async (query) => (query === "CAT" ? [launch] : []),
    },
    market: {
      read: async (id) => {
        assert.equal(id, launch.launchId);
        return {
          ...launch,
          lifecycle: "Live",
          checkpoint: "105",
          decimals: 9,
          launch: { virtualQuote: 1n, realQuoteReserve: 1n, memeReserve: 4n },
          asOf: new Date().toISOString(),
        };
      },
      quote: (_, side, amount) =>
        side === "sell"
          ? { input: amount, output: sellOutput, minimum: "0", fee: "0.001" }
          : { input: "0.1", output: "10", minimum: "9.9", fee: "0.001" },
    },
    send: async (id, text, buttons) => {
      assert.equal(id, "42");
      sent.push({ text, buttons });
    },
  };
  const watches = createSignalStore(pool, "101");
  const signals = createSignals({ ...services, store: watches });
  const reminders = routineHandler(routines, services);
  const desk = createDesk({
    balance: async () => ({
      total: "0",
      coins: "0",
      addressBalance: "0",
      checkpoint: "321",
      asOf: "test",
    }),
    agent,
    access,
    assistant: createAssistant({}, fetch, agent),
    catalog: services.catalog,
    market: services.market,
    routines: async (request) => (await signals.handle(request)) ?? reminders(request),
  });
  const handle = createTelegramHandler({
    sendMessageDraft: async (id, _draft, text) => {
      assert.equal(id, "42");
      drafts.push(text);
    },
    manual: desk,
    store,
    botId: "101",
    send: services.send,
  });
  let seq = 0;
  async function ask(text, tap = false) {
    const from = { id: 42, is_bot: false };
    const common = {
      chat: { id: 42, type: "private" },
      message_id: ++seq,
      date: Math.floor(Date.now() / 1000),
    };
    const event = tap
      ? {
          callback_query: {
            id: String(seq),
            data: text,
            from,
            message: {
              ...common,
              from: { id: 101, is_bot: true },
              reply_markup: {
                inline_keyboard: sent
                  .at(-1)
                  .buttons.map((row) => row.map((b) => ({ callback_data: b.data }))),
              },
            },
          },
        }
      : { message: { ...common, text, from } };
    const count = sent.length;
    await handle({ update_id: seq, ...event });
    await handle({ update_id: seq, ...event });
    assert.equal(sent.length, count + 1);
    return sent.at(-1).text;
  }

  assert.match(await ask("/balance"), /0 SUI/);
  assert.match(await ask("/start"), /invite-only/);
  assert.match(await ask("show latest launches"), /invite-only/);
  assert.equal(calls.length, 0);
  invited.add("42");
  assert.match(await ask("/start"), /3 days free/);
  assert.match(await ask("trial", true), /100,000/);
  function tap(prefix) {
    const button = sent
      .at(-1)
      .buttons.flat()
      .find(({ data }) => data.startsWith(prefix));
    assert.ok(button, prefix);
    return ask(button.data, true);
  }
  assert.match(await ask("watch CAT"), /Which signal/);
  assert.match(await tap("g:buy:"), /Review watch/);
  assert.equal((await watches.list(link)).length, 0);
  assert.match(await tap("s:approve:"), /Waiting for live/);
  assert.match(await ask("/watchlist"), /CAT.*Alert/);
  const at = Date.now() + 100;
  const trade = {
    ...launch,
    venue: "blast",
    at,
    checkpoint: 99,
    kind: "buy",
    mist: "2000000000",
    id: "trade:0",
    price: "0.1",
  };
  const signingKey = "a".repeat(64);
  const receive = createMarketSource({ token: "fixture", signingKey, accept: signals.accept });
  const buy = launchpadEventBcs.Bought.serialize({
    launch_id: launch.launchId,
    meme_reserve: 999n,
    real_quote_reserve: 3000000000n,
    protocol_quote_fee: 3n,
    creator_quote_fee: 2n,
    creator_meme_fee: 0n,
    protocol_meme_fee: 0n,
    quote_in: 2000000000n,
    meme_out_gross: 9n,
    meme_out_net: 9n,
    quote_refund: 0n,
  }).toBase64();
  function frame(checkpoint) {
    const type =
      mainnet.packages.launchpad.originalPackageId +
      "::events::Bought<" +
      launch.coinType +
      "," +
      SUI_COIN_TYPE +
      ">";
    const transaction = {
      position: 1,
      digest: toBase58(new Uint8Array(32).fill(3)),
      events: [{ index: 0, venue: "blast", type, sender: wallet, bcs: buy }],
    };
    const frame = JSON.stringify({
      version: 2,
      kind: "market",
      chain: mainnet.chainIdentifier,
      checkpoint: String(checkpoint),
      timestampMs: at,
      complete: true,
      transactions: checkpoint === 98 ? [] : [transaction],
    });
    const mac = createHmac("sha256", signingKey)
      .update("launch-v1\n" + frame)
      .digest("base64");
    return new Request("https://fixture.invalid", {
      method: "POST",
      headers: { authorization: "Bearer fixture" },
      body: JSON.stringify({ frame, mac }),
    });
  }
  assert.equal((await receive(frame(98))).status, 202);
  assert.equal((await receive(frame(99))).status, 202);
  assert.equal((await receive(frame(99))).status, 409);
  const count = sent.length;
  await Promise.all([signals.drain(), signals.drain()]);
  assert.equal(sent.length, count + 1);
  assert.match(sent.at(-1).text, /Buy 2 SUI/);
  assert.match(await ask("What did I miss?"), /Buy 2 SUI/);
  assert.match(
    await ask("buy 0.1 SUI of CAT every minute 3 times with 0.5% slippage"),
    /Review paper plan/,
  );
  assert.match(await tap("s:approve:"), /Saved/);
  await signals.drain();
  assert.match(sent.at(-1).text, /Minimum 9.95 tokens/);
  assert.match(await ask("/stopbuys"), /Paused 1/);
  assert.match(await ask("limit sell 10 CAT at 0.1 SUI"), /slippage/i);
  assert.match(await ask("limit sell 10 CAT at 0.1 SUI with 1% slippage"), /Review paper plan/);
  assert.match(await tap("s:cancel:"), /cancelled/);
  assert.equal((await watches.list(link)).length, 2);
  assert.match(await ask("limit sell 10 CAT at 0.1 SUI with 1% slippage"), /Review paper plan/);
  assert.match(await tap("s:approve:"), /Saved/);
  async function observeSale(checkpoint) {
    const timestamp = Math.max(Date.now() + 1, at + checkpoint);
    const sale = { ...trade, at: timestamp, checkpoint, kind: "sell", id: "trade:" + checkpoint };
    await signals.accept({ checkpoint, at: timestamp, complete: true, gap: false, events: [sale] });
    await signals.drain();
  }
  await observeSale(100);
  assert.match(await ask("/history"), /Waiting for another qualifying quote/);
  assert.equal((await watches.list(link)).length, 3);
  sellOutput = "1.001";
  await observeSale(101);
  assert.match(sent.at(-1).text, /Minimum 1 SUI/);
  assert.equal((await watches.list(link)).length, 2);
  assert.match(await ask("/saved"), /empty/);
  assert.match(await ask("buy 0.1 SUI of CAT every day"), /Nothing scheduled/);
  assert.equal((await routines.list(link)).length, 0);
  assert.match(await ask(sent.at(-1).buttons[0][0].data, true), /No automatic trades/);
  assert.equal((await routines.list(link)).length, 1);
  await admin.query("UPDATE social_telegram_routines SET next_at=now() WHERE grant_id=$1", [
    link.grantId,
  ]);
  const before = sent.length;
  const signal = new AbortController().signal;
  await Promise.all([wake(routines, services, signal), wake(routines, services, signal)]);
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1).text, /DCA reminder/);
  assert.match(await ask(sent.at(-1).buttons[0][0].data, true), /No order placed/);
  assert.match(await ask("How much is $CAT?"), /Curve price/);
  assert.equal(calls.length, 0);
  await restart();
  assert.match(await ask("Buy it for 0.1 SUI"), /No order placed/);
  assert.equal(calls[0].body.model, "anthropic/claude-haiku-5.5");
  assert.equal((await access.status(link)).remaining, 99500);
  assert.equal(JSON.stringify(calls).includes(wallet), false);
  invited.clear();
  assert.match(await ask("show latest launches"), /invite-only/);
  assert.equal(calls.length, 1);
  invited.add("42");
  await admin.query(
    "UPDATE social_telegram_ai_access SET created_at=now()-interval '73 hours' WHERE account_id=$1",
    [account],
  );
  assert.match(await ask("show latest launches"), /access paused/);
  assert.equal(calls.length, 1);
  const credit =
    "INSERT INTO social_telegram_ai_credits(payment_id,account_id,amount_usd) VALUES ('test1',$1,20) ON CONFLICT DO NOTHING";
  await assert.rejects(pool.query(credit, [account]), { code: "42501" });
  await payment.query(credit, [account]);
  await payment.query(credit, [account]);
  assert.match(await ask("/status"), /18\.000000 available.*2\.00 held/);
  assert.match(await ask("model:deepseek", true), /DeepSeek/);
  assert.match(await ask("show latest launches"), /Latest on Blast/);
  assert.equal(calls[1].body.model, "deepseek/deepseek-v4.1-flash-1017");
  assert.equal((await access.status(link)).remaining, 17.99994);
  assert.match(await ask("check provider"), /No usage charged/);
  assert.equal((await access.status(link)).remaining, 17.99994);
  await payment.query("INSERT INTO social_telegram_ai_releases(payment_id) VALUES ('test1')");
  assert.equal((await access.status(link)).remaining, 19.99994);
  assert.match(await ask("Explain slippage"), /Slippage is/);
  assert.ok(drafts.some((text) => text.includes("Slippage")));
  assert.equal((await access.status(link)).remaining, 19.99988);
  assert.equal(calls.at(-1).body.stream, true);
  assert.match(await ask("/disconnect"), /Disconnected/);
  assert.equal(await store.bySender("42"), null);
  const due = await admin.query(
    "UPDATE social_telegram_revocations SET retry_at = now() WHERE grant_id = $1",
    [link.grantId],
  );
  assert.equal(due.rowCount, 1);
  await restart();
  await createTelegramStore(pool, "101", agent).retryRevocations(1);
  for (const table of [
    "social_telegram_revocations",
    "social_telegram_routines",
    "social_telegram_watchlist",
    "social_telegram_signal_rules",
    "social_telegram_signal_jobs",
  ]) {
    assert.equal(
      (await admin.query("SELECT 1 FROM " + table + " WHERE grant_id=$1", [link.grantId])).rowCount,
      0,
    );
  }
  assert.equal(await agent.focus(link.grantId, launch.launchId), false);
  assert.match(await ask("show latest launches"), /connect Telegram/);
  assert.equal(calls.length, 4);
});
