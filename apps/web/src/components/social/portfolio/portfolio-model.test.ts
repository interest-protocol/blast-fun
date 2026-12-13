import assert from "node:assert/strict";
import test from "node:test";
import { NO_COST_BASIS, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { SocialPriceHistory } from "@blast/core/modules/social/contracts/prices.ts";
import type { SocialMePresales } from "@blast/core/modules/social/contracts/profile-page.ts";
import { pricedFigures, walletAmount, heroFigures, portfolioFigures, todayChange, totalParts } from "./portfolio-model";
import { dockToday } from "./today-model";

/** The design's sample account as `/me/portfolio` answers it (the gate's `PORTFOLIOS.kai`). */
const PORTFOLIO: SocialPortfolio = {
  balances: { usdc: { atoms: "860000000", usd: "860.00" }, sui: { atoms: "412380000000", usd: "1410.34" } },
  positions: [],
  commitments: { committed_usd: "850.00", claimable_usd: "250.00" },
  coins: [
    { coin_type: "0x1::kstl::KSTL", symbol: "KSTL", balance: "1", value_usd: "1260.00", ...NO_COST_BASIS },
    { coin_type: "0x1::lumn::LUMN", symbol: "LUMN", balance: "1", value_usd: "130.00", ...NO_COST_BASIS },
  ],
  vesting: null,
  totals: null,
  trend: null,
  prices_as_of_ms: 0,
  unavailable: [],
};

const price = (over: Partial<SocialPriceHistory>): SocialPriceHistory => ({
  presale_id: null, coin_type: "x", tier: "5m", from_ms: 0, points: [], price_usd: null, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null, ...over,
});

test("R3-74: the three figures add up to the total, as the gate's do", () => {
  const figures = portfolioFigures(PORTFOLIO);
  assert.deepEqual(figures, { total: 4760.34, coins: 3660.34, committed: 850, claimable: 250 });
  assert.deepEqual(totalParts(figures.total, false), { whole: "$4,760", cents: ".34" });
  assert.deepEqual(heroFigures(figures, false).map((f) => [f.key, f.label, f.value]), [["coins", "Coins", "$3,660"], ["presales", "In presales", "$850"], ["claim", "To claim", "$250"]]);
  assert.deepEqual(heroFigures(figures, true).map((f) => f.value), ["••••", "••••", "••••"]);
  // The Portfolio page's tiles write cents (the board's "$8,986.11").
  assert.deepEqual(heroFigures(figures, false, true).map((f) => f.value), ["$3,660.34", "$850.00", "$250.00"]);
  assert.deepEqual(totalParts(figures.total, true), { whole: "$••••••", cents: "" });
  // A real holding under fifty cents is never written as $0.
  assert.deepEqual(heroFigures({ total: 0.404, coins: 0.4, committed: 0.004, claimable: 0 }, false).map((f) => f.value), ["$0.40", "<$0.01", "$0"]);
});

test("with some holding unpriced, the priced parts are each figure's known part and sum to the priced subtotal", () => {
  // SUI and one coin without a price; the claims partly priced; the summary view's coin aggregate.
  const unpriced: SocialPortfolio = {
    ...PORTFOLIO,
    balances: { ...PORTFOLIO.balances!, sui: { atoms: "1", usd: null } },
    commitments: { committed_usd: "850.00", claimable_usd: null, known_claimable_usd: "40.00" },
    coins: [{ ...PORTFOLIO.coins![0]!, value_usd: null }, PORTFOLIO.coins![1]!],
  };
  assert.equal(portfolioFigures(unpriced).total, null);
  assert.deepEqual(pricedFigures(unpriced), { total: 1880, coins: 990, committed: 850, claimable: 40 });
  const summary: SocialPortfolio = { ...unpriced, coins: [], coin_summary: { value_usd: null, known_value_usd: "130.00", today: null } };
  assert.deepEqual(pricedFigures(summary), { total: 1880, coins: 990, committed: 850, claimable: 40 });
  assert.equal(pricedFigures(PORTFOLIO), null);
  assert.equal(pricedFigures({ ...unpriced, unavailable: ["coins"] }), null);
  assert.equal(pricedFigures(null), null);
});

test("presale claims stay scoped when native vesting has an available unpriced amount", () => {
  const portfolio = { ...PORTFOLIO, commitments: { committed_usd: "0.00", claimable_usd: "0.00" }, vesting: { has_schedule: true, href: "/claims" } };
  const figures = portfolioFigures(portfolio);
  const holdings = { positions: [], watchlist: [], coins: [], created: [], vestings: [{ claimable: "81297878.320681999", claimable_usd: null }] } as unknown as SocialMePresales;
  assert.deepEqual(heroFigures(figures, false).find(row => row.key === "claim"), { key: "claim", label: "To claim", value: "$0" });
  assert.equal(holdings.vestings[0]!.claimable, "81297878.320681999");
  assert.equal(holdings.vestings[0]!.claimable_usd, null);
  assert.equal(heroFigures(portfolioFigures({ ...portfolio, commitments: null }), false).some(row => row.key === "claim"), false);
});

test("R3-74: an unread or unpriced part is unknown, never a smaller number", () => {
  assert.deepEqual(portfolioFigures(null), { total: null, coins: null, committed: null, claimable: null });
  const unpriced = portfolioFigures({ ...PORTFOLIO, balances: { ...PORTFOLIO.balances!, sui: { atoms: "1", usd: null } } });
  assert.equal(unpriced.coins, null);
  assert.equal(unpriced.total, null);
  assert.equal(totalParts(null, false), null);
  assert.deepEqual(heroFigures(unpriced, false).map((f) => f.value), ["$850", "$250"]);
  // A category without a priced part shows no price. A priced part keeps its value.
  const priced = { total: 1_100, coins: 0, committed: 850, claimable: 250 };
  assert.deepEqual(heroFigures(unpriced, false, true, priced).map((f) => f.value), ["No price", "$850.00", "$250.00"]);
  assert.deepEqual(heroFigures(unpriced, false, true, { ...priced, coins: 600 }).map((f) => f.value), ["$600.00", "$850.00", "$250.00"]);
  assert.deepEqual(heroFigures(unpriced, true, true, priced).map((f) => f.value), ["••••", "••••", "••••"]);
  assert.deepEqual(portfolioFigures({ ...PORTFOLIO, coins: null, unavailable: ["coins"] }), {
    total: null, coins: null, committed: 850, claimable: 250,
  });
});

test("R3-74: today's line is the shared today model's, omitted when unknown, 'Hidden' when hidden", () => {
  const sale = [
    price({ coin_type: "0x1::kstl::KSTL", price_usd: "0.0021", day_open_usd: String(0.0021 / 1.184) }),
    price({ coin_type: "0x1::lumn::LUMN", price_usd: "0.0013", day_open_usd: String(0.0013 / 0.969) }),
  ];
  const move = dockToday(PORTFOLIO, sale, price({ change_24h_bps: 241 }));
  assert.deepEqual(todayChange(move, false), { text: "+$224.84 (+4.96%)", tone: "up" });
  assert.deepEqual(todayChange(move, true), { text: "Hidden", tone: null });
  assert.deepEqual(todayChange({ usd: -12.5, pct: -0.26 }, false), { text: "−$12.50 (−0.26%)", tone: "down" });
  // The Portfolio board's line: the sign on the dollars, the percentage bare.
  assert.deepEqual(todayChange(move, false, true), { text: "+$224.84 (4.96%)", tone: "up" });
  assert.deepEqual(todayChange({ usd: -12.5, pct: -0.26 }, false, true), { text: "−$12.50 (0.26%)", tone: "down" });
  // One held coin without a day open: no line at all.
  assert.equal(todayChange(dockToday(PORTFOLIO, sale.slice(0, 1), price({ change_24h_bps: 241 })), false), null);
});

test("wallet quantities retain exact atoms", () => {
  assert.equal(walletAmount("123456789123456789123456789", 9), "123,456,789,123,456,789.123456789");
  assert.equal(walletAmount("1", 9), "0.000000001");
  assert.equal(walletAmount("123", null), "123\u00a0base units");
});


test("a zero balance is not evidence of price coverage", () => {
  const zero = {
    ...PORTFOLIO,
    balances: { sui: { atoms: "0", usd: null }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [{ ...PORTFOLIO.coins![0]!, balance: "0", value_usd: null }],
  };
  assert.equal(portfolioFigures(zero).total, 0);
  const unpriced = { ...zero, coins: [...zero.coins, { ...zero.coins[0]!, balance: "100" }] };
  assert.equal(portfolioFigures(unpriced).total, null);
  assert.equal(pricedFigures(unpriced)?.total, undefined);
  assert.equal(pricedFigures({ ...unpriced, coins: [], coin_summary: { value_usd: null, known_value_usd: "0.00", today: null } })?.total, undefined);
  const dust = { ...unpriced, coins: [...unpriced.coins, { ...unpriced.coins[1]!, value_usd: "0.00", value_usd_exact: "0.000001" }] };
  assert.deepEqual(pricedFigures(dust)?.total, 0.000001);
});

test("a priced SUI balance smaller than a cent contributes to the valuation", () => {
  const portfolio = {
    ...PORTFOLIO,
    balances: { sui: { atoms: "1", usd: "0.00", usd_subcent: 0.000000003 }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [],
  };
  assert.deepEqual(totalParts(portfolioFigures(portfolio).total, false), { whole: "<$0.01", cents: "" });
  assert.deepEqual(pricedFigures({ ...portfolio, coins: [{ ...PORTFOLIO.coins![0]!, value_usd: null }] })?.total, 0.000000003);
});

test("an explicit zero price on a holding is enough to report a priced subtotal", () => {
  const unpriced = { ...PORTFOLIO.coins![0]!, value_usd: null };
  const pricedAtZero = { ...PORTFOLIO.coins![1]!, value_usd: "0.00" };
  const portfolio = {
    ...PORTFOLIO,
    balances: { sui: { atoms: "0", usd: null }, usdc: { atoms: "0", usd: "0.00" } },
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [unpriced, pricedAtZero],
  };
  assert.deepEqual(pricedFigures(portfolio)?.total, 0);
  assert.deepEqual(pricedFigures({ ...portfolio, coins: [], coin_summary: { value_usd: null, known_value_usd: "0.00", has_priced_holdings: true, today: null } })?.total, 0);
});

// Fails if a holding served as `0.00` with an exact value behind it writes `$0.00` on its row, or an exact zero stops being one.
