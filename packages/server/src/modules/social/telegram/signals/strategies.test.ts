import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Market } from "../market.ts";
import { createMatcher } from "./matcher.ts";
import { createStrategies } from "./strategies.ts";
import type { SavedRule, SignalStore } from "./types.ts";

const coin = {
  launchId: "0x" + "1".repeat(64),
  symbol: "CAT",
  coinType: "0x" + "2".repeat(64) + "::cat::CAT",
};
const link = {
  address: "0x" + "3".repeat(64),
  accountId: randomUUID(),
  grantId: randomUUID(),
  linkedAtMs: 1,
  telegramId: "42",
};

function fixture() {
  const state = {
    canUse: true,
    ambiguous: false,
    approvals: 0,
    drafts: [] as SavedRule[],
    market: { ...coin, lifecycle: "Live", decimals: 6 } as Market,
    source: {
      id: randomUUID(),
      state: "active",
      scope: { venues: ["blast"] },
      action: { kind: "notify" },
      condition: { kind: "buyers", count: 2, minSui: "100", minutes: 10 },
      createdAt: 1,
    } as SavedRule,
  };
  const store: SignalStore = {
    async draft(owner, rule) {
      assert.deepEqual(owner, link);
      const entry: SavedRule = { ...rule, state: "draft", createdAt: Date.now(), id: randomUUID() };
      state.drafts.push(entry);
      return entry;
    },
    async get(owner, id) {
      return owner === link && id === state.source.id ? state.source : null;
    },
    async cancelDraft() {
      return false;
    },
    async pauseBuys() {
      return 0;
    },
    async approve() {
      state.approvals++;
      return null;
    },
    async list() {
      return [];
    },
    async set() {
      return false;
    },
    async subscriptions() {
      return [];
    },
    async enqueue() {
      return false;
    },
    async claim() {
      return [];
    },
    async current() {
      return false;
    },
    async defer() {
      return false;
    },
    async finish() {
      return false;
    },
    async history() {
      return [];
    },
  };
  const handle = createStrategies({
    store,
    access: { canUse: async () => state.canUse },
    catalog: { find: async () => (state.ambiguous ? [coin, coin] : [coin]) },
    market: { read: async () => state.market },
  });
  const ask = (text: string, callback = false, sender = "42") =>
    handle({ link, text, callback, sender, messageId: 1 });
  return { ask, state };
}

test("all plans stop at a scoped review with explicit maximum spend and no real trade", async () => {
  const { ask, state } = fixture();
  const review = await ask(
    "If CAT drops 10% in 5 minutes, buy 10 SUI every minute 6 times with 1% slippage",
  );
  assert.ok(review);
  assert.match(review.text, /Simulation only/);
  assert.match(review.text, /60 SUI/);
  assert.match(review.text, /slippage 1%/);
  assert.ok(review.text.includes(coin.launchId));
  const [draft] = state.drafts;
  assert.equal(draft.state, "draft");
  assert.deepEqual(draft.scope, { launchId: coin.launchId, venues: ["blast"], symbol: "CAT" });
  const approve = "s:approve:" + draft.id;
  assert.ok(review.buttons?.flat().some((item) => item.data === approve));
  assert.equal(await ask(approve, false), null);
  assert.equal(await ask(approve, true), null);
  assert.equal(state.approvals, 0);
});

test("wrong owner, expired access, ambiguous or mismatched markets and unrepresentable amounts cannot draft", async () => {
  const { ask, state } = fixture();
  const sell = (amount: string, asset = "CAT") =>
    "limit sell " + amount + " " + asset + " at .1 SUI with .5% slippage";
  assert.equal(await ask(sell("1"), false, "666"), null);
  state.canUse = false;
  await ask(sell("1"));
  state.canUse = true;
  await ask(sell("1", "DOG"));
  await ask(sell("1", coin.coinType.replace("cat", "dog")));
  await ask(sell("1", link.address));
  await ask(sell(".0000001"));
  await ask(sell("18446744073710"));
  await ask("limit buy .0000000001 SUI of CAT at .1 SUI with 1% slippage");
  state.ambiguous = true;
  await ask(sell("1"));
  state.ambiguous = false;
  const live = state.market;
  state.market = { ...live, lifecycle: "Migrated" };
  await ask(sell("1"));
  state.market = { ...live, coinType: live.coinType.replace("cat", "other") };
  await ask(sell("1"));
  assert.equal(state.drafts.length, 0);
  state.market = live;
  await ask(sell(".000001", coin.launchId));
  await ask(sell("10", coin.coinType));
  assert.equal(state.drafts.length, 2);
});

test("auto-buy copies an active Blast watch only after explicit slippage selection and a fresh lookup", async () => {
  const { ask, state } = fixture();
  const key = "s:auto:" + state.source.id;
  assert.equal(await ask(key), null);
  const card = await ask(key, true);
  assert.match(card?.text ?? "", /1 SUI once/);
  const choice = card?.buttons?.flat().find((item) => item.data.endsWith(":50"));
  assert.ok(choice && Buffer.byteLength(choice.data) <= 64);
  assert.equal(state.drafts.length, 0);
  await ask(choice.data, false);
  await ask(key + ":0", true);
  await ask("s:auto:" + randomUUID() + ":100", true);
  state.source.state = "paused";
  await ask(choice.data, true);
  state.source.state = "active";
  state.source.scope.venues = ["blast", "popular"];
  await ask(choice.data, true);
  state.source.scope.venues = ["blast"];
  state.canUse = false;
  await ask(choice.data, true);
  assert.equal(state.drafts.length, 0);
  state.canUse = true;
  const review = await ask(choice.data, true);
  assert.match(review?.text ?? "", /first match/);
  assert.equal(state.drafts.length, 1);
  assert.deepEqual(state.drafts[0].condition, state.source.condition);
  assert.deepEqual(state.drafts[0].action, {
    kind: "paperBuy",
    amount: "1",
    slippageBps: 50,
    count: 1,
    intervalMinutes: 0,
  });
  assert.equal(state.source.action.kind, "notify");
  assert.equal(state.approvals, 0);
});

test("closed-curve signals cannot be converted into one-shot Blast buys", async () => {
  const { ask, state } = fixture();
  for (const kind of ["migrated", "bonded"] as const) {
    state.source.condition = { kind };
    await ask("s:auto:" + state.source.id + ":50", true);
  }
  assert.equal(state.drafts.length, 0);
});

test("a new-launch alert stays on creation but its paper buy waits for a verified trading open", async () => {
  const { ask, state } = fixture();
  state.source.condition = { kind: "created" };
  const chooser = await ask("s:auto:" + state.source.id, true);
  assert.match(chooser?.text ?? "", /alerts at creation/);
  assert.match(chooser?.text ?? "", /open after approval/);
  const choice = chooser?.buttons?.flat().find((button) => button.data.endsWith(":100"));
  assert.ok(choice);
  const review = await ask(choice.data, true);
  assert.match(review?.text ?? "", /Trading opens/);
  assert.match(review?.text ?? "", /even if created earlier/);
  const [draft] = state.drafts;
  assert.equal(draft.state, "draft");
  assert.equal(draft.action.kind, "paperBuy");
  assert.equal(state.approvals, 0);
  assert.equal(state.source.action.kind, "notify");

  const matcher = createMatcher();
  const base = { ...coin, venue: "blast" as const, at: Date.now(), checkpoint: 100 };
  const created = matcher.observe({ ...base, kind: "created", id: "created" });
  assert.ok(created(state.source.condition));
  assert.equal(created(draft.condition), null);
  const open = matcher.observe({
    ...base,
    kind: "open",
    id: "open",
    checkpoint: 101,
    at: base.at + 60_000,
  });
  assert.ok(open(draft.condition));
  assert.equal(open(state.source.condition), null);
});
