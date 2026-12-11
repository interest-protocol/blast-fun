import assert from "node:assert/strict";
import test from "node:test";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { summarizePortfolio } from "@blast/server/modules/social/portfolio/summary.ts";
import { valueCommitments } from "@blast/server/modules/social/portfolio/position-value.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { isSocialPortfolio } from "#web/components/social/portfolio-client.ts";
import { portfolioCoverage, portfolioFigures } from "#web/components/social/portfolio/portfolio-model.ts";
import { shellPortfolioSummary } from "#web/components/social/use-shell-portfolio.ts";

const portfolio: SocialPortfolio = {
  balances: { sui: { atoms: "1000000000", usd: "4.00" }, usdc: { atoms: "10000000", usd: "10.00" } },
  positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
  coins: [{ coin_type: "test", symbol: "TEST", balance: "100", value_usd: "20.01", ...NO_COST_BASIS }],
  vesting: null, totals: null, trend: null, prices_as_of_ms: 1000, unavailable: ["vesting", "totals", "trend"],
};

test("summary keeps exact totals and whole-wallet daily change without chart series", async () => {
  const calls: string[] = [];
  const db = { read: async (sql: string) => {
    calls.push(sql);
    return { rows: [
      { ord: 1, price_usd: "4", at_24h: "0 2", at_day_open: "0 2" },
      { ord: 2, price_usd: "2", at_24h: "0 1", at_day_open: "0 1" },
    ] };
  } } as unknown as ReadableDatabase;
  const result = await summarizePortfolio(db, portfolio, 1000);
  assert.deepEqual(result.coins, []);
  assert.equal(result.coin_summary?.value_usd, "20.01");
  assert.equal(result.coin_summary?.known_value_usd, "20.01");
  assert.equal(result.coin_summary?.today?.usd, 12.005);
  assert.ok(Math.abs(result.coin_summary!.today!.pct - 12.005 / 22.005 * 100) < 1e-10);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]!.includes("at_day_open"));
  assert.equal("move_24h" in result.coin_summary!, false, "older summary clients keep the strict response shape");
});

test("opted-in summaries measure the priced holdings against rolling 24-hour prices", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2", at_day_open: "0 4" },
    { ord: 2, price_usd: "2", at_24h: "0 1", at_day_open: "0 2" },
  ] }) } as unknown as ReadableDatabase;
  const coin = { ...portfolio.coins![0]!, balance: "10005", decimals: 3, value_usd_exact: "20.01" };
  const full = await summarizePortfolio(db, { ...portfolio, coins: [coin] }, 1000, true);
  assert.equal(full.coin_summary?.today?.usd, 2, "legacy daily figure still uses the coin's midnight price");
  assert.equal(full.coin_summary?.move_24h?.usd, 12.005);
  const partial = await summarizePortfolio(db, { ...portfolio, coins: [coin, { ...coin, coin_type: "unknown", value_usd: null, value_usd_exact: null }] }, 1000, true);
  assert.equal(partial.coin_summary?.today, null);
  assert.deepEqual(partial.coin_summary?.move_24h, full.coin_summary?.move_24h);
});

test("a holding nobody priced a day ago leaves the rest of the wallet with a move", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2" },
    { ord: 2, price_usd: "2", at_24h: "0 1" },
    { ord: 3, price_usd: "5", at_24h: null },
  ] }) } as unknown as ReadableDatabase;
  const priced = { ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" };
  const fresh = { ...priced, coin_type: "fresh", value_usd: "50.00", value_usd_exact: "50" };
  const result = await summarizePortfolio(db, { ...portfolio, coins: [priced, fresh] }, 1000, true);
  // SUI 4 + USDC 10 + coin 20 against SUI 2 + USDC 10 + coin 10: the day-old coin is on neither side.
  assert.deepEqual(result.coin_summary?.move_24h, { usd: 12, pct: 12 / 22 * 100 });
});

test("a wallet whose SUI has no price a day ago still reports the move over everything else", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: null },
    { ord: 2, price_usd: "2", at_24h: "0 1" },
  ] }) } as unknown as ReadableDatabase;
  const coin = { ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" };
  const result = await summarizePortfolio(db, { ...portfolio, coins: [coin] }, 1000, true);
  // USDC 10 + coin 20 against USDC 10 + coin 10: the wallet's own SUI counts on neither side.
  assert.deepEqual(result.coin_summary?.move_24h, { usd: 10, pct: 50 });
});

test("a SUI commitment moves with the SUI price instead of sitting at today's value on both sides", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "4", at_24h: "0 2" }] }) } as unknown as ReadableDatabase;
  // CodeRabbit on #592: 100 SUI committed, $10 of USDC, SUI 2 -> 4. The wallet went from $210 to
  // $410, so holding the commitment at its current $400 on both sides reported no move at all.
  const committed = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "10000000", usd: "10.00" } },
    positions: [{
      presale_id: `0x${"1".repeat(64)}`, symbol: "SALE", commitment: "100000000000", status: "open" as const,
      claimed_tokens: null, claimed_quote_refund: null, quote_symbol: "SUI", quote_decimals: 9, sale_decimals: 9,
      ...NO_COST_BASIS,
    }],
    commitments: { committed_usd: "400.00", claimable_usd: "0.00" },
    coins: [],
  };
  const result = await summarizePortfolio(db, committed, 1000, true);
  assert.equal(result.coin_summary?.move_24h?.usd, 200);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 200 / 210 * 100) < 1e-9);
});

test("rolling movement uses the original wallet valuation while history supplies the opening price", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "8", at_24h: "0 1", at_day_open: "0 4" },
    { ord: 2, price_usd: "4", at_24h: "0 1", at_day_open: "0 2" },
  ] }) } as unknown as ReadableDatabase;
  const staleCurrent = {
    ...portfolio,
    balances: { ...portfolio.balances!, sui: { atoms: "1000000000", usd: "2.00" } },
    coins: [{ ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" }],
  };
  const result = await summarizePortfolio(db, staleCurrent, 1000, true);
  assert.deepEqual(result.coin_summary?.move_24h, { usd: 11, pct: 11 / 21 * 100 });
  assert.equal(result.coin_summary?.today?.usd, 11.75, "legacy today still uses the current history price");
});

test("rolling movement keeps subcent cash and commitments and skips zero-valued test SUI", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "2", at_24h: "0 1" },
    { ord: 2, price_usd: "0.014", at_24h: "0 0.007" },
  ] }) } as unknown as ReadableDatabase;
  // Commitments are derived from the positions, so a subcent commitment needs the position behind
  // it: 0.001 SUI, worth 0.002 now and 0.001 a day ago.
  const dust = {
    ...portfolio,
    balances: { sui: { atoms: "1000000", usd: "0.00", usd_subcent: 0.002 }, usdc: { atoms: "1000", usd: "0.00", usd_subcent: 0.001 } },
    positions: [{
      presale_id: `0x${"2".repeat(64)}`, symbol: "DUST", commitment: "1000000", status: "open" as const,
      claimed_tokens: null, claimed_quote_refund: null, quote_symbol: "SUI", quote_decimals: 9, sale_decimals: 9,
      ...NO_COST_BASIS,
    }],
    commitments: { committed_usd: "0.00", committed_usd_subcent: 0.002, claimable_usd: "0.00" },
    coins: [
      { ...portfolio.coins![0]!, balance: "1", decimals: 0, value_usd: "0.01", value_usd_exact: "0.014" },
      { ...portfolio.coins![0]!, coin_type: CREATE_TEST_SUI_QUOTE_TYPE, balance: "1", decimals: null, value_usd: "0.00", value_usd_exact: "0" },
    ],
  };
  // 0.019 against 0.010: cash 0.001, the commitment 0.002 against 0.001, SUI 0.002 against 0.001,
  // the coin 0.014 against 0.007, and the zero-valued test SUI on neither side.
  const result = await summarizePortfolio(db, dust, 1000, true);
  assert.equal(result.coin_summary?.move_24h?.usd, 0.009);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 90) < 1e-9);

  // A coin we cannot value a day ago sits out, leaving 0.005 against 0.003.
  const unknownDecimals = { ...dust, coins: [{ ...dust.coins[0]!, decimals: null }] };
  const cashOnly = (await summarizePortfolio(db, unknownDecimals, 1000, true)).coin_summary?.move_24h;
  assert.equal(cashOnly?.usd, 0.002);
  assert.ok(Math.abs(cashOnly!.pct - 200 / 3) < 1e-9);
});

test("an unpriced coin preserves known cents, omits daily change, and avoids history reads", async () => {
  const db = { read: () => { throw new Error("No history read expected"); } } as unknown as ReadableDatabase;
  const result = await summarizePortfolio(db, { ...portfolio, coins: [...portfolio.coins!, { ...portfolio.coins![0]!, coin_type: "unknown", value_usd: null }] }, 1000);
  assert.deepEqual(result.coin_summary, { value_usd: null, known_value_usd: "20.01", has_priced_holdings: true, today: null });
  const missing = await summarizePortfolio(db, { ...portfolio, coins: null }, 1000);
  assert.equal(missing.coins, null);
  assert.equal(missing.coin_summary?.value_usd, null);
});

test("history failure leaves the portfolio summary usable", async () => {
  const db = { read: () => { throw new Error("History unavailable"); } } as unknown as ReadableDatabase;
  assert.deepEqual((await summarizePortfolio(db, portfolio, 1000)).coin_summary, { value_usd: "20.01", known_value_usd: "20.01", has_priced_holdings: true, today: null });
});

test("mixed position subtotals survive full and summary validation and reach shared UI coverage", async () => {
  const db = { read: () => { throw new Error("Incomplete totals need no history read"); } } as unknown as ReadableDatabase;
  const commitments = valueCommitments([
    { commitment: "100000000", status: "open", quote_symbol: "USDC", quote_decimals: 6 },
    { commitment: "1000000000", status: "open", quote_symbol: "TSUI", quote_decimals: 9 },
    { commitment: "10000000", status: "claimable", quote_symbol: "USDC", quote_decimals: 6,
      claimable: { tokens: "2000000000", quote_refund: "5000000", sale_decimals: 9, price: null } },
  ], {}, 1000).commitments;
  const full = { ...portfolio, balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } }, coins: [], commitments };
  const summary = await summarizePortfolio(db, full, 1000);
  for (const response of [full, summary]) {
    const payload = JSON.stringify(response);
    const body = JSON.parse(payload);
    assert.deepEqual(createSocialValidator().validate("portfolio-response", body).errors, []);
    assert.equal(isSocialPortfolio(body), true);
    assert.equal(portfolioFigures(body).total, null);
    assert.deepEqual(portfolioCoverage(body), { knownUsd: 105 });
    const header = shellPortfolioSummary(body, new Map());
    assert.equal(header.total_usd, null);
    assert.equal(header.known_value_usd, 105);
    assert.deepEqual(header.breakdown, { coins: 0, committed: null, claimable: null });
  }
});


test("owner schedule links survive full and summary validation without USD valuation", async () => {
  const db = { read: () => { throw new Error("Unpriced amounts need no history read"); } } as unknown as ReadableDatabase;
  const full = { ...portfolio, vesting: { has_schedule: true, href: "/portfolio/vestings" },
    coins: [{ ...portfolio.coins![0]!, coin_type: "0x2::aftest::AFTEST", value_usd: null }], unavailable: ["totals", "trend"] as const };
  for (const response of [full, await summarizePortfolio(db, full, 1000)]) {
    assert.deepEqual(createSocialValidator().validate("portfolio-response", response).errors, []);
    assert.equal(isSocialPortfolio(response), true);
    assert.equal(response.vesting?.href, "/portfolio/vestings");
  }
});
