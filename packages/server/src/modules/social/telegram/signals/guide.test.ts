import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { buttons } from "../bot-wire.ts";
import type { BotReply } from "../bot.ts";
import { encode } from "../chat/cards.ts";
import type { Market } from "../market.ts";
import { checkLifecycle, createGuide } from "./guide.ts";
import type { Rule, SavedRule, SignalStore } from "./types.ts";

const address = (c: string) => "0x" + c.repeat(64);
const link = {
  grantId: randomUUID(),
  accountId: randomUUID(),
  telegramId: "123",
  address: address("1"),
  linkedAtMs: 1,
};
const cat = (c: string) => ({
  symbol: "CAT",
  launchId: address(c),
  coinType: address(c) + "::cat::CAT",
});
const alert: Rule = {
  scope: { venues: ["blast"] },
  condition: { kind: "created" },
  action: { kind: "notify" },
};

function setup() {
  const state = {
    allowed: true,
    matches: [cat("a")],
    items: [] as SavedRule[],
    lifecycle: "Live" as Market["lifecycle"],
  };
  const store: SignalStore = {
    async draft(owner, input) {
      assert.deepEqual(owner, link);
      const item: SavedRule = { ...input, state: "draft", id: randomUUID(), createdAt: 1 };
      state.items.push(item);
      return item;
    },
    async approve(owner, id) {
      const item = await store.get(owner, id);
      if (!item || item.state !== "draft") return null;
      item.state = "active";
      return item;
    },
    async get(owner, id) {
      assert.deepEqual(owner, link);
      return state.items.find((item) => item.id === id) ?? null;
    },
    async list(owner) {
      assert.deepEqual(owner, link);
      return state.items.filter((item) => item.state === "active" || item.state === "paused");
    },
    async set(owner, id, next) {
      const item = await store.get(owner, id);
      if (!item) return false;
      item.state = next === "cancelled" ? "complete" : next;
      return true;
    },
    cancelDraft: async () => false,
    pauseBuys: async () => 0,
    subscriptions: async () => [],
    enqueue: async () => false,
    current: async () => false,
    claim: async () => [],
    finish: async () => false,
    defer: async () => false,
    history: async () => [],
  };
  const market = {
    read: async (id: string) => ({ ...cat(id.slice(-1)), lifecycle: state.lifecycle }),
  };
  const guide = createGuide({
    store,
    access: { canUse: async () => state.allowed },
    catalog: { find: async () => state.matches },
    market,
  });
  const request = (text: string, callback = false, sender = link.telegramId) =>
    guide({ text, callback, messageId: 1, sender, link });
  async function send(text: string, callback = false) {
    const reply = await request(text, callback);
    assert.ok(reply, text);
    buttons.parse(reply.buttons);
    assert.ok(reply.text.length <= 4096);
    return reply;
  }
  return { state, market, store, request, send, tap: (text: string) => send(text, true) };
}

function find(reply: BotReply, prefix: string) {
  const action = reply.buttons?.flat().find((button) => button.data.startsWith(prefix));
  assert.ok(action, prefix);
  return action.data;
}

test("watching a ticker or card offers choices, then independent reviews on the exact launch", async () => {
  const { state, store, send, tap } = setup();
  const picker = await send("watch $cat");
  assert.ok(picker.text.includes(cat("a").coinType));
  assert.deepEqual(await tap("r:watch:" + encode(address("a"))), picker);
  assert.equal(state.items.length, 0);
  const review = await tap(find(picker, "g:early:"));
  assert.match(review.text, /100 SUI per wallet/);
  const first = state.items[0];
  assert.deepEqual(first.condition, { kind: "buyers", count: 2, minSui: "100", minutes: 10 });
  assert.equal(first.state, "draft");
  assert.equal(find(review, "s:approve:"), "s:approve:" + first.id);
  await store.approve(link, first.id);
  const more = await tap("g:more:" + first.id);
  await tap(find(more, "g:devsell:"));
  assert.deepEqual(state.items[1].scope, first.scope);
  assert.equal(state.items[1].condition.kind, "creatorSell");
  assert.equal(state.items[1].state, "draft");
  assert.equal(first.state, "active");
  const detail = await tap("g:view:" + first.id);
  assert.equal(find(detail, "s:auto:"), "s:auto:" + first.id);
});

test("ticker collisions require a specific choice and foreign catalog matches are excluded", async () => {
  const { state, send, tap } = setup();
  state.matches.push(cat("b"));
  const duplicate = await send("watch CAT for price above .01 SUI");
  assert.match(duplicate.text, /Several/);
  assert.equal(state.items.length, 0);
  const picker = await tap(find(duplicate, "r:watch:" + encode(address("b"))));
  await tap(find(picker, "g:all:"));
  assert.equal(state.items[0].scope.launchId, address("b"));
  assert.match((await send("watch DOG")).text, /couldn’t find/);
  await send("watch " + cat("a").coinType + " for price above .01 SUI");
  assert.deepEqual(state.items[1].condition, { kind: "above", price: "0.01" });
});

test("pad choices and aliases have the same scope, with lifecycle restrictions and a noise warning", async () => {
  const { state, send, tap } = setup();
  const empty = await tap("g:launch");
  const selected = await tap(find(empty, "g:pads:b"));
  const blast = await tap(find(selected, "g:select:b"));
  assert.deepEqual(blast, await send("watch blast"));
  await tap(find(blast, "g:bond:"));
  assert.equal(state.items[0].condition.kind, "bonded");
  const all = await tap("g:select:bsp");
  assert.deepEqual(all, await send("watch Blast, SuiPump and Popper"));
  assert.deepEqual(all, await send("watch Popular + Pump + Blast"));
  assert.match(all.text, /noisy/);
  await tap(find(all, "g:new:"));
  assert.deepEqual(state.items[1].scope.venues, ["blast", "suipump", "popular"]);
  assert.match((await tap("g:bond:sp")).text, /unavailable/);
  assert.equal(state.items.length, 2);
});

test("buyer amounts are per wallet and aggregate volume is a separate rule", async () => {
  const { send, state } = setup();
  await send("Watch Blast for 2 unique buyers of at least 100 SUI each in the first 10m");
  await send("watch CAT for 100 SUI volume in the first 5 minutes");
  await send("watch Blast for 2 buyers and 100 SUI volume in the first 10m");
  await send("watch Blast for 10 SUI volume in the first 61m");
  assert.deepEqual(
    state.items.map((item) => item.condition),
    [
      { kind: "buyers", count: 2, minSui: "100", minutes: 10 },
      { kind: "volume", minSui: "100", minutes: 5 },
    ],
  );
});

test("watchlist fits Telegram at capacity and grants control over each alert and paper trade", async () => {
  const { send, tap, store, state } = setup();
  for (let i = 0; i < 10; i++) {
    const draft = await store.draft(
      link,
      i === 0
        ? {
            ...alert,
            action: {
              kind: "paperBuy",
              amount: "1",
              slippageBps: 100,
              count: 1,
              intervalMinutes: 0,
            },
          }
        : alert,
    );
    assert.ok(draft);
    await store.approve(link, draft.id);
  }
  const list = await send("/watchlist");
  assert.deepEqual(await send("/watches"), list);
  assert.deepEqual(await tap("r:watchlist"), list);
  assert.match(list.text, /Paper trade/);
  assert.match(list.text, /10\./);
  assert.equal(list.buttons?.length, 12);
  const paused = await tap(find(list, "g:pause:"));
  assert.match(paused.text, /paused/);
  const resumed = await tap(find(paused, "g:resume:"));
  assert.match(resumed.text, /active/);
  assert.equal(
    resumed.buttons?.flat().some((b) => b.data.startsWith("s:auto:")),
    false,
  );
  state.allowed = false;
  await tap(find(resumed, "g:pause:"));
  assert.match((await tap(find(paused, "g:resume:"))).text, /status/);
  assert.match((await tap(find(paused, "g:stop:"))).text, /stopped/);
  assert.equal((await store.list(link)).length, 9);
  assert.match((await send("watch CAT")).text, /status/);
});

test("mutations require the matching Telegram sender, an active rule and an actual callback", async () => {
  const { store, request, tap } = setup();
  const item = await store.draft(link, alert);
  assert.ok(item);
  const stop = "g:stop:" + item.id;
  assert.match((await tap(stop)).text, /changed/);
  await store.approve(link, item.id);
  assert.equal(await request(stop, true, "999"), null);
  assert.equal(await request(stop, false), null);
  assert.equal(item.state, "active");
  assert.equal(await request("s:auto:" + item.id, true), null);
  assert.equal(await request("/saved"), null);
  assert.equal(await request("/alerts"), null);
});

test("every selected launchpad needs to support a signal in cards, callbacks and typed watches", async () => {
  const { send, tap, state } = setup();
  for (const [pad, key] of [
    ["SuiPump", "s"],
    ["Popular", "p"],
    ["Blast and Popular", "bp"],
  ]) {
    const picker = await send("watch " + pad);
    for (const action of ["volume", "early", "open", "up", "down"]) {
      assert.equal(
        picker.buttons?.flat().some((b) => b.data.startsWith("g:" + action + ":")),
        false,
      );
      assert.match((await tap("g:" + action + ":" + key)).text, /unavailable/);
    }
    for (const condition of [
      "100 SUI volume in the first 10m",
      "2 buyers at 100 SUI each in the first 10m",
      "price above 0.0001 SUI",
    ]) {
      assert.match((await send("watch " + pad + " for " + condition)).text, /unavailable/);
    }
    for (const action of ["bond", "liquidity"]) {
      assert.equal(
        picker.buttons?.flat().some((b) => b.data.startsWith("g:" + action + ":")),
        key === "s",
      );
    }
    for (const action of ["migrate", "all", "devsell", "smart", "double"]) {
      assert.equal(find(picker, "g:" + action + ":"), "g:" + action + ":" + key);
    }
  }
  assert.equal(state.items.length, 0);
});

test("every displayed watch example can be sent back to the guide", async () => {
  const { send, tap, state } = setup();
  const home = await send("/watch");
  const examples = await tap(find(home, "g:examples"));
  for (const prompt of examples.text.split("\n").filter((line) => line.startsWith("Watch "))) {
    assert.match((await send(prompt)).text, /Which signal|Review watch/);
  }
  assert.equal(state.items.length, 5);
  assert.ok(state.items.every((item) => item.state === "draft" && item.action.kind === "notify"));
});

test("custom trade size and percentage changes keep exact thresholds", async () => {
  const { state, send } = setup();
  await send("Watch CAT for sells of at least 50 SUI");
  await send("Watch CAT for volume up 10% in 5 minutes");
  await send("Watch CAT for price down 1.25% over 1m");
  assert.deepEqual(
    state.items.map((x) => x.condition),
    [
      { kind: "sell", minSui: "50" },
      { kind: "volumeRise", bps: 1000, minutes: 5 },
      { kind: "drop", bps: 125, minutes: 1 },
    ],
  );
});

test("an opening watch remains available for a pad but closes for a coin when trading starts", async () => {
  const { state, market, send, tap } = setup();
  state.lifecycle = "OpeningRound";
  const opening = find(await send("watch " + address("a")), "g:open:");
  await tap(opening);
  const [draft] = state.items;
  assert.equal(draft.condition.kind, "open");
  assert.equal(await checkLifecycle(market, draft), null);

  state.lifecycle = "Live";
  const card = await send("watch CAT");
  assert.equal(
    card.buttons?.flat().some((b) => b.data.startsWith("g:open:")),
    false,
  );
  assert.ok(find(card, "g:buy:"));
  assert.match((await send("watch CAT for opened")).text, /already opened/);
  assert.match((await tap(opening)).text, /already opened/);
  assert.ok(await checkLifecycle(market, draft));
  assert.equal(state.items.length, 1);
  assert.ok(find(await send("watch Blast"), "g:open:"));
});

test("a bonded curve only offers migration and rejects stale trade callbacks, drafts and resumes", async () => {
  const { state, market, send, tap, store } = setup();
  const id = address("a");
  const trade = find(await send("watch " + id), "g:buy:");
  await tap(trade);
  const [draft] = state.items;
  await store.approve(link, draft.id);
  await tap("g:pause:" + draft.id);

  state.lifecycle = "MigrationReady";
  const card = await send("watch " + id);
  const migrate = find(card, "g:migrate:");
  assert.deepEqual(
    card.buttons?.flat().map((b) => b.data),
    [migrate, "g:list", "g:examples"],
  );
  assert.deepEqual(await tap(trade), card);
  assert.deepEqual(await send("watch " + id + " for creator sells"), card);
  assert.match((await tap("g:resume:" + draft.id)).text, /no longer/);
  assert.equal(draft.state, "paused");
  assert.equal(state.items.length, 1);

  await tap(migrate);
  const migration = state.items[1];
  assert.equal(migration.condition.kind, "migrated");
  assert.equal(await checkLifecycle(market, migration), null);
  state.lifecycle = "Migrated";
  assert.ok(await checkLifecycle(market, migration));
  await tap(migrate);
  assert.equal(state.items.length, 2);
});
