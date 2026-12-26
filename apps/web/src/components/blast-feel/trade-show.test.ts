import assert from "node:assert/strict";
import test from "node:test";

import { boughtAt, DONE_MS, forgetTrade, LATE_MS, latestNews, LONGEST_MS, NOT_FINISHED, ownTradeOf, ownTrades, pressedTrades, REASON_MS, showTrade } from "./trade-show.ts";
import { ownTradeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";

const WALLET = "0xme";
const CAT = { side: "buy", coin: "cat", symbol: "CAT", wallet: WALLET, amount: "2 SUI" } as const;
const now = (coin = "cat") => ownTradeOf(ownTrades.getState(), WALLET, coin);
/** What the coin says of its trades. */
const says = (coin?: string, amountsHidden = false) => {
  const trade = now(coin);
  const view = trade && ownTradeView(trade, amountsHidden);
  return view && ("text" in view ? view.text : view.note);
};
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

test("a trade in line says so on its coin, and is slow only from its turn on", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const buy = showTrade(CAT);
  buy("waiting");
  t.mock.timers.tick(LATE_MS + 1);
  assert.equal(says(), "Waiting");
  buy("going");
  assert.equal(now()?.late, false);
  t.mock.timers.tick(LATE_MS - 1);
  assert.equal(says(), "Buying 2 SUI");
  t.mock.timers.tick(1);
  assert.equal(says(), "Still buying 2 SUI");
  buy("failed", "The price moved.");
  buy("waiting");
  assert.deepEqual([now()?.end, now()?.why], ["failed", "The price moved."], "its end stays its end");
  t.mock.timers.tick(REASON_MS);
  assert.equal(now(), undefined, "and leaves the coin on time");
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
  assert.deepEqual(ownTradeView(now("slow")!, false), { note: NOT_FINISHED }, "it is not called a failure");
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
  assert.deepEqual(ownTradeView(now("slow")!, false), { note: "Not bought", failed: true });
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
  t.mock.timers.tick(DONE_MS);
});

test("every buy of a coin counts there while it is on its way, and at the end the coin says how many were made", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [first, second, third] = [showTrade(CAT), showTrade(CAT), showTrade(CAT)];
  assert.equal(says(), "Buying 3 × 2 SUI");
  third("waiting");
  assert.equal(says(), "Buying 3 × 2 SUI", "one of them is on its way");
  first("confirmed");
  assert.deepEqual([says(), now()?.end], ["Buying 2 × 2 SUI", null]);
  t.mock.timers.tick(DONE_MS);
  second("confirmed");
  assert.equal(says(), "Waiting");
  third("going");
  t.mock.timers.tick(LATE_MS);
  assert.equal(says(), "Still buying 2 SUI");
  third("confirmed");
  assert.deepEqual([says(), now()?.end], ["Bought 3 × 2 SUI", "confirmed"]);
  t.mock.timers.tick(DONE_MS);
  assert.deepEqual([now(), pressedTrades.getState().size], [undefined, 0], "they leave together");
  showTrade(CAT)("confirmed");
  assert.equal(says(), "Bought 2 SUI", "the next click counts from one");
  t.mock.timers.tick(DONE_MS);
});

test("several buys say nothing that is true of only some of them", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [one, other] = [showTrade(CAT), showTrade({ ...CAT, amount: "4 SUI" })];
  assert.equal(says(), "Buying 2 times", "a held click buys more than a short one");
  one("confirmed");
  other("confirmed");
  assert.equal(says(), "Bought 2 times");
  t.mock.timers.tick(DONE_MS);

  const routed = [showTrade({ ...CAT, routed: true }), showTrade({ ...CAT, routed: true })];
  for (const end of routed) end("confirmed", undefined, "3 USDC");
  assert.deepEqual([says(), says("cat", true)], ["Bought 2 × 3 USDC", "Bought 2 times"], "paid with another coin, and hidden amounts");
  t.mock.timers.tick(DONE_MS);

  const buys = [showTrade(CAT), showTrade(CAT), showTrade(CAT)];
  buys[0]!("failed", "Price moved");
  assert.equal(says(), "Buying 2 × 2 SUI");
  buys[1]!("confirmed");
  buys[2]!("failed", "Price moved");
  assert.deepEqual([says(), now()?.end], ["1 of 3 bought. Price moved", "failed"]);
  forgetTrade(now()!);
  assert.deepEqual([now(), pressedTrades.getState().size], [undefined, 0]);

  const [lost, ...rest] = [showTrade(CAT), showTrade(CAT), showTrade(CAT)];
  lost!("unknown", "See your activity");
  for (const end of rest) end("confirmed");
  assert.deepEqual([says(), now()?.end], ["2 of 3 bought", "confirmed"], "one in the middle is not passed over");
  t.mock.timers.tick(DONE_MS);
  assert.equal(now(), undefined);
});

test("only buys on their way stand together: a sale and a buy after them each stand alone", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  showTrade(CAT)("confirmed");
  const next = showTrade(CAT);
  assert.equal(says(), "Buying 2 SUI", "the one before it is done");
  const sale = showTrade({ ...CAT, side: "sell", amount: "25%" });
  next("confirmed");
  assert.equal(says(), "Selling 25%");
  sale("confirmed");
  t.mock.timers.tick(DONE_MS);
  assert.equal(now(), undefined);
});
