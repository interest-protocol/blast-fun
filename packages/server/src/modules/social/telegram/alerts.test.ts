import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

import { startLaunchAlerts } from "./alerts.ts";
import type { BotReply } from "./bot.ts";
import type { LaunchRef } from "./catalog.ts";

function coin(symbol: string): LaunchRef {
  const launchId = "0x" + symbol.charCodeAt(0).toString(16).repeat(32);
  return { launchId, symbol, coinType: `${launchId}::coin::${symbol}` };
}

function subscriber(id: number) {
  return {
    telegramId: String(id),
    grantId: String(id).padStart(4, "0"),
    linkedAtMs: 1,
    accountId: "privateAccount",
    address: "privateWallet",
  };
}

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const control = new AbortController();
  t.after(() => control.abort());
  const sent: (BotReply & { id: string })[] = [];
  const state = { coins: [coin("A")], links: [subscriber(1)], reads: 0 };
  const options: Parameters<typeof startLaunchAlerts>[0] = {
    access: { deliveryAccess: async () => "ready" },
    catalog: {
      async latest() {
        state.reads++;
        return state.coins;
      },
    },
    store: {
      async subscribers(cursor) {
        return state.links.filter((link) => !cursor || link.grantId > cursor).slice(0, 100);
      },
      async alerts() {
        return true;
      },
    },
    async send(id, text, buttons) {
      sent.push({ id, text, buttons });
    },
    signal: control.signal,
  };
  async function advance(ms = 15_000) {
    await setImmediate();
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { options, state, sent, advance, control };
}

test("seed on start, collapse new launches into one alert, never replay after reorder or restart", async (t) => {
  const { options, state, sent, advance } = fixture(t);
  const stop = startLaunchAlerts(options);
  await advance();
  assert.equal(sent.length, 0);
  state.coins = [coin("C"), coin("C"), coin("B"), coin("A")];
  await advance();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\$C and 1 more/);
  assert.doesNotMatch(sent[0].text, /private|0001/);
  const data = sent[0].buttons?.[0][0].data;
  assert.ok(data && data.startsWith("coin:") && Buffer.byteLength(data) <= 64);
  assert.equal("0x" + Buffer.from(data.slice(5), "base64url").toString("hex"), coin("C").launchId);
  state.coins = [coin("B")];
  await advance();
  state.coins = [coin("A"), coin("C"), coin("B")];
  await advance();
  stop();
  state.coins.unshift(coin("D"));
  startLaunchAlerts(options);
  await advance();
  assert.equal(sent.length, 1);
});

test("idle, failed and delayed polls establish a new baseline without backlog", async (t) => {
  const { options, state, sent, advance } = fixture(t);
  state.links = [];
  startLaunchAlerts(options);
  await advance();
  assert.equal(state.reads, 0);
  state.links = [subscriber(1)];
  await advance();
  const read = options.catalog.latest;
  options.catalog.latest = async () => {
    throw new Error("offline");
  };
  await advance();
  options.catalog.latest = read;
  state.coins.unshift(coin("B"));
  await advance();
  state.coins.unshift(coin("D"), coin("C"));
  await advance(60_000);
  assert.equal(sent.length, 0);
  state.coins.unshift(coin("E"));
  await advance();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\$E/);
});

test("recheck grant and opt-in per chat, isolate failures, never retry ambiguous sends", async (t) => {
  const { state, options, sent, advance } = fixture(t);
  state.links = [1, 2, 3, 4, 4].map(subscriber);
  const calls: string[] = [];
  options.store.alerts = async (link) => {
    calls.push(link.telegramId);
    if (link.telegramId === "1") throw new Error("grant unavailable");
    return link.telegramId !== "2";
  };
  const send = options.send;
  options.send = async (id, text, buttons) => {
    await send(id, text, buttons);
    if (id === "3") throw new Error("ambiguous response");
  };
  startLaunchAlerts(options);
  await setImmediate();
  state.coins.unshift(coin("B"));
  await advance();
  assert.deepEqual(calls, ["1", "2", "3"]);
  await advance(50);
  await advance();
  assert.deepEqual(calls, ["1", "2", "3", "4"]);
  assert.deepEqual(
    sent.map((row) => row.id),
    ["3", "4"],
  );
});

test("follow the exclusive grant cursor after a full subscriber page", async (t) => {
  const { state, options, sent, advance } = fixture(t);
  state.links = Array.from({ length: 101 }, (_, i) => subscriber(i + 1));
  options.store.alerts = async (link) => link.telegramId === "101";
  startLaunchAlerts(options);
  await setImmediate();
  state.coins.unshift(coin("B"));
  await advance();
  assert.deepEqual(
    sent.map((row) => row.id),
    ["101"],
  );
});

test("single flight and explicit stop or external abort prevent late delivery", async (t) => {
  const { state, options, sent, advance, control } = fixture(t);
  for (const abort of [false, true]) {
    const gate = Promise.withResolvers<boolean>();
    options.store.alerts = () => gate.promise;
    const stop = startLaunchAlerts(options);
    await setImmediate();
    state.coins.unshift(coin(abort ? "C" : "B"));
    await advance();
    const before = state.reads;
    await advance();
    assert.equal(state.reads, before);
    if (abort) control.abort();
    else stop();
    gate.resolve(true);
    await advance();
    assert.equal(state.reads, before);
    assert.equal(sent.length, 0);
  }
});

test("late permission responses expire the broadcast without replay", async (t) => {
  const { state, options, sent, advance } = fixture(t);
  const gate = Promise.withResolvers<boolean>();
  options.store.alerts = () => gate.promise;
  startLaunchAlerts(options);
  await setImmediate();
  state.coins.unshift(coin("B"));
  await advance();
  await advance(31_000);
  gate.resolve(true);
  await advance();
  assert.equal(sent.length, 0);
  state.coins.unshift(coin("C"));
  await advance();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\$C/);
});

test("a launch alert survives a temporary hold but rechecks access after claiming", async (t) => {
  const { options, state, sent, advance } = fixture(t);
  let allowed = true;
  options.access.deliveryAccess = async () => (allowed ? "held" : "denied");
  options.claimLaunch = async (_, id) => {
    if (id === coin("C").launchId) allowed = false;
    return true;
  };
  startLaunchAlerts(options);
  await advance();
  for (const symbol of ["B", "C", "D"]) {
    state.coins.unshift(coin(symbol));
    await advance();
  }
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\$B/);
});

test("managed alert checks subscription again after waking and suppresses duplicate deliveries", async (t) => {
  const { options, state, sent, advance } = fixture(t);
  let live = true;
  const attempts: string[] = [];
  options.store.alerts = async () => live;
  options.claimLaunch = async (grant, launch) => {
    attempts.push(grant + launch);
    if (launch === coin("B").launchId) live = false;
    return launch !== coin("C").launchId;
  };
  startLaunchAlerts(options);
  await advance();
  for (const symbol of ["B", "C", "D"]) {
    live = true;
    state.coins.unshift(coin(symbol));
    await advance();
  }
  assert.equal(attempts.length, 3);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\$D/);
});
