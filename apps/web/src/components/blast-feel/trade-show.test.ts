import assert from "node:assert/strict";
import test from "node:test";

import { DONE_MS, LATE_MS, LONGEST_MS, newestTradeOf, ownTradeOf, ownTrades, REASON_MS, showTrade } from "./trade-show.ts";

const WALLET = "0xme";
const CAT = { side: "buy", coin: "cat", symbol: "CAT", wallet: WALLET, amount: "2 SUI" } as const;
const now = (coin = "cat") => ownTradeOf(ownTrades.getState(), WALLET, coin);

test("a trade is on its coin from the press, lets the coin be read when it is slow, and leaves its answer there for a moment", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const end = showTrade(CAT);
  assert.deepEqual([now()?.end, now()?.late, now()?.amount], [null, false, "2 SUI"]);
  assert.equal(ownTradeOf(ownTrades.getState(), "0xother", "cat"), undefined, "another wallet's coin says nothing");
  t.mock.timers.tick(LATE_MS);
  assert.deepEqual([now()?.end, now()?.late], [null, true]);
  end("confirmed");
  assert.deepEqual([now()?.end, now()?.late], ["confirmed", false]);
  t.mock.timers.tick(DONE_MS);
  assert.equal(now(), undefined);

  showTrade(CAT)("failed", "Not enough SUI");
  assert.equal(now()?.why, "Not enough SUI");
  t.mock.timers.tick(REASON_MS);
  assert.equal(now(), undefined);
});

test("only the newest trade of a coin speaks, and only its first end counts", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = showTrade(CAT);
  const second = showTrade({ ...CAT, side: "sell", amount: "25%" });
  first("failed", "Too late");
  assert.deepEqual([now()?.side, now()?.end], ["sell", null]);
  const dog = showTrade({ ...CAT, coin: "dog", symbol: "DOG" });
  assert.equal(newestTradeOf(ownTrades.getState(), WALLET)?.symbol, "DOG");
  second("confirmed");
  second("failed", "No");
  assert.equal(now()?.end, "confirmed");
  dog("unknown");
  assert.equal(now("dog"), undefined, "nobody knows, so nothing is claimed");
  assert.equal(newestTradeOf(ownTrades.getState(), WALLET)?.symbol, "CAT");
  t.mock.timers.tick(DONE_MS);
});

test("a trade nobody answers for stops waiting", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  showTrade(CAT);
  t.mock.timers.tick(LONGEST_MS);
  assert.equal(now(), undefined);
});
