import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { BotReply } from "../bot.ts";
import type { Market } from "../market.ts";
import { triggered, watchlist } from "./cards.ts";
import { routineHandler, type RoutineDependencies } from "./index.ts";
import { parseRoutine } from "./parse.ts";
import type { Coin, Routine, RoutineStore } from "./types.ts";
import { wake } from "./wake.ts";

const coin = { launchId: "0x" + "a".repeat(64), symbol: "CAT" };
const coinType = "0x" + "b".repeat(64) + "::cat::CAT";
const link = {
  grantId: randomUUID(),
  accountId: randomUUID(),
  address: coin.launchId,
  telegramId: "123",
  linkedAtMs: 1,
};

function fixture() {
  const market = {
    ...coin,
    coinType,
    lifecycle: "Live",
    asOf: new Date().toISOString(),
    checkpoint: "100",
    decimals: 6,
    launch: { virtualQuote: 1n, realQuoteReserve: 1n, memeReserve: 4n },
  } as Market;
  const state = {
    live: true,
    entitled: true,
    held: false,
    ambiguous: false,
    output: "50",
    sent: [] as BotReply[],
    active: [] as Routine[],
    drafts: [] as Routine[],
    coins: [] as Coin[],
  };
  const store: RoutineStore = {
    async draft(_, input) {
      const row = { ...input, id: randomUUID(), nextAtMs: Date.now() };
      state.drafts.push(row);
      return row;
    },
    async approve(_, id) {
      const plan = state.drafts.find((item) => item.id === id);
      if (!plan) return null;
      state.drafts = [];
      state.active.push(plan);
      return plan;
    },
    async current(_, id) {
      return state.live && state.active.some((item) => item.id === id);
    },
    async cancel(_, id) {
      state.active = state.active.filter((item) => item.id !== id);
      state.drafts = state.drafts.filter((item) => item.id !== id);
      return true;
    },
    async list() {
      return state.active;
    },
    async claim() {
      return state.active.map((routine) => ({ routine, link }));
    },
    async watch(_, item) {
      state.coins.push(item);
      return true;
    },
    async unwatch(_, id) {
      state.coins = state.coins.filter((item) => item.launchId !== id);
      return true;
    },
    async watchlist() {
      return state.coins;
    },
  };
  const tools: RoutineDependencies = {
    access: {
      canUse: async () => state.entitled && !state.held,
      deliveryAccess: async () => !state.entitled ? "denied" : state.held ? "held" : "ready",
    },
    catalog: { find: async () => Array(state.ambiguous ? 2 : 1).fill({ ...coin, coinType }) },
    market: {
      read: async () => market,
      quote: (_, side, input) => {
        assert.equal(side, "buy");
        return { input, output: state.output, minimum: "49.5", fee: "0.01 SUI" };
      },
    },
    async send(sender, text, buttons) {
      assert.equal(sender, link.telegramId);
      state.sent.push({ text, buttons });
    },
  };
  const handle = routineHandler(store, tools);
  const ask = (text: string, callback = false, sender = link.telegramId) =>
    handle({ text, callback, sender, link, messageId: 1 });
  return {
    state,
    tools,
    market,
    ask,
    tick: () => wake(store, tools, new AbortController().signal),
  };
}

test("plain requests preserve the unit and interval and no model can turn extra conditions into a plan", () => {
  assert.deepEqual(parseRoutine("Buy 1 SUI of $CAT every day", false), {
    kind: "dca",
    amount: "1",
    query: "CAT",
    intervalMinutes: 1440,
  });
  assert.deepEqual(parseRoutine("dca .10 SUI in CAT every 2 hours", false), {
    kind: "dca",
    amount: "0.1",
    query: "CAT",
    intervalMinutes: 120,
  });
  for (const text of [
    "buy 0 SUI of CAT every day",
    "buy 0.0000000001 SUI of CAT every day",
    "buy 1 USDC of CAT every hour",
    "buy 1 SUI of CAT every 4 minutes",
    "buy 1 SUI of CAT every day if up",
    "alert CAT above 0 SUI",
    "alert CAT above 1 USD",
    "watch CAT and DOG",
  ]) {
    assert.equal(parseRoutine(text, false)?.kind, "help");
  }
  for (const text of ["/alerts", "/alerts off", "buy 1 SUI of CAT", "r:approve:" + randomUUID()]) {
    assert.equal(parseRoutine(text, false), null);
  }
});

test("private watchlist handles ambiguous symbols and uses exact, bounded callbacks", async () => {
  const { ask, state } = fixture();
  assert.equal(await ask("watch CAT", false, "456"), null);
  state.ambiguous = true;
  await ask("watch CAT");
  assert.equal(state.coins.length, 0);
  state.ambiguous = false;
  await ask("watch CAT");
  assert.deepEqual(state.coins, [coin]);
  const list = await ask("/watchlist");
  const remove = list!.buttons![0][1].data;
  await ask(remove, true);
  assert.equal(state.coins.length, 0);
  for (const page of [0, 1, 2]) {
    const buttons = watchlist(Array(20).fill(coin), page).buttons!;
    assert.ok(
      buttons.length <= 12 && buttons.flat().every((item) => Buffer.byteLength(item.data) <= 64),
    );
  }
});

test("explicit approval starts DCA reminders, each tick and preview obtains a new quote, cancellation works after expiry", async () => {
  const { ask, tick, state } = fixture();
  const draft = await ask("buy 1 SUI of CAT every day");
  assert.match(draft!.text, /No automatic purchases/);
  const approve = draft!.buttons![0][0].data;
  await tick();
  assert.equal(state.sent.length, 0);
  await ask(approve, false);
  assert.equal(state.active.length, 0);
  await ask(approve, true);
  await ask(approve, true);
  assert.equal(state.active.length, 1);
  state.output = "55";
  await tick();
  assert.match(state.sent[0].text, /Estimated 55 CAT/);
  state.output = "60";
  const view = await ask(state.sent[0].buttons![0][0].data, true);
  assert.match(view!.text, /Estimated 60 CAT/);
  state.entitled = false;
  await tick();
  assert.equal(state.sent.length, 1);
  const list = await ask("review alerts");
  await ask(list!.buttons![0][0].data, true);
  assert.equal(state.active.length, 0);
});

test("pending chat holds preserve due reminders and one-shot alerts without bypassing revocation", async () => {
  const { ask, tick, state } = fixture();
  for (const prompt of [
    "buy 1 SUI of CAT every day",
    "alert me when $CAT drops below 0.00051 SUI",
  ]) {
    const draft = await ask(prompt);
    await ask(draft!.buttons![0][0].data, true);
  }
  state.held = true;
  await tick();
  assert.equal(state.sent.length, 2);
  assert.match(state.sent[0].text, /Estimated 50 CAT/);
  assert.match(state.sent[1].text, /0.0005 SUI per token/);
  assert.equal(state.active.length, 1);
  state.live = false;
  await tick();
  assert.equal(state.sent.length, 2);
  state.live = true;
  state.entitled = false;
  await tick();
  assert.equal(state.sent.length, 2);
});

test("price thresholds compare whole units exactly, equality is excluded and a triggered alert sends once", async () => {
  const { market, ask, tick, state } = fixture();
  const plan = { ...coin, kind: "price" as const, direction: "above" as const };
  assert.equal(triggered(market, { ...plan, price: "0.0005" }), false);
  assert.equal(triggered(market, { ...plan, price: "0.000499999999999999999999" }), true);
  const draft = await ask("alert me when $CAT drops below 0.00051 SUI");
  await ask(draft!.buttons![0][0].data, true);
  await tick();
  await tick();
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].text, /0.0005 SUI per token/);
  assert.equal(state.active.length, 0);
});

test("revoked grants and entitlement changes during quote lookup prevent delivery", async () => {
  const { ask, tick, tools, state, market } = fixture();
  const draft = await ask("buy 1 SUI of CAT every day");
  await ask(draft!.buttons![0][0].data, true);
  state.live = false;
  await tick();
  state.live = true;
  tools.market.read = async () => {
    state.entitled = false;
    return market;
  };
  await tick();
  assert.equal(state.sent.length, 0);
});

test("losing access during a price check leaves the alert intact", async () => {
  const { ask, tick, tools, state, market } = fixture();
  const draft = await ask("alert me when $CAT drops below 0.00051 SUI");
  await ask(draft!.buttons![0][0].data, true);
  tools.market.read = async () => {
    state.entitled = false;
    return market;
  };
  await tick();
  assert.equal(state.sent.length, 0);
  assert.equal(state.active.length, 1);
});
