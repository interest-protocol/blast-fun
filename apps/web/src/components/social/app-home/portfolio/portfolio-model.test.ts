import assert from "node:assert/strict";
import test from "node:test";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { cashCoinOf, coinGain, portfolioCoinOf } from "../desktop/desktop-home-model.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { listedType } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { holderLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";
import type { PortfolioSummary, PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import {
  boardCoin,
  boardPlan,
  keptPlans,
  heldBuy,
  holdingsDemand,
  liveCoin,
  liveSummary,
  nextTicks,
  NO_TICKS,
  walletReadAt,
  portfolioPriceCoins,
  presaleFundsNote,
  sellAtoms,
  smallTotal,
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
  summary: { total_usd: 1030, breakdown: { coins: 1030, committed: 0, claimable: 0 }, today: { usd: 50, pct: 5 }, wallet: { sui: { units: 10, usd: 30 }, usdc: { units: 0, usd: 0 } } },
};

test("a live price moves the coin, its gain, the total and today's move by the same dollars", () => {
  // 1,000 STONE at $1.10 = $1,100; 10 SUI at $3.50 = $35: +$105 since the read.
  const prices = new Map([[STONE, 1.1], [SUI_COIN_TYPE, 3.5], ["0xdef::fog::FOG", 9]]);
  const coin = liveCoin(COIN, 1.1);
  assert.equal(coin.value_usd, "1100.00");
  assert.equal(coin.pnl_usd, "300.00");
  assert.deepEqual(coinGain(coin), { amount: "$300.00", dir: "up" }, "no percent without the exact cost");
  assert.equal(coinGain(liveCoin({ ...COIN, basis_usd_exact: "800" }, 1.1))?.pct, "+37.5%");
  const live = liveSummary(READY, PORTFOLIO, prices, key);
  assert.equal(live.status, "ready");
  if (live.status !== "ready") return;
  // FOG had no value in the read, so it stays out of the total.
  assert.equal(live.summary.total_usd, 1135);
  assert.equal(live.summary.breakdown?.coins, 1135);
  assert.deepEqual(live.summary.today, { usd: 155, pct: 155 / 980 * 100 });
  assert.deepEqual(live.summary.wallet?.sui, { units: 10, usd: 35 });
  // No price: the read's figures, untouched.
  assert.equal(liveCoin(COIN, undefined), COIN);
  assert.deepEqual(liveSummary(READY, PORTFOLIO, new Map(), key), { ...READY, summary: { ...READY.summary, today: PORTFOLIO.coin_summary?.move_24h } });
  const partial = { ...READY, summary: { ...READY.summary, total_usd: null, known_value_usd: 1030, known_breakdown: { coins: 1030, committed: 0, claimable: 0 } } };
  const partialLive = liveSummary(partial, PORTFOLIO, prices, key);
  assert.equal(partialLive.status, "ready");
  if (partialLive.status !== "ready") return;
  assert.equal(partialLive.summary.known_value_usd, 1135);
  assert.equal(partialLive.summary.known_breakdown?.coins, 1135);
  assert.deepEqual(partialLive.summary.today, live.summary.today);
});

test("a live mark without the exact cost proves neither a percent nor a flat result", () => {
  const holding = { ...COIN, balance: "1000000", basis_usd: "100.00" };
  assert.equal(coinGain(liveCoin(holding, 99.999)), null);
  assert.equal(coinGain(liveCoin(holding, 100.001)), null);
  const flat = { ...holding, value_usd: "100.00", value_usd_exact: "100", pnl_usd: "0.00", pnl_multiple: "1.0000" };
  assert.deepEqual(coinGain(liveCoin(flat, 100)), { amount: "$0.00", dir: "flat", pct: "0.0%" }, "an unmoved row keeps the server's multiple");
  const small = { ...flat, basis_usd: "1.00", value_usd: "1.00", value_usd_exact: "1.002", pnl_multiple: "0.9980" };
  assert.deepEqual(coinGain(liveCoin(small, 1.002)), { amount: "<$0.01", dir: "down", pct: "−0.2%" });
  assert.equal(coinGain(liveCoin(small, 1.001)), null);
  assert.equal(coinGain(liveCoin(small, 1.004)), null);
  const fraction = { ...small, balance: "100000", basis_usd: "0.02", value_usd: "0.02", value_usd_exact: "0.02" };
  assert.equal(liveCoin(fraction, 0.2), fraction);
});

test("a holding somebody added to keeps the gain of its bought part, on the profile and the coin page", () => {
  // 100 STONE bought for $50, and 25 more received. At $0.60 the 125 are worth $75 and the 100 made $10.
  const cost = { basis_usd: "50.00", basis_usd_exact: "50", received_atoms: "25000000" };
  const mixed = { ...COIN, balance: "125000000", value_usd: "75.00", value_usd_exact: "75", ...cost, pnl_usd: "10.00", pnl_multiple: "1.2000" };
  const gain = { amount: "$10.00", dir: "up", pct: "+20.0%" };
  assert.deepEqual(coinGain(mixed), gain);
  assert.deepEqual(coinGain(liveCoin({ ...mixed, value_usd: "70.00", value_usd_exact: "70" }, 0.6)), gain);
  const shown = portfolioCoinOf(mixed, false);
  assert.deepEqual([shown.value, shown.amount, shown.received], ["$75.00", "125 STONE", "25 STONE"]);
  assert.equal(portfolioCoinOf({ ...mixed, received_atoms: "1000000" }, false).received, null, "dust is not named");
  assert.equal(portfolioCoinOf(mixed, true).received, null);
  assert.equal(holderLine({ ...cost, tracked_balance: "100000000" }, "125000000", "75")?.percent, gain.pct);
  const sent = portfolioCoinOf({ ...mixed, basis_usd: "0.00", basis_usd_exact: "0", received_atoms: mixed.balance, pnl_usd: null, pnl_multiple: null }, false);
  assert.equal(portfolioCoinOf({ ...mixed, basis_usd: "0.00", basis_usd_exact: "0", pnl_usd: null, pnl_multiple: null }, false).received, "25 STONE", "a reward's $0 cost still names the rest");
  assert.deepEqual([sent.gain, sent.received, sent.gainMissing], [null, null, { text: "Received", note: "Received, not bought, so there is no gain to measure." }]);
  const unpriced = { ...mixed, received_atoms: mixed.balance, value_usd: null, value_usd_exact: null };
  assert.equal(portfolioCoinOf(unpriced, false).gainMissing?.text, "Received", "it needs no price to say so");
  const phone = walletBalances(WALLET, [mixed, unpriced], false).slice(2);
  assert.deepEqual(phone.map((row) => [row.amount, row.gain?.pct, row.note]), [["125 · 25 received", "+20.0%", undefined], ["125", undefined, "Received"]]);
  assert.equal(walletBalances(WALLET, [unpriced], true)[2]?.note, undefined);
});

test("a live price moves a mixed holding by exactly its own digits", () => {
  // One coin bought for $0.10, two more sent. In doubles, three of them at $0.10 are a hair over $0.30.
  const held = { ...COIN, balance: "3000000", basis_usd: "0.10", basis_usd_exact: "0.1", received_atoms: "2000000", value_usd: "0.60", value_usd_exact: "0.6" };
  assert.deepEqual([0.1, 0.3].map((price) => coinGain(liveCoin(held, price))?.pct), ["0.0%", "+200%"]);
});

test("the profile reads a small position's percent as the coin page does, before and after a live price", () => {
  // JOEY: $0.17357 paid, worth $0.17517. The cents' $0.17 would read +3%.
  const joey = { ...COIN, balance: "1000000", basis_usd: "0.17", basis_usd_exact: "0.17357", value_usd: "0.18", value_usd_exact: "0.17517", pnl_usd: "0.01", pnl_multiple: "1.0092" };
  const read = { amount: "<$0.01", dir: "up", pct: "+0.9%" };
  assert.deepEqual(coinGain(joey), read);
  assert.deepEqual(coinGain(liveCoin(joey, 0.17518)), read);
  const page = holderLine({ basis_usd: "0.17", basis_usd_exact: "0.17357", tracked_balance: "1" }, "1", "0.17518");
  assert.equal(page?.percent, read.pct);
  assert.deepEqual(coinGain(liveCoin(joey, 0.17)), { amount: "<$0.01", dir: "down", pct: "−2.0%" });
  // Under half a cent is still a cost. Nothing paid has no gain to measure.
  assert.equal(coinGain(liveCoin({ ...joey, basis_usd: "0.00", basis_usd_exact: "0.0012" }, 0.0024))?.pct, "+100%");
  assert.equal(coinGain(liveCoin({ ...joey, basis_usd: "0.00", basis_usd_exact: "0", pnl_usd: null, pnl_multiple: null }, 0.2)), null);
});

test("live totals use one wallet snapshot, and the 24-hour figure moves by the same dollars", () => {
  const wallet = { status: "ready", checkpoint: "100", as_of_ms: 100 } as const;
  const cash = { sui: { atoms: "10000000000", usd: "30.00" }, usdc: { atoms: "0", usd: "0.00" } };
  const full: SocialPortfolio = {
    ...PORTFOLIO, balances: cash, positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [COIN], coin_summary: undefined, unavailable: [], wallet_sync: wallet, prices_as_of_ms: 101,
  };
  const missing = { ...full, coins: [{ ...COIN, value_usd: null }] };
  const marked = liveSummary({ status: "ready", summary: { total_usd: null, today: null } }, missing, new Map([[STONE, 1.1]]), key);
  assert.equal(marked.status === "ready" && marked.summary.total_usd, 1130);
  assert.equal(marked.status === "ready" && marked.summary.breakdown?.coins, 1130);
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
  // The coin is up $100 since the read: $45 over 24 hours is $145, on the $985 the wallet was worth then.
  assert.deepEqual(live.status === "ready" && live.summary.today, { usd: 145, pct: 145 / 985 * 100 });
  const quiet = liveSummary(compact, snapshot, new Map(), key, recent);
  assert.deepEqual(quiet.status === "ready" && quiet.summary.today, rolling, "no price moved");
  // The full read is asked after the short one, so on the real server it is a few checkpoints newer. "101" is more than
  // "99" as a number, not as text.
  const older = { ...snapshot, wallet_sync: { ...wallet, checkpoint: "99" } };
  const ahead = { ...recent, portfolio: { ...full, wallet_sync: { ...wallet, checkpoint: "101" } } };
  const totals = [1.1, 1.2].map((price) => liveSummary(compact, older, new Map([[STONE, price]]), key, ahead));
  assert.deepEqual(totals.map((state) => state.status === "ready" && state.summary.total_usd), [1130, 1230], "a coin's price moves the total");
  assert.deepEqual(totals.map((state) => state.status === "ready" && state.summary.today), [145, 245].map((usd) => ({ usd, pct: usd / 985 * 100 })));
  // A read's price time is its oldest coin's, so of two reads asked together either can have the older one.
  const early = liveSummary(compact, snapshot, prices, key, { ...recent, portfolio: { ...full, prices_as_of_ms: 99 } });
  assert.equal(early.status === "ready" && early.summary.total_usd, 1130, "a full read with older prices moves the total");
  const behind = { ...full, wallet_sync: { ...wallet, checkpoint: "99" } };
  const unknown = { ...full, wallet_sync: { ...wallet, checkpoint: null } };
  for (const stale of [behind, unknown, { ...full, prices_as_of_ms: null }]) {
    const unchanged = liveSummary(compact, snapshot, prices, key, { ...recent, portfolio: stale });
    assert.equal(unchanged.status === "ready" && unchanged.summary.total_usd, 1045);
  }
  const withdrawn = liveSummary(compact, {
    ...snapshot, balances: { ...cash, usdc: { atoms: "5000000", usd: "5.00" } },
  }, new Map([[SUI_COIN_TYPE, null]]), key, { ...recent, portfolio: behind });
  assert.equal(withdrawn.status, "ready");
  if (withdrawn.status === "ready") {
    assert.equal(withdrawn.summary.total_usd, null);
    assert.equal(withdrawn.summary.known_value_usd, 1020);
    assert.equal(withdrawn.summary.today, null);
    assert.deepEqual(withdrawn.summary.wallet?.sui, { units: 10, usd: null });
  }
  const cached = { ...recent, updatedAt: 149 };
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

test("a preset sells its share in atoms, and Max is the whole balance exactly", () => {
  const coin = "0xa::cat::CAT";
  assert.equal(sellAtoms("1000000001", 100, coin), 1000000001n);
  assert.equal(sellAtoms("1000000001", 25, coin), 250000000n);
  assert.equal(sellAtoms("1000000001", 100, "0x2::sui::SUI"), 980000001n, "SUI keeps the network fee");
  assert.equal(sellAtoms("1", 100, "0x2::sui::SUI"), 0n);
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
  assert.deepEqual(swap?.pill, { amount: "2", coin: "SUI", enough: false, routes: true, signs: true });
  const curve = heldBuy(COIN, { route: "curve", launchId: "0x1" }, quick, null);
  assert.deepEqual(curve?.pill, { amount: "2", coin: "SUI", enough: true, signs: true });
  assert.equal(curve?.action.coin.launch_id, "0x1");
  assert.equal(heldBuy(COIN, { route: "none", why: "No market." }, quick, null), null);
});

const WALLET: PortfolioSummary = {
  total_usd: 1030,
  today: null,
  wallet: { sui: { units: 140.1, usd: 507.16 }, usdc: { units: 0.0004, usd: null } },
};

test("phone and desktop open the exact holding even when tickers match and prices are hidden", () => {
  const coins = [COIN, { ...UNPRICED, symbol: COIN.symbol, presale_id: "sale" }];
  for (const hidden of [true, false]) {
    const [sui, usdc, ...held] = walletBalances(WALLET, coins, hidden);
    for (const [pay, row, type] of [["sui", sui, SUI_COIN_TYPE], ["usdc", usdc, USDC_COIN_TYPE]] as const) {
      const desktop = cashCoinOf(pay, WALLET.wallet![pay], hidden);
      assert.equal(row?.key, type);
      assert.equal(row?.href, `/coin/${encodeURIComponent(type)}`);
      assert.equal(row?.href, desktop.href);
      assert.equal(row?.name, desktop.name);
      assert.equal(row?.logo, desktop.logo);
    }
    assert.deepEqual(held.map(row => row.href), coins.map(coin => portfolioCoinOf(coin, hidden).href));
    assert.deepEqual(held.map(row => row.href), coins.map(coin => `/coin/${encodeURIComponent(coin.coin_type)}`));
    assert.equal(held[1]?.presaleId, "sale");
  }
});

test("the wallet sheet lists cash and then every coin, so its lines add up to the total over them", () => {
  const rows = walletBalances(WALLET, [COIN, UNPRICED], false);
  assert.deepEqual(rows.map((row) => row.key), [SUI_COIN_TYPE, USDC_COIN_TYPE, STONE, "0xdef::fog::FOG"]);
  assert.deepEqual([rows[0]?.pay, rows[0]?.amount, rows[0]?.usd], ["SUI", "140.1", "$507.16"]);
  // Dust reads as the amount it is, never 0.00, and no price means no dollar figure.
  assert.deepEqual([rows[1]?.pay, rows[1]?.amount, rows[1]?.usd], ["USDC", "0.0004", null]);
  assert.deepEqual(rows[2], { key: STONE, toneKey: STONE, symbol: "STONE", name: "Stone Cut", presaleId: undefined, href: "/coin/0xabc%3A%3Astone%3A%3ASTONE", verified: false, logo: null, amount: "1,000", usd: "$1,000.00", gain: { pct: "+25.0%", dir: "up" } });
  assert.equal(rows[3]?.usd, null);
  // Hidden amounts hide every line, and there are no lines before the balances are read.
  assert.deepEqual([...new Set(walletBalances(WALLET, [COIN], true).map((row) => row.amount))], ["\u2022\u2022\u2022\u2022"]);
  assert.deepEqual(walletBalances({ total_usd: 1, today: null }, [COIN], false), []);
});

test("both wallet lists take a coin's check from our coin list or the team, never from its ticker", () => {
  const listed = { ...COIN, coin_type: listedType("BELL"), symbol: "BELL" };
  const held = [listed, { ...COIN, verified_team: true as const }, { ...listed, coin_type: "0xbad::bell::BELL" }];
  const marks = ({ verified, verifiedCommunity }: Readonly<{ verified?: boolean; verifiedCommunity?: boolean }>) => [verified, verifiedCommunity];
  const expected = [[false, true], [true, undefined], [false, undefined]];
  assert.deepEqual(held.map((coin) => marks(portfolioCoinOf(coin, false))), expected, "the drawer");
  assert.deepEqual(walletBalances(WALLET, held, false).slice(2).map(marks), expected, "the phone's sheet");
});

test("a holder still sees a coin that Home's lists leave out for its name", () => {
  const rows = walletBalances(WALLET, [{ ...COIN, symbol: "FAGS", name: "Mysten Fags" }], false);
  assert.deepEqual([rows.at(-1)?.symbol, rows.at(-1)?.usd], ["FAGS", "$1,000.00"]);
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

test("the holdings list explains presale funds included in the headline, preserving privacy mode", () => {
  const { summary } = READY;
  const state = { ...READY, summary: { ...summary, breakdown: { coins: 3_530.34, committed: 850, claimable: 250 } } };
  assert.match(presaleFundsNote(state, false) ?? "", /850.00 committed and \$250.00 claimable/);
  assert.equal(presaleFundsNote(state, true), "Total includes presale funds not listed as coins.");
  assert.equal(presaleFundsNote(READY, false), undefined);
  const unpriced = { ...state, summary: { ...state.summary, total_usd: null, breakdown: { coins: null, committed: 850, claimable: null },
    known_breakdown: { coins: 10, committed: 850, claimable: 30 } } };
  assert.equal(presaleFundsNote(unpriced, false), "Presales · $850.00 committed");
  assert.equal(presaleFundsNote(unpriced, true), "Presales · ••••");
  const unknown = { ...COIN, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  const priced = liveCoin(unknown, 1.1);
  assert.deepEqual([priced.value_usd, priced.pnl_usd, priced.pnl_multiple], ["1100.00", null, null]);
});

test("Positions reads membership without activating portfolio price subscriptions", () => {
  assert.deepEqual(holdingsDemand(false, false, false, true), { prices: false, read: true, refresh: true });
  assert.deepEqual(holdingsDemand(false, false, false, false), { prices: false, read: false, refresh: false });
  assert.equal(holdingsDemand(false, false, true, true).prices, true);
  assert.equal(holdingsDemand(true, false, false, false).prices, true);
  assert.equal(holdingsDemand(false, true, false, false).prices, true);
});

test("a fixed-zero holding never requests a quote or erases the priced portfolio and rolling change", () => {
  const fixed = [
    ...TEST_SUI_COIN_TYPES.map(coin_type => ({ ...COIN, coin_type, value_usd: "0.00" })),
    { ...COIN, coin_type: "empty", balance: "0", value_usd: "0.00" },
  ];
  const portfolio = { ...PORTFOLIO, coins: [COIN, ...fixed] };
  assert.deepEqual(portfolioPriceCoins(null, key), [], "no subscriptions for a closed portfolio and hidden quote");
  assert.deepEqual(portfolioPriceCoins(null, key, true), [SUI_COIN_TYPE], "only SUI for the desktop quote");
  assert.deepEqual(portfolioPriceCoins(portfolio, key, true), portfolioPriceCoins(portfolio, key), "the quote shares the holdings stream");
  assert.deepEqual(portfolioPriceCoins(portfolio, key), [SUI_COIN_TYPE, STONE].sort());
  for (const coin of fixed) {
    for (const price of [null, 100]) {
      assert.equal(liveCoin(coin, price), coin);
      const live = liveSummary(READY, portfolio, new Map([[coin.coin_type, price]]), key);
      assert.deepEqual(live, { ...READY, summary: { ...READY.summary, today: PORTFOLIO.coin_summary?.move_24h } });
    }
  }
});

test("losing a real quote retains the other priced assets without a false 24-hour comparison", () => {
  const full: SocialPortfolio = {
    ...PORTFOLIO, coins: [COIN], coin_summary: undefined, positions: [], unavailable: [],
    balances: { sui: { atoms: "10000000000", usd: "30.00" }, usdc: { atoms: "5000000", usd: "5.00" } },
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
  };
  for (const [type, subtotal] of [[STONE, 35], [SUI_COIN_TYPE, 1005]] as const) {
    const live = liveSummary(READY, full, new Map([[type, null]]), key);
    assert.equal(live.status, "ready");
    if (live.status !== "ready") return;
    assert.equal(live.summary.total_usd, null);
    assert.equal(live.summary.known_value_usd, subtotal);
    assert.equal(live.summary.unpriced_assets, true);
    assert.equal(live.summary.today, null);
  }
});

test("a missing mark clears a holding, gain and total but preserves native wallet amounts", () => {
  const cleared = liveCoin({ ...COIN, value_usd_exact: "1000" }, null);
  assert.deepEqual([cleared.value_usd, cleared.value_usd_exact, cleared.pnl_usd, cleared.pnl_multiple], [null, null, null, null]);
  assert.equal(coinGain(cleared), null);
  for (const type of [STONE, SUI_COIN_TYPE]) {
    const live = liveSummary(READY, PORTFOLIO, new Map([[type, null]]), key);
    assert.equal(live.status, "ready");
    if (live.status !== "ready") return;
    assert.equal(live.summary.total_usd, null);
    assert.equal(live.summary.today, null);
    assert.deepEqual(live.summary.wallet?.sui, { units: 10, usd: type === STONE ? 30 : null });
  }
});

test("portfolio and coin gains use the same basis on a snapshot and a live mark", () => {
  const small = { ...COIN, balance: "1000000", basis_usd: "0.02", basis_usd_exact: "0.016",
    value_usd: "0.03", value_usd_exact: "0.034", pnl_usd: "0.01", pnl_multiple: "2.125" };
  assert.deepEqual(coinGain(small), { amount: "$0.018", dir: "up", pct: "+112%" });
  assert.deepEqual(coinGain(liveCoin(small, 0.016)), { amount: "$0.00", dir: "flat", pct: "0.0%" });
  assert.deepEqual(coinGain(liveCoin(small, 0.015)), { amount: "<$0.01", dir: "down", pct: "−6.2%" });
  assert.equal(coinGain({ ...small, basis_complete: false }), null);
});

test("a pool or curve found for a holding is kept, and a coin without a market is asked for again", () => {
  const swap = keptPlans(new Map(), STONE, { route: "swap" });
  assert.deepEqual([...swap], [[STONE, { route: "swap" }]]);
  assert.equal(keptPlans(swap, STONE, { route: "none", why: "STONE has no market yet." }).size, 0);
});

test("only a finished read says what the wallet does not hold, and a failed one takes that back", () => {
  const read = { ...PORTFOLIO, coins: [] };
  assert.equal(walletReadAt(null, undefined, false), undefined);
  assert.equal(walletReadAt(read, read, false), read.wallet_sync?.as_of_ms ?? 0, "read to the end, and empty");
  assert.equal(walletReadAt(read, read, true), undefined);
  assert.equal(walletReadAt(read, { ...read, coins: null }, false), undefined, "an answer whose coins could not be read");
});

test("a migrated presale holding can use its matching Trending or Theses row outside Launches", () => {
  const migrated = { coin_type: STONE, presale_id: "sale", lifecycle: "migrated", tradable: true } as NonNullable<ReturnType<typeof boardCoin>>;
  const key = (type: string) => type;
  const row = boardCoin(null, STONE, key, migrated);
  assert.ok(row);
  assert.deepEqual(boardPlan(row, 0), { route: "swap" });
  assert.equal(boardCoin(null, SUI_COIN_TYPE, key, migrated), null);
  assert.equal(boardCoin(null, STONE, key), null);
});

test("coins worth less than ten cents fold into one line with their total; an unknown worth never does", () => {
  const worth = (value_usd: string | null, value_usd_exact: string | null = null) => ({ ...COIN, value_usd, value_usd_exact });
  const coins = [worth("0.10"), worth("0.09"), worth("0.00", "0.004"), worth(null)];
  assert.deepEqual(walletBalances(WALLET, coins, false).slice(2).map((row) => Boolean(row.dust)), [false, true, true, false]);
  assert.deepEqual([smallTotal(coins, false), smallTotal(coins, true)], ["$0.09", HIDDEN_AMOUNT]);
  assert.equal(smallTotal([worth("0.10"), worth(null)], false), undefined);
  assert.equal(smallTotal(Array.from({ length: 10 }, () => worth("0.01", "0.014")), false), "$0.14", "added up before they are rounded");
  assert.equal(smallTotal([worth("0.01", "0.005"), worth("0.03", "0.03")], false), "$0.04", "added up as decimals: 0.005 + 0.03 is 0.035, never a hair less");
  assert.equal(smallTotal([worth("0.00", "0.0001"), worth("0.00", "0.0002")], false), "<$0.01");
  assert.equal(smallTotal([worth("0.10", "0.096"), worth("0.10", "0.1")], false), "$0.10", "9.6 cents folds, ten cents does not");
  assert.equal(smallTotal([worth("0.10", "0.1")], false), undefined);
});
