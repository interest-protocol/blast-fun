import assert from "node:assert/strict";
import test from "node:test";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { summarizePortfolio } from "@blast/server/modules/social/portfolio/summary.ts";
import { valueCommitments, type ValuedPosition } from "@blast/server/modules/social/portfolio/position-value.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { isSocialPortfolio } from "#web/components/social/portfolio-client.ts";
import { pricedFigures, portfolioFigures } from "#web/components/social/portfolio/portfolio-model.ts";
import { shellPortfolioSummary } from "#web/components/social/use-shell-portfolio.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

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
  const result = await summarizePortfolio(db, portfolio, 1000, false, null);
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
  const full = await summarizePortfolio(db, { ...portfolio, coins: [coin] }, 1000, true, null);
  assert.equal(full.coin_summary?.today?.usd, 2, "legacy daily figure still uses the coin's midnight price");
  assert.equal(full.coin_summary?.move_24h?.usd, 12.005);
  const partial = await summarizePortfolio(db, { ...portfolio, coins: [coin, { ...coin, coin_type: "unknown", value_usd: null, value_usd_exact: null }] }, 1000, true, null);
  assert.equal(partial.coin_summary?.today, null);
  assert.deepEqual(partial.coin_summary?.move_24h, full.coin_summary?.move_24h);
});

test("a holding nobody priced a day ago counts in what the move is measured against, not in the move", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2" },
    { ord: 2, price_usd: "2", at_24h: "0 1" },
    { ord: 3, price_usd: "5", at_24h: null },
  ] }) } as unknown as ReadableDatabase;
  const priced = { ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" };
  const fresh = { ...priced, coin_type: "fresh", value_usd: "50.00", value_usd_exact: "50" };
  const result = await summarizePortfolio(db, { ...portfolio, coins: [priced, fresh] }, 1000, true, null);
  // 84 against 72: USDC 10, SUI 4 against 2, the priced coin 20 against 10, and the $50 coin
  // launched today held at 50 on both sides. Measuring over the comparable part alone would call
  // this +54.5% on a wallet that moved 14%.
  assert.equal(result.coin_summary?.move_24h?.usd, 12);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 12 / 72 * 100) < 1e-9);
});

test("a wallet whose SUI has no price a day ago still reports the move over everything else", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: null },
    { ord: 2, price_usd: "2", at_24h: "0 1" },
  ] }) } as unknown as ReadableDatabase;
  const coin = { ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" };
  const result = await summarizePortfolio(db, { ...portfolio, coins: [coin] }, 1000, true, null);
  // 34 against 24: the wallet's own SUI is held at 4 on both sides, so it is still in what the
  // move is measured against.
  assert.equal(result.coin_summary?.move_24h?.usd, 10);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 10 / 24 * 100) < 1e-9);
});

/**
 * A position as the valuation reads it, which is what the route hands the summary. The response's
 * own projection of a position carries the amounts already claimed instead, so a claimable position
 * rebuilt from it counts money the trader has already taken out.
 */
function row(fields: Partial<ValuedPosition> = {}): ValuedPosition {
  return {
    commitment: "100000000000", status: "open", quote_symbol: "SUI", quote_decimals: 9,
    // A real row always carries both, and the valuation prefers the row's own price over the one we
    // pass it. Fixtures without them cannot tell the comparison's price apart from the row's, which
    // is why none of these tests noticed the price being dropped --- or kept.
    quote_type: CREATE_SUI_QUOTE_TYPE, quote_price: { usd_price: "4", as_of_ms: 1000 },
    ...fields,
  };
}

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
  const result = await summarizePortfolio(db, committed, 1000, true, [row()]);
  assert.equal(result.coin_summary?.move_24h?.usd, 200);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 200 / 210 * 100) < 1e-9);
});

test("a claimable refund moves on what is left to claim, not on what was claimed already", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "4", at_24h: "0 2" }] }) } as unknown as ReadableDatabase;
  // A cancelled sale: 50 SUI left to claim, 100 SUI claimed and gone. Rebuilding the position from
  // the response counted the claimed 100 as still claimable, so a $110 wallet reported $400 of
  // commitments and twice the move it had --- money the trader may already have spent.
  const cancelled = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "10000000", usd: "10.00" } },
    positions: [{
      presale_id: `0x${"3".repeat(64)}`, symbol: "GONE", commitment: "150000000000", status: "claimable" as const,
      claimed_tokens: null, claimed_quote_refund: "100000000000", quote_symbol: "SUI", quote_decimals: 9, sale_decimals: 9,
      ...NO_COST_BASIS,
    }],
    commitments: { committed_usd: "0.00", claimable_usd: "200.00" },
    coins: [],
  };
  const left = row({
    status: "claimable", commitment: "150000000000",
    claimable: { tokens: "0", quote_refund: "50000000000", sale_decimals: 9, price: null },
  });
  // 210 against 110, from the 50 SUI still to claim.
  const result = await summarizePortfolio(db, cancelled, 1000, true, [left]);
  assert.equal(result.coin_summary?.move_24h?.usd, 100);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 100 / 110 * 100) < 1e-9);
});

test("a commitment in a quote we cannot price does not take its neighbours out of the move", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "4", at_24h: "0 2" }] }) } as unknown as ReadableDatabase;
  // Both are "committed", so valuing the category as a whole lost the SUI commitment's move to the
  // one position beside it that this read has no price for.
  const mixed = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "10000000", usd: "10.00" } },
    commitments: { committed_usd: "410.00", claimable_usd: "0.00" },
    coins: [],
  };
  const other = row({ commitment: "5000000000", quote_symbol: "LEAF", quote_type: listedType("LEAF"), quote_price: { usd_price: "2", as_of_ms: 1000 } });
  // The one the title is about: a LEAF commitment with no price anywhere --- not on the row, and not
  // in this read. The row above carries its own price, so it is valued and compared like any other;
  // only this one reaches the path where a position cannot be valued at all. Without it the test
  // named for an unpriceable quote had none in it.
  const unpriceable = row({ commitment: "7000000000", quote_symbol: "LEAF", quote_type: listedType("LEAF"), quote_price: null });
  // 420 against 220: the SUI commitment 400 against 200, the LEAF commitment held at its own $10 on
  // both sides, $10 of USDC, and the unpriceable commitment in neither total.
  const result = await summarizePortfolio(db, mixed, 1000, true, [row(), other, unpriceable]);
  assert.equal(result.coin_summary?.move_24h?.usd, 200, "the SUI commitment still moves");
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 200 / 220 * 100) < 1e-9);
  // And it is excluded from both sides rather than nulling the move or landing on one side only.
  assert.deepEqual(await summarizePortfolio(db, mixed, 1000, true, [row(), other]).then((r) => r.coin_summary?.move_24h),
    result.coin_summary?.move_24h, "a commitment nobody can value changes neither side");
});

test("a commitment in a quote with no history is held at its real worth, not at zero", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "4", at_24h: "0 2" }] }) } as unknown as ReadableDatabase;
  // vaultBTC is a quote a creator can pick, and its only price here is the row's own. The comparison
  // drops that price on purpose, so holding the stripped row's worth sat this $50,000 commitment at
  // zero: the wallet reported +$0.02 and +100%, which is the move of the four cents of SUI beside it.
  const big = {
    ...portfolio,
    balances: { sui: { atoms: "10000000", usd: "0.04" }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "50000.00", claimable_usd: "0.00" },
    coins: [],
  };
  const btc = row({
    commitment: "100000000", quote_symbol: "vaultBTC", quote_decimals: 8,
    quote_type: listedType("vaultBTC"), quote_price: { usd_price: "50000", as_of_ms: 1000 },
  });
  const move = (await summarizePortfolio(db, big, 1000, true, [btc])).coin_summary?.move_24h;
  // The two cents the SUI gained, over a wallet of $50,000.04 rather than of four cents.
  assert.equal(move?.usd, 0.02);
  assert.ok(Math.abs(move!.pct - 0.02 / 50000.02 * 100) < 1e-9, `pct was ${move?.pct}`);
});

test("a commitment is compared unrounded, not as whole cents on each side", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "2", at_24h: "0 1" }] }) } as unknown as ReadableDatabase;
  // 0.0100025 SUI: $0.020005 now against $0.0100025 a day ago. Read as cents each side that is
  // +$0.01 on $0.01, or 100.1% once the rounding lands inside the ratio instead of cancelling.
  const dust = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "0.02", claimable_usd: "0.00" },
    coins: [],
  };
  const move = (await summarizePortfolio(db, dust, 1000, true, [row({ commitment: "10002500", quote_price: { usd_price: "2", as_of_ms: 1000 } })])).coin_summary?.move_24h;
  assert.equal(move?.usd, 0.0100025);
  assert.equal(move?.pct, 100);
});

test("a cutoff price of zero is no price, for a commitment as for a holding", async () => {
  const db = { read: async () => ({ rows: [{ ord: 1, price_usd: "4", at_24h: "0 0" }] }) } as unknown as ReadableDatabase;
  const committed = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "10000000", usd: "10.00" } },
    commitments: { committed_usd: "400.00", claimable_usd: "0.00" },
    coins: [],
  };
  // Reading a zero as a real price valued 100 committed SUI at nothing a day ago: +$400, +4000%.
  const result = await summarizePortfolio(db, committed, 1000, true, [row()]);
  assert.deepEqual(result.coin_summary?.move_24h, { usd: 0, pct: 0 });
});

test("both sides of SUI come from one price row, so a stale wallet valuation cannot leak into the move", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "8", at_24h: "0 1", at_day_open: "0 4" },
    { ord: 2, price_usd: "4", at_24h: "0 1", at_day_open: "0 2" },
  ] }) } as unknown as ReadableDatabase;
  const staleCurrent = {
    ...portfolio,
    balances: { ...portfolio.balances!, sui: { atoms: "1000000000", usd: "2.00" } },
    coins: [{ ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" }],
  };
  // The wallet still reports $2.00 of SUI while the price row says 8: 38 against 21, both sides of
  // SUI valued from that row rather than one from the row and one rounded to cents.
  const result = await summarizePortfolio(db, staleCurrent, 1000, true, null);
  assert.equal(result.coin_summary?.move_24h?.usd, 17);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 17 / 21 * 100) < 1e-9);
  assert.equal(result.coin_summary?.today?.usd, 11.75, "legacy today still uses the wallet's own valuation");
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
  const result = await summarizePortfolio(db, dust, 1000, true, [row({ commitment: "1000000" })]);
  assert.equal(result.coin_summary?.move_24h?.usd, 0.009);
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 90) < 1e-9);

  // A coin whose decimals we do not know cannot be valued a day ago, so it is held at 0.014 on
  // both sides: 0.019 against 0.017.
  const unknownDecimals = { ...dust, coins: [{ ...dust.coins[0]!, decimals: null }] };
  const flatCoin = (await summarizePortfolio(db, unknownDecimals, 1000, true, [row({ commitment: "1000000" })])).coin_summary?.move_24h;
  assert.equal(flatCoin?.usd, 0.002);
  assert.ok(Math.abs(flatCoin!.pct - 0.002 / 0.017 * 100) < 1e-9);
});

test("an unpriced coin preserves known cents, omits daily change, and avoids history reads", async () => {
  const db = { read: () => { throw new Error("No history read expected"); } } as unknown as ReadableDatabase;
  const result = await summarizePortfolio(db, { ...portfolio, coins: [...portfolio.coins!, { ...portfolio.coins![0]!, coin_type: "unknown", value_usd: null }] }, 1000, false, null);
  assert.deepEqual(result.coin_summary, { value_usd: null, known_value_usd: "20.01", has_priced_holdings: true, today: null });
  const missing = await summarizePortfolio(db, { ...portfolio, coins: null }, 1000, false, null);
  assert.equal(missing.coins, null);
  assert.equal(missing.coin_summary?.value_usd, null);
});

test("the daily figure counts the exact holding, and a zero day-open price is no opening at all", async () => {
  const rows = (dayOpen: string) => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2", at_day_open: "0 4" },
    { ord: 2, price_usd: "2", at_24h: "0 1", at_day_open: dayOpen },
  ] });
  // Two places beyond cents: main counted $20.00 of this coin, which lost the holding's tail.
  const exact = { ...portfolio.coins![0]!, value_usd: "20.00", value_usd_exact: "20.0049" };
  const db = { read: async () => rows("0 1") } as unknown as ReadableDatabase;
  const withTail = await summarizePortfolio(db, { ...portfolio, coins: [exact] }, 1000, false, null);
  const centsOnly = await summarizePortfolio(db, { ...portfolio, coins: [{ ...exact, value_usd_exact: null }] }, 1000, false, null);
  assert.equal(withTail.coin_summary?.today?.usd, 12.00245);
  assert.equal(centsOnly.coin_summary?.today?.usd, 12);

  // One coin and nothing else, so the move is measured against that coin alone: $20.0049 at $2 is
  // 10.00245 units, worth $10.00245 at the day's open price of $1. It exactly doubled. Rounding the
  // denominator to whole cents while measuring the move below them called that 100.049%.
  const alone = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [{ ...exact, balance: "10002450", decimals: 6 }],
  };
  const only = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2", at_day_open: "0 4" },
    { ord: 2, price_usd: "2", at_24h: "0 1", at_day_open: "0 1" },
  ] }) } as unknown as ReadableDatabase;
  const single = await summarizePortfolio(only, alone, 1000, false, null);
  assert.equal(single.coin_summary?.today?.usd, 10.00245);
  assert.equal(single.coin_summary?.today?.pct, 100);

  // A price of literally zero is not an opening price: main read it as a 142.9% gain.
  const zeroOpen = { read: async () => rows("0 0") } as unknown as ReadableDatabase;
  assert.equal((await summarizePortfolio(zeroOpen, { ...portfolio, coins: [exact] }, 1000, false, null)).coin_summary?.today, null);
});

test("history failure leaves the portfolio summary usable", async () => {
  const db = { read: () => { throw new Error("History unavailable"); } } as unknown as ReadableDatabase;
  assert.deepEqual((await summarizePortfolio(db, portfolio, 1000, false, null)).coin_summary, { value_usd: "20.01", known_value_usd: "20.01", has_priced_holdings: true, today: null });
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
  const summary = await summarizePortfolio(db, full, 1000, false, null);
  for (const response of [full, summary]) {
    const payload = JSON.stringify(response);
    const body = JSON.parse(payload);
    assert.deepEqual(createSocialValidator().validate("portfolio-response", body).errors, []);
    assert.equal(isSocialPortfolio(body), true);
    assert.equal(portfolioFigures(body).total, null);
    assert.deepEqual(pricedFigures(body)?.total, 105);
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
  for (const response of [full, await summarizePortfolio(db, full, 1000, false, null)]) {
    assert.deepEqual(createSocialValidator().validate("portfolio-response", response).errors, []);
    assert.equal(isSocialPortfolio(response), true);
    assert.equal(response.vesting?.href, "/portfolio/vestings");
  }
});

test("a category we could only partly value still sets what the move is measured against", async () => {
  const db = { read: async () => ({ rows: [
    { ord: 1, price_usd: "4", at_24h: "0 2" },
    { ord: 2, price_usd: "2", at_24h: "0 1" },
  ] }) } as unknown as ReadableDatabase;
  // $50,000 of priced commitments beside one we cannot price at all, so the category's own total is
  // unknown and only `known_committed_usd` says what it is worth. With no positions behind it there
  // is nothing to compare per position, so the whole category is held flat --- but at the known
  // figure, not at zero.
  const coin = { ...portfolio.coins![0]!, balance: "10000", decimals: 3, value_usd: "20.00", value_usd_exact: "20" };
  const wallet = {
    ...portfolio,
    balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: null, known_committed_usd: "50000.00", claimable_usd: "0.00" },
    coins: [coin],
  };
  const result = await summarizePortfolio(db, wallet, 1000, true, null);
  assert.equal(result.coin_summary?.move_24h?.usd, 10, "the coin's $10 is the whole move either way");
  // The denominator is the point: $10 against $50,010, not $10 against $10. Dropping the known
  // figure leaves the commitments out of the base and reports a 100% day on a wallet that moved
  // 0.02%, which is the shape a trader would act on.
  assert.ok(Math.abs(result.coin_summary!.move_24h!.pct - 10 / 50010 * 100) < 1e-9,
    `pct was ${result.coin_summary?.move_24h?.pct}`);
});
