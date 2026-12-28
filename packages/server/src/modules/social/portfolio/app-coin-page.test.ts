import assert from "node:assert/strict";
import test from "node:test";

import { appPortfolioCoinPageSchema } from "@blast/core/modules/social/contracts/app-portfolio.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { PORTFOLIO_PRICE_FIGURES_SQL } from "../prices/history.ts";
import { coinExtras, createAppCoinPage } from "./app-coin-page.ts";
import type { HeldCoin } from "./coin-page.ts";

const NOW = 1_800_000_000_000;
const MEME = `0x${"ab".repeat(32)}::meme::MEME`;
const { sui: SUI, usdc: USDC } = PORTFOLIO_COIN_TYPES;
const held: readonly HeldCoin[] = [
  { coin_type: SUI, balance: "2000000000", decimals: 9, value_usd_exact: "4" },
  { coin_type: MEME, balance: "1000", decimals: 0, value_usd_exact: "3" },
  { coin_type: USDC, balance: "5000000", decimals: 6, value_usd_exact: "5" },
  { coin_type: "0x1::none::NONE", balance: "9", decimals: null, value_usd_exact: null },
];
const row = (coinType: string) => ({ coin_type: coinType, symbol: "C", name: null, decimals: 9, icon_url: null, presale_id: null, launch_id: null, balance: "1", value_usd: "1.00", value_usd_exact: "1" });

type Prices = (sql: string, values: readonly unknown[]) => Promise<{ rows: unknown[] }>;
const pageOf = (prices: Prices) => createAppCoinPage(() => ({ read: prices }) as unknown as ReadableDatabase);
function read(names: string, page: ReturnType<typeof createAppCoinPage>, coins = held, { status = "ready", nowMs = NOW } = {}) {
  const statements: string[] = [];
  const db = { read: async (sql: string) => {
    statements.push(sql);
    return { rows: [{ total: 1, page: 1, wallet_has_coins: true, coins: [row(MEME)], sync: [{ status: "ready", checkpoint: "7", timestamp_ms: "5" }, { status, checkpoint: "6", timestamp_ms: "9" }], held: coins }] };
  } } as unknown as ReadableDatabase;
  const answer = page({
    db, addresses: ["0x1"], page: 1, search: "", nowMs, hideSmall: false, extras: coinExtras(new URLSearchParams({ with: names }))!,
  });
  return { statements, answer: answer.then((body) => appPortfolioCoinPageSchema.parse(body)) };
}
const none: Prices = async () => { throw new Error("No price is read."); };
/** SUI was at 1 (now 2), the meme coin has no price a day ago. */
const dayAgo: Prices = async (sql, [coins]) => {
  assert.equal(sql, PORTFOLIO_PRICE_FIGURES_SQL);
  assert.deepEqual(coins, [SUI, MEME], "neither USDC nor a coin without a value");
  return { rows: [{ ord: 1, price_usd: "2", at_24h: "1 1", at_day_open: null }, { ord: 2, price_usd: "0.003", at_24h: null, at_day_open: null }] };
};

test("only known extras are taken, once", () => {
  assert.equal(coinExtras(new URLSearchParams()), null);
  assert.deepEqual([...coinExtras(new URLSearchParams("with=days,sync"))!], ["days", "sync"]);
  for (const query of ["with=", "with=sync,", "with=trend", "with=sync&with=move"]) assert.throws(() => coinExtras(new URLSearchParams(query)), query);
});

test("the sync comes with the balances, in one statement, and shows the oldest wallet", async () => {
  const { statements, answer } = read("sync", pageOf(none));
  const body = await answer;
  assert.deepEqual(body.wallet_sync, { status: "ready", checkpoint: "6", as_of_ms: 5 });
  assert.equal(statements.length, 1);
  assert.deepEqual([body.unavailable, "move_24h" in body, "points" in body.coins[0]!], [[], false, false]);
});

test("the move is of every coin the wallets hold, and one without an earlier price stands still", async () => {
  const body = await read("move", pageOf(dayAgo)).answer;
  // From 2 + 3 + 5 to 4 + 3 + 5.
  assert.deepEqual(body.move_24h, { usd: 2, pct: 20 });
});

test("without a price for SUI there is no move, and that is no failure", async () => {
  const without = (value: string | null) => read("move", pageOf(none), held.map((coin) => (coin.coin_type === SUI ? { ...coin, value_usd_exact: value } : coin))).answer;
  assert.equal((await without("0")).move_24h, null, "a price of zero is none");
  const body = await without(null);
  assert.deepEqual([body.move_24h, body.unavailable], [null, []]);
});

test("coins come without a move or a day that fails or is late", async () => {
  const failed = await read("sync,move,days", pageOf(async () => { throw new Error("down"); })).answer;
  assert.deepEqual([failed.move_24h, failed.unavailable, failed.coins[0]!.points, failed.coins[0]!.change_24h_bps], [null, ["days", "move"], null, null]);
  assert.equal(failed.wallet_sync?.status, "ready");
  const began = performance.now();
  const late = await read("move,days", pageOf(() => new Promise(() => undefined))).answer;
  assert.deepEqual([late.unavailable, late.coins.length], [["days", "move"], 1]);
  assert.ok(performance.now() - began < 1_500);
});

test("whoever holds the same coins shares their prices of a day ago", async () => {
  let reads = 0;
  const page = pageOf(async (...query) => { reads += 1; return dayAgo(...query); });
  assert.deepEqual((await read("move", page).answer).move_24h, { usd: 2, pct: 20 });
  assert.deepEqual((await read("move", page).answer).move_24h, { usd: 2, pct: 20 });
  assert.equal(reads, 1);
});

test("a fall of a coin is counted whatever its place, and one that is worth nothing now too", async () => {
  const many: HeldCoin[] = Array.from({ length: 150 }, (_, place) => ({ coin_type: `0x${(place + 100).toString(16)}::c::C`, balance: "1", decimals: 0, value_usd_exact: place === 149 ? "0" : "1" }));
  const { answer } = read("move", pageOf(async (_sql, [coins]) => ({ rows: (coins as string[]).map((_, place) => ({ ord: place + 1, price_usd: "1", at_24h: place === 149 ? "1 1000" : "1 1", at_day_open: null })) })), many);
  assert.equal((await answer).move_24h?.usd, -1_000);
});

test("a replica that can't be opened or hangs costs the coins nothing, and is asked once for all", async () => {
  const closed = createAppCoinPage(() => { throw new Error("No replica."); });
  assert.equal((await read("sync", closed).answer).wallet_sync?.status, "ready");
  assert.deepEqual((await read("sync,move,days", closed).answer).unavailable, ["days", "move"]);
  let reads = 0;
  const hanging = pageOf(async () => { reads += 1; return new Promise(() => undefined); });
  const answers = await Promise.all(Array.from({ length: 10 }, () => read("move,days", hanging).answer));
  assert.equal(answers.every(({ unavailable, coins }) => unavailable?.length === 2 && coins.length === 1), true);
  assert.equal(reads, 2, "one for the move, one for the days");
});

test("a wallet that is still being read has no move, and that is no failure", async () => {
  const { move_24h: move, unavailable, ...body } = await read("move", pageOf(none), held, { status: "syncing" }).answer;
  assert.deepEqual([move, unavailable, "wallet_sync" in body], [null, [], false]);
});

test("many who ask at once for the same coins cause one read, for one moment", async () => {
  const moments: unknown[] = [];
  const page = pageOf(async (sql, values) => {
    moments.push(values[1]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return dayAgo(sql, values);
  });
  const answers = await Promise.all([0, 4_000, 14_999].map((later) => read("move", page, held, { nowMs: NOW + later }).answer));
  assert.equal(answers.every(({ move_24h: move }) => move?.usd === 2), true);
  assert.deepEqual(moments, [NOW - 86_400_000]);
  await read("move", page, held, { nowMs: NOW + 15_000 }).answer;
  assert.deepEqual(moments, [NOW - 86_400_000, NOW + 15_000 - 86_400_000]);
});

test("a read that failed is tried again, and one that is late never starts", async () => {
  let fails = true;
  const page = pageOf(async (...query) => { if (fails) throw new Error("away"); return dayAgo(...query); });
  assert.deepEqual((await read("move", page).answer).unavailable, ["move"]);
  fails = false;
  assert.deepEqual((await read("move", page).answer).move_24h, { usd: 2, pct: 20 });

  const signals: AbortSignal[] = [];
  const waiting = createAppCoinPage((signal) => { signals.push(signal); return { read: () => new Promise(() => undefined) } as unknown as ReadableDatabase; });
  await read("move", waiting).answer;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(signals[0]!.aborted, true, "whoever still waits for a connection gives up");
});

test("a load that others wait for has its own time, and never begins after it", async () => {
  const signals: AbortSignal[] = [];
  const page = createAppCoinPage((signal) => { signals.push(signal); return { read: async () => { if (signals.length === 1) throw new Error("away"); return new Promise(() => undefined); } } as unknown as ReadableDatabase; });
  const first = read("move", page, held.slice(0, 1)).answer;
  const both = read("move", page).answer;
  assert.deepEqual([(await first).unavailable, (await both).unavailable], [["move"], ["move"]]);
  assert.deepEqual(signals.map(({ aborted }) => aborted), [false, false], "the second one still has its time");
  await new Promise((resolve) => setTimeout(resolve, 720));
  assert.equal(signals[1]!.aborted, true);
});
