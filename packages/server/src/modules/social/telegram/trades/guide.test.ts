import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId as deriveLaunch, memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { createTelegramHandler, type BotReply, type ManualRequest } from "../bot.ts";
import { encode } from "../chat/cards.ts";
import type { Order } from "../manual-store.ts";
import type { Market } from "../market.ts";
import type { AiWallet } from "../wallet/index.ts";
import { createTradeGuide } from "./guide.ts";

const address = (c: string) => "0x" + c.repeat(64);
const link = {
  accountId: randomUUID(),
  address: address("1"),
  telegramId: "54321",
  grantId: randomUUID(),
  linkedAtMs: 1,
};
const ai: AiWallet = {
  address: address("2"),
  network: "sui:mainnet",
  balanceMist: null,
  depositEnabled: false,
  tradingEnabled: false,
};
const coinType = address("3") + "::cat::CAT";
const launchId = deriveLaunch(launchpadDeployment(getBlastDeployment("mainnet")), coinType);
const key = encode(launchId);
const quote = "t:quote:" + key + ":0.5:50";

function fixture() {
  const state = {
    order: null as Order | null,
    wallet: ai as AiWallet | null,
    output: "100",
    market: {
      coinType,
      launchId,
      symbol: "CAT",
      decimals: 6,
      checkpoint: "199",
      lifecycle: "Live",
      asOf: new Date().toISOString(),
      launch: {
        objectId: launchId,
        memeType: coinType,
        quoteType: SUI_COIN_TYPE,
        lifecycle: "Live",
        publicStartMs: 1n,
        atomicSupply: memeAtomicSupply(6),
      } as Market["launch"],
    } satisfies Market,
    allowed: true,
    walletVerified: true,
    onMarketRead: () => {},
    onClaim: () => {},
    failedRead: false,
    record: true,
    finishes: [] as string[],
    requestId: "",
  };
  const handle = createTradeGuide({
    market: {
      async read() {
        state.onMarketRead();
        if (state.failedRead) {
          throw new Error("sensitive provider details");
        }
        return state.market;
      },
      quote(_coin, _side, input) {
        return { input, output: state.output, minimum: "99", fee: "0 SUI" };
      },
    },
    access: {
      async canUse() {
        return state.allowed;
      },
    },
    wallet: async () => state.wallet,
    store: {
      async create(_, input, id) {
        state.requestId = id;
        state.order = {
          ...input,
          id: randomUUID(),
          status: "open",
          digest: null,
          expiresAtMs: Date.now() + 59_000,
        };
        return state.order;
      },
      async get(_, id) {
        return state.order?.id === id ? state.order : null;
      },
      async reviewPaper(_, id, expected = "open") {
        if (!state.walletVerified || state.order?.id !== id || state.order.status !== expected) {
          return false;
        }
        state.order = { ...state.order, status: "reviewed" };
        return true;
      },
      async claimPaper(_, id) {
        if (state.order?.id !== id || state.order.status !== "reviewed") {
          return null;
        }
        state.onClaim();
        state.order = { ...state.order, status: "simulating" };
        return state.order;
      },
      async cancel(_, id) {
        if (state.order?.id !== id || !["open", "reviewed"].includes(state.order.status)) {
          return false;
        }
        state.order = { ...state.order, status: "cancelled" };
        return true;
      },
      async finishPaper(_, id, status, simulation) {
        if (state.order?.id !== id || state.order.status !== "simulating") {
          return false;
        }
        state.finishes.push(status);
        if (!state.record) {
          return false;
        }
        state.order = { ...state.order, status, simulation };
        return true;
      },
    },
  });
  const ask = (text: string, changes?: Partial<ManualRequest>) =>
    handle({ sender: link.telegramId, link, callback: true, messageId: 19, text, ...changes });
  return { state, ask, handle };
}

function button(reply: BotReply | null, label: string) {
  const found = reply?.buttons?.flat().find((button) => button.text === label);
  assert.ok(found, reply?.text);
  assert.ok(Buffer.byteLength(found.data) <= 64);
  return found.data;
}

test("verified Blast alert to exact preview, separate wallet confirmation and one paper receipt", async () => {
  const { state, ask } = fixture();
  const spend = await ask("t:buy:" + key);
  const slips = await ask(button(spend, "0.5 SUI"));
  const preview = await ask(button(slips, "0.5%"));
  assert.match(preview!.text, /Average ≈ 0.005 SUI per token/);
  assert.match(preview!.text, /Minimum 99.5 CAT · Max slippage 0.5%/);
  assert.match(preview!.text, /Expires /);
  assert.ok(preview!.text.includes(coinType));
  assert.ok(!preview?.buttons?.flat().some((b) => b.data.startsWith("t:confirm:")));
  assert.equal(state.order?.mode, "paper");
  assert.equal(state.order?.walletId, "ai-" + link.accountId);
  assert.equal(state.requestId, "paper:" + link.grantId + ":19");
  assert.match((await ask("t:confirm:" + state.order?.id))!.text, /unavailable/);
  assert.equal(state.order?.status, "open");
  const wallet = await ask(button(preview, "Review AI wallet"));
  assert.ok(wallet?.text.includes(ai.address));
  assert.equal(state.order?.status, "reviewed");
  const confirm = button(wallet, "Simulate 0.5 SUI");
  state.output = "99.5";
  const responses = await Promise.all([ask(confirm), ask(confirm)]);
  assert.deepEqual(state.finishes, ["simulated"]);
  assert.deepEqual(state.order?.simulation, { output: "99.5", checkpoint: "199" });
  const receipt = responses.filter((r) => r?.text.includes("Paper buy simulated"));
  assert.equal(receipt.length, 1);
  assert.match(receipt[0]!.text, /0.5 SUI → 99.5 CAT/);
  assert.match(receipt[0]!.text, /No transaction was signed or broadcast/);
  assert.doesNotMatch(receipt[0]!.text, /digest|explorer/i);
});

test("reopening a reviewed card rechecks its wallet verification after the market read", async () => {
  const { state, ask } = fixture();
  const review = button(await ask(quote), "Review AI wallet");
  assert.ok(button(await ask(review), "Simulate 0.5 SUI"));
  assert.ok(button(await ask(review), "Simulate 0.5 SUI"));
  state.onMarketRead = () => {
    state.walletVerified = false;
  };
  const reply = await ask(review);
  assert.match(reply!.text, /unavailable/);
  assert.equal(reply!.buttons?.flat().some((b) => b.data.startsWith("t:confirm:")), false);
});

test("no text, cross-sender, unlinked or malformed callback can open an order", async () => {
  const { state, ask } = fixture();
  for (const change of [{ sender: "4" }, { callback: false }, { link: null }]) {
    assert.equal(await ask(quote, change), null);
  }
  for (const text of [
    quote + ":extra",
    quote.replace("0.5", "2"),
    quote.replace(":50", ":5000"),
    quote.replace(key, encode(address("f"))),
    quote.replace(key, key.slice(0, -1) + "_"),
    "t:live:" + key,
  ]) {
    assert.match((await ask(text))!.text, /unavailable/);
  }
  state.allowed = false;
  assert.match((await ask(quote))!.text, /active trial/);
  assert.equal(state.order, null);
});

test("quote only without a verified separate AI wallet, including the main wallet", async () => {
  const { state, ask } = fixture();
  for (const wallet of [null, { ...ai, address: link.address }, { ...ai, address: "0x1" }]) {
    state.wallet = wallet;
    const card = await ask("t:quote:" + key + ":1:200");
    assert.match(card!.text, /View only/);
    assert.match(card!.text, /Minimum 98 CAT/);
    assert.equal(state.order, null);
  }
});

test("cancel a paper preview after access expires", async () => {
  const { state, ask } = fixture();
  const review = await ask(quote);
  state.allowed = false;
  assert.match((await ask(button(review, "Cancel")))!.text, /cancelled/);
  assert.equal(state.order?.status, "cancelled");
  assert.equal(state.finishes.length, 0);
});

test("no review or confirmation for expired, wrong wallet or live orders", async () => {
  for (const patch of [
    { expiresAtMs: Date.now() - 1 },
    { mode: "live" as const },
    { walletAddress: link.address },
    { minimum: "1" },
  ]) {
    const { state, ask } = fixture();
    const card = await ask(quote);
    state.order = { ...state.order!, ...patch };
    assert.match((await ask(button(card, "Review AI wallet")))!.text, /unavailable/);
    assert.equal(state.finishes.length, 0);
  }
});

test("recheck wallet, access, launch, quote and timing after single-use claim", async () => {
  for (const reason of ["price", "access", "wallet", "stale", "launch", "error"]) {
    const { state, ask } = fixture();
    const wallet = await ask(button(await ask(quote), "Review AI wallet"));
    state.onClaim = () => {
      if (reason === "price") {
        state.output = "99.499999";
      }
      if (reason === "access") {
        state.allowed = false;
      }
      if (reason === "wallet") {
        state.wallet = { ...ai, address: address("7") };
      }
      if (reason === "stale") {
        state.market.asOf = new Date(Date.now() - 16_000).toISOString();
      }
      if (reason === "launch") {
        state.market.launchId = address("9");
      }
      if (reason === "error") {
        state.failedRead = true;
      }
    };
    const reply = await ask(button(wallet, "Simulate 0.5 SUI"));
    assert.deepEqual(state.finishes, ["failed"], reason);
    assert.match(reply!.text, /unavailable/);
    assert.doesNotMatch(reply!.text, /sensitive|simulated/);
  }
});

test("no success receipt if storage cannot verify the final grant", async () => {
  const { state, ask } = fixture();
  const wallet = await ask(button(await ask(quote), "Review AI wallet"));
  state.record = false;
  const reply = await ask(button(wallet, "Simulate 0.5 SUI"));
  assert.match(reply!.text, /unavailable/);
  assert.deepEqual(state.finishes, ["simulated"]);
});

test("private Telegram callback journey rejects a forged confirmation on an earlier card", async () => {
  const { state, handle } = fixture();
  const messages: BotReply[] = [
    { text: "Alert", buttons: [[{ text: "Preview", data: "t:buy:" + key }]] },
  ];
  const bot = createTelegramHandler({
    manual: handle,
    botId: "901",
    store: {
      claim: async () => true,
      bySender: async () => link,
      bySenderForRevocation: async () => null,
      issueCode: async () => null,
      revoke: async () => false,
    },
    balance: async () => {
      throw new Error("unexpected balance lookup");
    },
    send: async (id, text, buttons) => {
      if (id === link.telegramId) messages.push({ text, buttons });
    },
  });
  const sender = Number(link.telegramId);
  let update = 0;
  async function tap(card: BotReply, data: string) {
    await bot({
      update_id: ++update,
      callback_query: {
        id: String(update),
        from: { id: sender, is_bot: false },
        data,
        message: {
          message_id: messages.indexOf(card) + 1,
          from: { id: 901, is_bot: true },
          chat: { id: sender, type: "private" },
          date: Math.floor(Date.now() / 1000),
          reply_markup: {
            inline_keyboard: card.buttons!.map((row) =>
              row.map((b) => ({ text: b.text, callback_data: b.data })),
            ),
          },
        },
      },
    });
  }
  for (const label of ["Preview", "1 SUI", "1%", "Review AI wallet"]) {
    const card = messages.at(-1)!;
    await tap(card, button(card, label));
  }
  const wallet = messages.at(-1)!;
  const confirm = button(wallet, "Simulate 1 SUI");
  await tap(messages[0], confirm);
  assert.equal(messages.length, 5);
  assert.equal(state.finishes.length, 0);
  await tap(wallet, confirm);
  assert.match(messages.at(-1)!.text, /Paper buy simulated/);
});
