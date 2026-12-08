import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { BLAST_V1_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { PortfolioSummary, PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import {
  atomsDecimal,
  coinGroup,
  heldBuy,
  liveCoin,
  liveSummary,
  nextTicks,
  NO_TICKS,
  portfolioGrouping,
  presaleFundsNote,
  sellAtoms,
  spend,
  unsold,
  walletBalances,
} from "./portfolio-model.ts";

const key = (type: string) => type;
const STONE = "0xabc::stone::STONE";
const COIN = {
  coin_type: STONE,
  symbol: "STONE",
  name: "Stone Cut",
  decimals: 6,
  balance: "1000000000",
  value_usd: "1000.00",
  basis_usd: "800.00",
  basis_complete: true,
  pnl_usd: "200.00",
  pnl_multiple: "1.25",
} as PortfolioCoin;
const UNPRICED = { ...COIN, coin_type: "0xdef::fog::FOG", symbol: "FOG", value_usd: null } as PortfolioCoin;
const PORTFOLIO = { coin_summary: { move_24h: { usd: 50, pct: 50 / 980 * 100 } }, coins: [COIN, UNPRICED], balances: { sui: { atoms: "10000000000", usd: "30.00" } } } as unknown as SocialPortfolio;
const READY: PortfolioSummaryState = {
  status: "ready",
  summary: { total_usd: 1030, today: { usd: 50, pct: 5 }, wallet: { sui: { units: 10, usd: 30 }, usdc: { units: 0, usd: 0 } } },
};

test("a live price moves the coin, its gain, the total and today's move by the same dollars", () => {
  // 1,000 STONE at $1.10 = $1,100; 10 SUI at $3.50 = $35: +$105 since the read.
  const prices = new Map([[STONE, 1.1], [SUI_COIN_TYPE, 3.5], ["0xdef::fog::FOG", 9]]);
  const coin = liveCoin(COIN, 1.1);
  assert.equal(coin.value_usd, "1100.00");
  assert.equal(coin.pnl_usd, "300.00");
  assert.equal(coin.pnl_multiple, "1.3750");
  const live = liveSummary(READY, PORTFOLIO, prices, key);
  assert.equal(live.status, "ready");
  if (live.status !== "ready") return;
  // FOG had no value in the read, so it stays out of the total.
  assert.equal(live.summary.total_usd, 1135);
  assert.deepEqual(live.summary.today, { usd: 155, pct: 155 / 980 * 100 });
  assert.deepEqual(live.summary.wallet?.sui, { units: 10, usd: 35 });
  // No price: the read's figures, untouched.
  assert.equal(liveCoin(COIN, undefined), COIN);
  assert.deepEqual(liveSummary(READY, PORTFOLIO, new Map(), key), { ...READY, summary: { ...READY.summary, today: PORTFOLIO.coin_summary?.move_24h } });
  const partial = { ...READY, summary: { ...READY.summary, total_usd: null, known_value_usd: 1030 } };
  const partialLive = liveSummary(partial, PORTFOLIO, prices, key);
  assert.equal(partialLive.status, "ready");
  if (partialLive.status !== "ready") return;
  assert.equal(partialLive.summary.known_value_usd, 1135);
  assert.deepEqual(partialLive.summary.today, live.summary.today);
});

test("live totals use one wallet snapshot and keep the compact 24-hour calculation", () => {
  const wallet = { status: "ready", checkpoint: "100", as_of_ms: 100 } as const;
  const cash = { sui: { atoms: "10000000000", usd: "30.00" }, usdc: { atoms: "0", usd: "0.00" } };
  const full: SocialPortfolio = {
    ...PORTFOLIO, balances: cash, positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [COIN], coin_summary: undefined, unavailable: [], wallet_sync: wallet, prices_as_of_ms: 101,
  };
  const rolling = { usd: 45, pct: 4.5 };
  const snapshot: SocialPortfolio = {
    ...full, coins: [], prices_as_of_ms: 100,
    coin_summary: { value_usd: "1015.00", known_value_usd: "1015.00", today: null, move_24h: rolling },
  };
  const compact: PortfolioSummaryState = { status: "ready", summary: { ...READY.summary, total_usd: 1045 } };
  const prices = new Map([[STONE, 1.1]]);
  const recent = { portfolio: full, updatedAt: 200, summaryUpdatedAt: 150 };
  const live = liveSummary(compact, snapshot, prices, key, recent);
  assert.equal(live.status === "ready" && live.summary.total_usd, 1130);
  assert.deepEqual(live.status === "ready" && live.summary.today, rolling);
  for (const stale of [{ ...full, prices_as_of_ms: 99 }, { ...full, wallet_sync: { ...wallet, checkpoint: "99" } }]) {
    const unchanged = liveSummary(compact, snapshot, prices, key, { ...recent, portfolio: stale });
    assert.equal(unchanged.status === "ready" && unchanged.summary.total_usd, 1045);
  }
  const cached = { ...recent, portfolio: { ...full, prices_as_of_ms: 100 }, updatedAt: 149 };
  const unchanged = liveSummary(compact, snapshot, prices, key, cached);
  assert.equal(unchanged.status === "ready" && unchanged.summary.total_usd, 1045);
});

test("a sale right after another is cut from what is left until the balance read moves", () => {
  const first = spend(undefined, "1000", 500n);
  assert.equal(unsold("1000", first), "500");
  const second = spend(first, "1000", 250n);
  assert.equal(unsold("1000", second), "250");
  assert.equal(unsold("1000", spend(second, "1000", 900n)), "0");
  // The read caught up: it is the truth again.
  assert.equal(unsold("250", second), "250");
});

test("a preset sells its share in atoms, and 100% is the whole balance exactly", () => {
  assert.equal(sellAtoms("1000000001", 100), 1000000001n);
  assert.equal(sellAtoms("1000000001", 25), 250000000n);
  assert.equal(atomsDecimal(250000000n, 6), "250");
  assert.equal(atomsDecimal(1000000001n, 6), "1000.000001");
  assert.equal(atomsDecimal(5n, 0), "5");
});

test("a figure flashes only when it moves a cent, in its direction; first sight is quiet", () => {
  const first = nextTicks(NO_TICKS, { today: 50, total: null });
  assert.deepEqual(first.marks, {});
  assert.equal(nextTicks(first, { today: 50.001 }), first);
  const up = nextTicks(first, { today: 52 });
  assert.deepEqual(up.marks.today, { tick: 1, fx: "up" });
  assert.deepEqual(nextTicks(up, { today: 40 }).marks.today, { tick: 2, fx: "down" });
});

test("a holding's ⚡ spends like a board row's: the selected amount and currency for both routes", () => {
  const quick = { amount: "2", pay: "sui" as const, slippageBps: 100, amounts: { sui: "2", usdc: "10" } };
  const swap = heldBuy(COIN, { route: "swap" }, quick, { sui: "1000000000", usdc: "0" });
  assert.equal(swap?.route, "swap");
  assert.deepEqual(swap?.pill, { amount: "2", coin: "SUI", enough: false, signs: true });
  const curve = heldBuy(COIN, { route: "curve", launchId: "0x1" }, quick, null);
  assert.deepEqual(curve?.pill, { amount: "2", coin: "SUI", enough: true, signs: true });
  assert.equal(curve?.action.coin.launch_id, "0x1");
  assert.equal(heldBuy(COIN, { route: "sheet" }, quick, null), null);
});

const WALLET: PortfolioSummary = {
  total_usd: 1030,
  today: null,
  wallet: { sui: { units: 140.1, usd: 507.16 }, usdc: { units: 0.0004, usd: null } },
};

test("the wallet sheet lists cash and then every coin, so its lines add up to the total over them", () => {
  const rows = walletBalances(WALLET, [COIN, UNPRICED], false);
  assert.deepEqual(rows.map((row) => row.key), ["SUI", "USDC", STONE, "0xdef::fog::FOG"]);
  assert.deepEqual(rows[0], { key: "SUI", symbol: "SUI", pay: "SUI", amount: "140.10", usd: "$507.16" });
  // Dust reads <0.01, never 0.00, and no price means no dollar figure.
  assert.deepEqual(rows[1], { key: "USDC", symbol: "USDC", pay: "USDC", amount: "<0.01", usd: null });
  assert.deepEqual(rows[2], { key: STONE, symbol: "STONE", icon: null, amount: "1,000.00", usd: "$1,000.00", gain: { pct: "+25.0%", dir: "up" } });
  assert.equal(rows[3]?.usd, null);
  // Hidden amounts hide every line, and there are no lines before the balances are read.
  assert.deepEqual([...new Set(walletBalances(WALLET, [COIN], true).map((row) => row.amount))], ["\u2022\u2022\u2022\u2022"]);
  assert.deepEqual(walletBalances({ total_usd: 1, today: null }, [COIN], false), []);
});

test("every holding keeps its gain in the scrollable phone sheet", () => {
  const holdings = Array.from({ length: 8 }, (_, index) => ({
    ...COIN,
    coin_type: `0xc${index}::c::C`,
    symbol: `C${index}`,
  }));
  const rows = walletBalances(WALLET, holdings, false);
  assert.equal(rows.length, 10);
  assert.equal(rows.at(-1)?.symbol, "C7");
  assert.deepEqual(rows.at(-1)?.gain, { pct: "+25.0%", dir: "up" });
});

test("a holding's group comes from the curated catalog; everything it does not name is a meme", () => {
  assert.equal(coinGroup(SUI_COIN_TYPE), "ecosystem");
  assert.equal(coinGroup(USDC_COIN_TYPE), "stables");
  assert.equal(coinGroup(STONE), "memes");
  // Blast's own V1 coins are launches, not ecosystem coins.
  assert.equal(coinGroup(BLAST_V1_COINS[0].coinType), "memes");
});

test("the sheet's chips count each group, cash leads the list, and a pick that empties falls back to All", () => {
  const rows = [{ key: STONE }, { key: SUI_COIN_TYPE }, { key: USDC_COIN_TYPE }];
  const all = portfolioGrouping(rows, "all");
  assert.deepEqual(all.rows.map((row) => row.key), [SUI_COIN_TYPE, USDC_COIN_TYPE, STONE]);
  assert.deepEqual(all.chips, [
    { id: "all", label: "All", count: 3 },
    { id: "ecosystem", label: "Ecosystem", count: 1 },
    { id: "memes", label: "Memes", count: 1 },
    { id: "stables", label: "Stables", count: 1 },
  ]);
  assert.deepEqual(portfolioGrouping(rows, "memes").rows.map((row) => row.key), [STONE]);
  // One group needs no chips, and a group that holds nothing now shows everything instead.
  assert.equal(portfolioGrouping([{ key: STONE }], "memes").chips, null);
  assert.equal(portfolioGrouping(rows, "legacy").group, "all");
  const afterSale = portfolioGrouping(rows.slice(1), "memes");
  assert.equal(afterSale.group, "all");
  assert.deepEqual(afterSale.rows.map((row) => row.key), [SUI_COIN_TYPE, USDC_COIN_TYPE]);
  assert.deepEqual(afterSale.chips?.map((chip) => chip.id), ["all", "ecosystem", "stables"]);
});


test("the holdings list explains presale funds included in the headline, preserving privacy mode", () => {
  const { summary } = READY;
  const state = { ...READY, summary: { ...summary, breakdown: { coins: 3_530.34, committed: 850, claimable: 250 } } };
  assert.match(presaleFundsNote(state, false) ?? "", /850.00 committed and \$250.00 claimable/);
  assert.equal(presaleFundsNote(state, true), "Total includes presale funds not listed as coins.");
  assert.equal(presaleFundsNote(READY, false), undefined);
  const unknown = { ...COIN, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  const priced = liveCoin(unknown, 1.1);
  assert.deepEqual([priced.value_usd, priced.pnl_usd, priced.pnl_multiple], ["1100.00", null, null]);
});
