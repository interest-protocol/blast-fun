import test from "node:test";
import assert from "node:assert/strict";
import {
  accountPage,
  firstTrades,
  recent,
  visibleTrades,
} from "./trade-cache.ts";
import {
  accountSample,
  accountScore,
  players,
  sample,
  sale,
  winner,
} from "./example-board.ts";
import type { AccountPlayer } from "./scores.ts";
import { accountScores } from "./feed.ts";

const accountOwner = (callsign: string): AccountPlayer => ({
  wallet: null,
  callsign,
  name: "@" + callsign,
  avatarUrl: null,
  smart: true,
  realizedUsd: "1",
  buys: 1,
  sells: 1,
  wins: 1,
  losses: 0,
  rank: 1,
  pnlUsd: null,
});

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

test("an account's page keeps only its own rows, without any address", () => {
  const page = accountSample("mira", "wins", "cursor");
  assert.equal(accountPage("mira", page), page);
  const withdrawn = (p: typeof page) => {
    const result = accountPage("mira", p);
    assert.deepEqual(result.wallets, []);
    assert.deepEqual(result.trades, []);
    assert.equal(result.next, null);
  };
  withdrawn({ ...page, wallets: [] });
  withdrawn({
    ...page,
    wallets: [...page.wallets, { ...accountScore, wallet: winner.wallet }],
  });
  withdrawn({ ...page, trades: [{ ...page.trades[0]!, wallet: winner.wallet }] });
  withdrawn({ ...page, trades: [{ ...page.trades[0]!, callsign: "kai" }] });
  withdrawn(accountSample("kai"));
});

test("an account's first page joins reads in flight and is never kept after", async () => {
  const mira = accountOwner("mira");
  let loads = 0;
  let resolve!: (page: typeof sample) => void;
  const read = () => {
    loads++;
    return new Promise<typeof sample>((done) => (resolve = done));
  };
  const pending = firstTrades(mira, "losses", read);
  assert.equal(firstTrades(mira, "losses", read), pending);
  resolve(accountSample("mira", "losses"));
  const page = await pending;
  assert.equal(loads, 1);
  assert.equal(page.trades.length, 1);
  assert.equal(page.trades[0]!.wallet, null);
  assert.equal(recent(mira, "losses"), undefined);
});

test("one account's withdrawal never drops another's cached page", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 500000 });
  const kai = accountOwner("kai");
  const kai2 = accountOwner("kai2");
  await firstTrades(kai2, "wins", async () => ({
    ...accountSample("kai2"),
    reuseUntilMs: 505000,
  }));
  assert.ok(recent(kai2, "wins"));
  const hidden = visibleTrades(kai, { ...accountSample("kai"), wallets: [] });
  assert.deepEqual(hidden.trades, []);
  assert.ok(recent(kai2, "wins"));
});

test("an account read drops a page with an address, and is reused for ten seconds", async (t) => {
  const page = accountSample("vex", "wins", "cursor");
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => {
    reads++;
    return Response.json({
      ...page,
      wallets: [{ ...page.wallets[0]!, wallet: winner.wallet }],
    });
  });
  const signal = new AbortController().signal;
  const first = await accountScores("vex", signal);
  assert.deepEqual(first.wallets, []);
  assert.deepEqual(first.trades, []);
  assert.equal(first.next, null);
  await accountScores("vex", signal);
  assert.equal(reads, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 10_001 });
  await accountScores("vex", signal);
  assert.equal(reads, 2);
});
