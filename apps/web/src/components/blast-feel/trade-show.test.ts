import assert from "node:assert/strict";
import test from "node:test";

import { boughtAt, DONE_MS, LATE_MS, latestNews, LONGEST_MS, NOT_FINISHED, ownTradeOf, ownTrades, REASON_MS, showTrade } from "./trade-show.ts";

const WALLET = "0xme";
const CAT = { side: "buy", coin: "cat", symbol: "CAT", wallet: WALLET, amount: "2 SUI" } as const;
const now = (coin = "cat") => ownTradeOf(ownTrades.getState(), WALLET, coin);
const newest = () => [...ownTrades.getState().values()].at(-1)?.symbol;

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

test("only the newest trade of a coin speaks, and only its first end counts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = showTrade(CAT);
  const { ended } = now()!;
  const second = showTrade({ ...CAT, side: "sell", amount: "25%" });
  first("failed", "Too late");
  first("confirmed");
  assert.equal(await ended, "failed", "who waits for it still hears it, also when the coin shows another");
  assert.deepEqual([now()?.side, now()?.end], ["sell", null]);
  const dog = showTrade({ ...CAT, coin: "dog", symbol: "DOG" });
  assert.equal(newest(), "DOG");
  second("confirmed");
  second("failed", "No");
  assert.equal(now()?.end, "confirmed");
  dog("unknown");
  assert.equal(now("dog"), undefined, "nobody knows, so nothing is claimed");
  assert.equal(newest(), "CAT");
  t.mock.timers.tick(DONE_MS);
});

test("the news is the trade that ended last, whichever began first, and what it brought in may come after", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const news = () => latestNews([...ownTrades.getState().values()].filter(({ end }) => end === "confirmed"));
  const cat = showTrade({ ...CAT, side: "sell", amount: "25%" });
  const dog = showTrade({ ...CAT, coin: "dog", symbol: "DOG" });
  assert.equal(news(), undefined);
  dog("confirmed");
  assert.equal(news()?.symbol, "DOG");
  cat("confirmed");
  assert.equal(news()?.symbol, "CAT");
  dog("confirmed", undefined, "3.1 USDC");
  assert.deepEqual([now("dog")?.money, news()?.symbol], ["3.1 USDC", "CAT"], "a figure is no news of its own");
  t.mock.timers.tick(DONE_MS);
  cat("confirmed", undefined, "1.2 USDC");
  assert.equal(now(), undefined);
});

test("a trade nobody answers for says so instead of vanishing, and its answer is shown when it comes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = { ...CAT, coin: "slow" };
  const buy = showTrade(slow);
  t.mock.timers.tick(LONGEST_MS);
  assert.deepEqual([now("slow")?.end, now("slow")?.why, boughtAt(WALLET, "slow")], ["unknown", NOT_FINISHED, 0]);
  t.mock.timers.tick(REASON_MS);
  assert.equal(now("slow"), undefined, "the coin is free again");
  buy("unknown", "Still nothing");
  assert.equal(now("slow"), undefined, "that is no news");
  buy("confirmed");
  assert.deepEqual([now("slow")?.end, now("slow")?.why, now("slow")?.amount], ["confirmed", undefined, "2 SUI"]);
  assert.ok(boughtAt(WALLET, "slow") > 0);
  t.mock.timers.tick(DONE_MS);
  assert.equal(now("slow"), undefined);
  buy("failed", "No");
  assert.equal(now("slow"), undefined, "the real end is the last word");

  const early = showTrade(slow);
  early("unknown", "Check your activity");
  t.mock.timers.tick(REASON_MS - 1);
  early("failed", "Not bought");
  t.mock.timers.tick(1);
  assert.equal(now("slow")?.why, "Not bought", "the old words' time does not cut the new ones short");
  t.mock.timers.tick(REASON_MS);
  const late = showTrade(slow);
  t.mock.timers.tick(LONGEST_MS);
  const newer = showTrade({ ...slow, amount: "5 SUI" });
  late("confirmed");
  assert.deepEqual([now("slow")?.amount, now("slow")?.end], ["5 SUI", null], "a newer press keeps the coin");
  newer("confirmed");
  t.mock.timers.tick(DONE_MS);

  const sale = showTrade({ ...slow, side: "sell", amount: "25%" });
  t.mock.timers.tick(LONGEST_MS);
  sale("confirmed");
  assert.equal(boughtAt(WALLET, "slow"), 0);
});
