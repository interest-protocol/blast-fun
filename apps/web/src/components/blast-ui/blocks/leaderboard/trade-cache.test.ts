import test from "node:test";
import assert from "node:assert/strict";
import { firstTrades, recent } from "./trade-cache.ts";
import { players, sample, sale, winner } from "./example-board.ts";

test("the same wallet shares a pending and resolved page, without holding its account", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  let loads = 0;
  const read = async () => {
    loads++;
    return {
      ...sample,
      reuseUntilMs: 11000,
      trades: [sale, { ...sale, wallet: "other" }],
    };
  };
  const page = firstTrades(winner, "wins", read);
  assert.equal(firstTrades(winner, "wins", read), page);
  const loaded = await page;
  assert.equal(loaded.trades.length, 1);
  assert.equal(loaded.trades[0]?.callsign, null);
  assert.equal(loaded.wallets[0]?.callsign, null);
  assert.equal(recent(winner, "wins"), loaded);
  assert.equal(await firstTrades({ ...winner, rank: 3 }, "wins", read), loaded);
  assert.equal(loads, 1);
  assert.equal(recent(players[1]!, "wins"), undefined);
  assert.equal(recent(winner, "losses"), undefined);
  assert.equal(recent({ ...winner, callsign: null }, "wins"), undefined);
  assert.equal(recent({ ...winner, avatarUrl: "new" }, "wins"), undefined);
  assert.equal(recent({ ...winner, sells: 3 }, "wins"), undefined);
  t.mock.timers.tick(10000);
  assert.equal(recent(winner, "wins"), undefined);
  await firstTrades(winner, "wins", read);
  assert.equal(loads, 2);
});
test("a failed trade request is retryable", async () => {
  await assert.rejects(
    firstTrades(winner, "losses", async () => {
      throw Error("offline");
    }),
  );
  const page = await firstTrades(winner, "losses", async () => sample);
  assert.equal(page.checkpoint, sample.checkpoint);
});

test("a previous server read cannot restart its lifetime or survive a withdrawal", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 200000 });
  const p = players[1]!;
  await firstTrades(p, "wins", async () => ({
    ...sample,
    reuseUntilMs: 201000,
  }));
  assert.ok(recent(p, "wins"));
  t.mock.timers.tick(1000);
  assert.equal(recent(p, "wins"), undefined);
  await firstTrades(p, "wins", async () => sample);
  assert.equal(recent(p, "wins"), undefined);
  await firstTrades(p, "wins", async () => ({
    ...sample,
    reuseUntilMs: 211000,
  }));
  const hidden = await firstTrades(p, "losses", async () => ({
    ...sample,
    wallets: [],
    trades: [sale],
    next: "cursor",
  }));
  assert.equal(recent(p, "wins"), undefined);
  assert.deepEqual(hidden.trades, []);
  assert.equal(hidden.next, null);
});
