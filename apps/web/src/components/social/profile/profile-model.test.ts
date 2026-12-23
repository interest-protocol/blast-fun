import assert from "node:assert/strict";
import test from "node:test";

import { multiple, px, signedUsd0, timeLeft } from "@blast/core/lib/format.ts";
import type { MePresalePosition, ProfileCall, ProfilePresale } from "@blast/core/modules/social/contracts/profile-page.ts";
import { NO_COST_BASIS, NO_PORTFOLIO_TREND, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { editRefusalMessage, nameCheck } from "./edit-profile";
import {
  balanceCoins,
  callFigures,
  goldFigures,
  moneyParts,
  mutualsLine,
  positionView,
  vestingView,
} from "./profile-model";

const NOW = Date.UTC(2026, 9, 3, 12);
const HOUR = 3_600_000;

function presale(id: string, status: ProfilePresale["status"], over: Partial<ProfilePresale> = {}): ProfilePresale {
  return { presale_id: `0x${id.padStart(64, "0")}`, symbol: id.toUpperCase(), name: id, icon_url: "", status, venue: "cetus", start_ms: Date.UTC(2026, 9, 14, 18), end_ms: NOW + 6 * HOUR + 12 * 60_000 + 41_000, fill_pct: 73, quote_symbol: "USDC", quote_decimals: 6, launched_ms: null, first_unlock_ms: null, ...over };
}

function call(p: ProfilePresale, over: Partial<ProfileCall> = {}): ProfileCall {
  return {
    presale: p, committed_usd: "300.00", committed_atoms: "300000000", entry_price_usd: null, price_usd: null, multiple: null,
    value_usd: null, pnl_usd: null, last_commit_ms: NOW, series: null, ...over,
  };
}

test("UI-06: shared formats build the prototype's strings (px, multiple, timeLeft) and a signed PnL", () => {
  assert.equal(px(3.42), "$3.42");
  assert.equal(px(0.2109), "$0.2109");
  assert.equal(px(0.0005), "$0.0005");
  assert.equal(px(0.000556), "$0.000556");
  assert.equal(multiple(4.2), "4.2×");
  assert.equal(timeLeft(11 * 24 * HOUR), "11d 0h");
  assert.equal(timeLeft(6 * HOUR + 12 * 60_000 + 41_000), "6h 12m");
  assert.equal(timeLeft(76_000), "1m 16s");
  assert.equal(timeLeft(-5), "0m 0s");
  assert.equal(signedUsd0(3240.4), "+$3,240");
  assert.equal(signedUsd0(-120), "−$120");
  assert.equal(signedUsd0(0.3), "$0");
});

test("UI-06: the mutuals line names first names and adds 'and others you follow' only when there are more", () => {
  const people = [{ callsign: "mirachen", display_name: "Mira Chen", avatar_url: null }, { callsign: "theopark", display_name: "Theo Park", avatar_url: null }, { callsign: "ana", display_name: null, avatar_url: null }];
  assert.equal(mutualsLine({ accounts: people, total: 9 }), "Followed by Mira, Theo, ana and others you follow");
  assert.equal(mutualsLine({ accounts: people, total: 3 }), "Followed by Mira, Theo and ana");
  assert.equal(mutualsLine({ accounts: people.slice(0, 1), total: 1 }), "Followed by Mira");
  assert.equal(mutualsLine({ accounts: [], total: 0 }), null);
});

test("a call reads as what was paid, the price then and now, and the multiple once it trades", () => {
  const trading = callFigures(call(presale("kstl", "trading"), { entry_price_usd: "0.0005", price_usd: "0.0021", multiple: "4.2000" }));
  assert.deepEqual(trading, { paid: "$300", prices: "$0.0005 → $0.0021", result: { text: "4.2×", tone: "up" } });
  assert.deepEqual(callFigures(call(presale("lumn", "trading"), { entry_price_usd: "0.002", price_usd: "0.0013", multiple: "0.6500" })).result, { text: "0.7×", tone: "down" });
  assert.deepEqual(callFigures(call(presale("mrdn", "open"), { committed_usd: "2000.00" })), { paid: "$2,000", prices: null, result: null });
  assert.equal(callFigures(call(presale("cblt", "funded"), { entry_price_usd: "0.001" })).prices, "$0.001");
});

test("UI-06 (§6.3): the gold card sums the known parts; an unavailable part makes the total unknown, never smaller", () => {
  const portfolio: SocialPortfolio = {
    balances: { sui: { atoms: "412380000000", usd: "1410.34" }, usdc: { atoms: "860000000", usd: "860.00" } },
    positions: [
      { presale_id: "0x1", symbol: "A", commitment: "100000000", status: "open", claimed_tokens: null, claimed_quote_refund: null, quote_symbol: "USDC", quote_decimals: 6, sale_decimals: 9, ...NO_COST_BASIS },
      { presale_id: "0x2", symbol: "B", commitment: "750000000", status: "closed", claimed_tokens: null, claimed_quote_refund: null, quote_symbol: "USDC", quote_decimals: 6, sale_decimals: 9, ...NO_COST_BASIS },
      { presale_id: "0x3", symbol: "C", commitment: "250000000", status: "claimable", claimed_tokens: null, claimed_quote_refund: null, quote_symbol: "USDC", quote_decimals: 6, sale_decimals: 9, ...NO_COST_BASIS },
    ],
    coins: null,
    vesting: null,
    totals: null,
    trend: NO_PORTFOLIO_TREND,
    // R3-40: the server's dollars over every quote (`position-value.ts`); the card reads them.
    commitments: { committed_usd: "850.00", claimable_usd: "250.00" },
    prices_as_of_ms: NOW,
    unavailable: ["coins", "vesting", "totals"],
  };
  const figures = goldFigures(portfolio);
  assert.deepEqual(figures, { total: null, committed: 850, claimable: 250, tokens: null, usdc: 860, sui: 1410.34, suiQty: 412.38, usdcQty: 860 });
  assert.deepEqual(moneyParts(4760.34), { whole: "$4,760", cents: ".34" });
  assert.equal(goldFigures({ ...portfolio, balances: null }).total, null);
  const coins = balanceCoins(figures);
  assert.deepEqual(coins.map((coin) => coin.name), ["SUI", "USDC"]);
});

test("UI-06 (OA-14, OA-44): the edit sheet's name rule and its copy, the gate's hint and empty line, and the refusals", () => {
  assert.deepEqual(nameCheck("  Kai   Moreno ", "kaimoreno"), { state: "ok", length: 10, message: "Your handle stays @kaimoreno." });
  assert.deepEqual(nameCheck("   ", "kaimoreno"), { state: "bad", length: 0, message: "Your name can’t be empty.", action: "Enter a name" });
  assert.equal(nameCheck("x".repeat(33), "kaimoreno").state, "bad");
  assert.equal(nameCheck("Kai\u200bMoreno", "kaimoreno").state, "bad");
  assert.equal(nameCheck("🚀".repeat(32), "kaimoreno").state, "ok");
  assert.equal(editRefusalMessage({ status: "refused", code: "blocked_term", retryAfterSeconds: null }), "Your profile contains a word that is not allowed. Code: blocked_term.");
  assert.equal(editRefusalMessage({ status: "refused", code: "picture_upload_unavailable", retryAfterSeconds: 30 }), "Photo uploads are not available right now. Nothing was saved. Code: picture_upload_unavailable.");
  assert.equal(editRefusalMessage({ status: "error" }), "Nothing was saved. Check your connection and try again. Code: request_failed.");
});

test("UI-06 (live design: your holdings): positions, sale coins and vesting rows read as the design's", () => {
  const extra = { committed_atoms: "0", claimed_tokens: null, refunded_usd: null, refunded_atoms: null, value_usd: null, multiple: null, ...NO_COST_BASIS };
  const view = (p: MePresalePosition) => { const v = positionView(p, false, NOW); return [v.sub, v.value, v.note, v.claim?.kind ?? null]; };
  assert.deepEqual(view({ presale: presale("mrdn", "open"), committed_usd: "100.00", status: "open", ...extra }), ["73% filled", "$100", "6h 12m left", null]);
  assert.deepEqual(view({ presale: presale("cblt", "funded"), committed_usd: "500.00", status: "closed", ...extra }), [null, "$500", "Claim at launch", null]);
  assert.deepEqual(view({ presale: presale("hlcn", "cancelled"), committed_usd: "250.00", status: "claimable", ...extra }), [null, "$250", "Refund ready", "claim_refund"]);
  assert.deepEqual(view({ presale: presale("hlcn", "cancelled"), committed_usd: "250.00", status: "delivered", ...extra, refunded_usd: "250.00" }), [null, "$250", "Refunded in USDC", null]);
  assert.deepEqual(view({ presale: presale("kstl", "trading"), committed_usd: "300.00", status: "delivered", committed_atoms: "300000000", claimed_tokens: "600000", refunded_usd: null, refunded_atoms: null, value_usd: "1260.00", multiple: "4.2000", ...NO_COST_BASIS }), ["600,000 claimed", "$1,260", "4.2×", null]);
  assert.equal(positionView({ presale: presale("mrdn", "open"), committed_usd: "100.00", status: "open", ...extra }, true, NOW).value, "••••");

  // T-020: the gold card's Tokens are the portfolio's sale coins.
  const base: SocialPortfolio = {
    balances: { usdc: { atoms: "100000000", usd: null }, sui: { atoms: "0", usd: "0.00" } }, positions: [],
    commitments: { committed_usd: "0.00", claimable_usd: "0.00" },
    coins: [], vesting: { has_schedule: false, href: null }, totals: null, trend: NO_PORTFOLIO_TREND, prices_as_of_ms: null, unavailable: ["totals"],
  };
  const held = (value_usd: string | null) => [{ coin_type: "0xk::kstl::KSTL", symbol: "KSTL", balance: "1", value_usd, ...NO_COST_BASIS }];
  assert.deepEqual([goldFigures({ ...base, coins: held("20.00") }).tokens, goldFigures({ ...base, coins: held("20.00") }).total], [20, 120]);
  assert.deepEqual([goldFigures({ ...base, coins: held(null) }).tokens, goldFigures({ ...base, coins: held(null) }).total], [null, null]);
  assert.deepEqual([goldFigures(base).tokens, goldFigures(base).total], [0, 100]);
  // An unread holding is unknown; an empty list above is a confirmed zero.
  assert.deepEqual([goldFigures({ ...base, coins: null }).tokens, goldFigures({ ...base, coins: null }).total], [null, null]);

  const DAY = 86_400_000;
  const vesting = { schedule_id: "v", presale: presale("lumn", "trading"), symbol: "LUMN", total: "400000", claimed: "10000", claimable: "21111", claimable_usd: null, start_ms: NOW - 14 * 24 * HOUR, cliff_end_ms: NOW - 14 * 24 * HOUR, end_ms: NOW + 166 * 24 * HOUR, vested_pct: 7 };
  const v = vestingView(vesting, false, NOW);
  assert.deepEqual([v.title, v.sub, v.progress, v.right.kind === "claim" ? v.right.label : ""], ["lumn · Vesting", "400,000 LUMN · linear over 6 mo", "7% unlocked", "Claim 21,111 LUMN"]);
  assert.equal(v.remaining, "fully vested in 6 mo");
  // #173: a creator's raise vests in the quote coin and says so.
  const raise = vestingView({ ...vesting, symbol: "TSUI", total: "690", claimable: "69" }, false, NOW);
  assert.deepEqual([raise.sub, raise.right.kind === "claim" ? raise.right.label : ""], ["690 TSUI · linear over 6 mo", "Claim 69 TSUI"]);
  // A backend from before #173 sends no symbol: the sale coin's, as before.
  assert.equal(vestingView({ ...vesting, symbol: undefined }, false, NOW).sub, "400,000 LUMN · linear over 6 mo");
  // OA-18: a 3-month cliff from launch (the design's "linear over 12 mo, 3-mo cliff"): until it ends, "Cliff / ends in <time left>".
  const start = Date.UTC(2026, 9, 1);
  const cliff = vestingView({ ...vesting, start_ms: start, cliff_end_ms: start + 90 * DAY, end_ms: start + 360 * DAY, claimable: "0", claimed: "0", vested_pct: 0 }, false, start + 10 * DAY);
  assert.deepEqual(cliff.right, { kind: "figures", top: "Cliff", bottom: "ends in 3 mo", tone: null });
  assert.equal(cliff.sub, "400,000 LUMN · linear over 12 mo, 3-mo cliff");
  assert.deepEqual(cliff.balances, { claimed: "0", remaining: "400,000", available: "0" });
});

test("A-03, A-04, P-13: a holding's Claim carries what it claims in place, with the gate's toast; hidden amounts never reach the toast", () => {
  const extra = { committed_atoms: "250000000", claimed_tokens: null, refunded_usd: null, refunded_atoms: null, value_usd: null, multiple: null, ...NO_COST_BASIS };
  const target = (p: MePresalePosition) => positionView(p, true, NOW).claim;
  const hlcn = presale("hlcn", "cancelled");
  assert.deepEqual(target({ presale: hlcn, committed_usd: "250.00", status: "claimable", ...extra }), {
    key: `refund:${hlcn.presale_id}`, kind: "claim_refund", presaleId: hlcn.presale_id,
    done: { title: "250.00 USDC refund claimed", sub: "From hlcn, now in your USDC" },
  });
  const kstl = presale("kstl", "trading");
  assert.deepEqual(target({ presale: kstl, committed_usd: "300.00", status: "claimable", ...extra })?.key, `tokens:${kstl.presale_id}`);
  const vesting = { schedule_id: `0x${"70".repeat(32)}`, presale: presale("lumn", "trading"), symbol: "LUMN", total: "400000", claimed: "10000", claimable: "21111", claimable_usd: null, start_ms: NOW - 14 * 24 * HOUR, cliff_end_ms: NOW - 14 * 24 * HOUR, end_ms: NOW + 166 * 24 * HOUR, vested_pct: 7 };
  const right = vestingView(vesting, true, NOW).right;
  assert.deepEqual(right.kind === "claim" && [right.label, right.target], [
    "Claim •••• LUMN",
    { key: `vesting:${vesting.schedule_id}`, kind: "claim_vesting", presaleId: vesting.presale.presale_id, scheduleId: vesting.schedule_id, vesting: { claimed: vesting.claimed, claimable: vesting.claimable }, done: { title: "Claimed 21,111 LUMN", sub: "lumn · Vesting" } },
  ]);
});

test("R3-40-AC-1: a profile reads a SUI sale's calls and positions in dollars, as the gate's rows do; with no dollar figure, in SUI from the atoms; a refund names SUI", () => {
  const drift = presale("drft", "open", { quote_symbol: "SUI", quote_decimals: 9 });
  const luca = call(drift, { committed_usd: "13680.00", committed_atoms: "4000000000000" });
  assert.equal(callFigures(luca).paid, "$13,680");
  const trading = call(presale("drft", "trading", { quote_symbol: "SUI", quote_decimals: 9 }), {
    committed_usd: "13680.00", committed_atoms: "4000000000000", entry_price_usd: "0.00076", price_usd: "0.0021", multiple: "2.7600",
  });
  assert.deepEqual([callFigures(trading).paid, callFigures(trading).prices], ["$13,680", "$0.00076 → $0.0021"]);
  const extra = { claimed_tokens: null, refunded_usd: null, refunded_atoms: null, value_usd: null, multiple: null, ...NO_COST_BASIS };
  const priced: MePresalePosition = { presale: drift, committed_usd: "427.50", committed_atoms: "125000000000", status: "open", ...extra };
  assert.equal(positionView(priced, false, NOW).value, "$428");
  // `committed_usd` is null without a fresh SUI price (it used to carry SUI units as dollars): the row reads the atoms.
  const mine: MePresalePosition = { ...priced, committed_usd: null };
  assert.equal(positionView(mine, false, NOW).value, "125 SUI");
  assert.equal(positionView(mine, true, NOW).value, "••••");
  const back = positionView({ ...mine, presale: { ...drift, status: "cancelled" }, status: "delivered", refunded_atoms: "125000000000" }, false, NOW);
  assert.deepEqual([back.value, back.note], ["125 SUI", "Refunded in SUI"]);
});

test("vesting claims show a short unlocked amount (Jose: no nine-decimal walls) and say how long is left", () => {
  const vesting = { schedule_id: "v", presale: presale("lumn", "trading"), symbol: "LUMN", total: "440000000", claimed: "10000.000000001", claimable: "21111.123456789", claimable_usd: null, start_ms: NOW - 14 * 24 * HOUR, cliff_end_ms: NOW - 14 * 24 * HOUR, end_ms: NOW + 166 * 24 * HOUR, vested_pct: 7 };
  const view = vestingView(vesting, false, NOW);
  assert.equal(view.right.kind === "claim" ? view.right.label : "", "Claim 21,111 LUMN");
  assert.equal(view.balances.available, "21,111");
  assert.equal(view.balances.claimed, "10,000");
  assert.equal(view.progress, "7% unlocked");
  assert.equal(view.remaining, "fully vested in 6 mo");
  assert.equal(view.right.kind === "claim" ? view.right.target.done.title : "", "Claimed 21,111 LUMN");
});

test("vesting remaining balances shorten big amounts, include unlocked funds, and hide with other amounts", () => {
  const schedule = { schedule_id: "v", presale: presale("lumn", "trading"), symbol: "LUMN", total: "9007199254740993.000000009", claimed: "0.000000008", claimable: "1", claimable_usd: null, start_ms: NOW - HOUR, cliff_end_ms: NOW - HOUR, end_ms: NOW + HOUR, vested_pct: 50 };
  assert.equal(vestingView(schedule, false, NOW).balances.remaining, "9007199.25B");
  assert.equal(vestingView({ ...schedule, claimed: schedule.total, claimable: "0" }, false, NOW).balances.remaining, "0");
  assert.equal(vestingView({ ...schedule, total: "1", claimed: "2" }, false, NOW).balances.remaining, "—");
  assert.deepEqual(vestingView(schedule, true, NOW).balances, { claimed: "••••", remaining: "••••", available: "••••" });
});

// Fails if a presale row rounds a real amount under a dollar to whole dollars, so a $0.06 refund reads "$0".
test("a presale row's refund or value under a dollar reads in cents, never $0", () => {
  const sold = presale("hlcn", "cancelled");
  const refunded: MePresalePosition = {
    presale: sold, status: "delivered", committed_usd: "0.06", committed_atoms: "60000", claimed_tokens: null,
    refunded_usd: "0.06", refunded_atoms: "60000", value_usd: null, multiple: null, ...NO_COST_BASIS,
  };
  assert.equal(positionView(refunded, false, NOW).value, "$0.06");
  // The route's two places send 0.4 of a cent as "0.00"; the atoms say it is real.
  assert.equal(positionView({ ...refunded, refunded_usd: "0.00", refunded_atoms: "4000" }, false, NOW).value, "<$0.01");
  const held = positionView({ ...refunded, presale: presale("kstl", "trading"), claimed_tokens: "600", refunded_usd: null, refunded_atoms: null, value_usd: "0.40" }, false, NOW);
  assert.equal(held.value, "$0.40");
  const top = (claimed_tokens: string | null) => positionView({ ...refunded, presale: presale("kstl", "trading"), claimed_tokens, value_usd: "0.00" }, false, NOW).value;
  // A "0.00" value is real only with tokens in hand.
  assert.deepEqual([top("600"), top("0"), top(null)], ["<$0.01", "$0", "$0"]);
});
