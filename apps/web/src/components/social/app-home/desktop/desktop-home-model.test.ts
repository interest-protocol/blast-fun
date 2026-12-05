import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { DEFAULT_HOTKEYS } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { DESKTOP_TAB_ORDER } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { CAP_BOX_CHARS, capNumber, capText } from "#web/components/blast-ui/blocks/home/dollar-text.ts";

import { keysFrom, tabsFrom } from "./desktop-prefs.ts";
import { liveFigures, NO_TAB_FILTER } from "../app-home-model.ts";
import {
  boardCoins,
  desktopBuyOf,
  dockFigures,
  hotkeyTarget,
  laneChoiceOf,
  nextLaneChoice,
  laneFilterOf,
  moveTab,
  nextTableSort,
  passesTabFilter,
  portfolioCoinOf,
  shownRows,
  sortByFigure,
  withRange,
  type HotkeyPress,
} from "./desktop-home-model.ts";

const press = (key: string, more: Partial<HotkeyPress> = {}): HotkeyPress => ({ key, metaKey: false, ctrlKey: false, altKey: false, ...more });

test("a key runs its action, then its tab, by the visitor's keys", () => {
  assert.deepEqual(hotkeyTarget(press("/"), DEFAULT_HOTKEYS, false), { kind: "action", action: "search" });
  assert.deepEqual(hotkeyTarget(press("l"), DEFAULT_HOTKEYS, false), { kind: "action", action: "launch" });
  assert.deepEqual(hotkeyTarget(press("?", { }), DEFAULT_HOTKEYS, false), { kind: "action", action: "help" });
  assert.deepEqual(hotkeyTarget(press("q"), DEFAULT_HOTKEYS, false), { kind: "tab", tab: DESKTOP_TAB_ORDER[0] });
  const edited = { ...DEFAULT_HOTKEYS, actions: { ...DEFAULT_HOTKEYS.actions, launch: "K" } };
  assert.deepEqual(hotkeyTarget(press("k"), edited, false), { kind: "action", action: "launch" });
  assert.equal(hotkeyTarget(press("l"), edited, false), null);
});

test("a key does nothing while typing, with a modifier, on a repeat or once taken", () => {
  assert.equal(hotkeyTarget(press("l"), DEFAULT_HOTKEYS, true), null);
  assert.equal(hotkeyTarget(press("l", { metaKey: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("l", { ctrlKey: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("l", { altKey: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("l", { repeat: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("l", { isComposing: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("l", { defaultPrevented: true }), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("Enter"), DEFAULT_HOTKEYS, false), null);
  assert.equal(hotkeyTarget(press("z"), DEFAULT_HOTKEYS, false), null);
});

test("saved keys hold only when every key is one and unique", () => {
  const saved = JSON.parse(JSON.stringify({ ...DEFAULT_HOTKEYS, actions: { ...DEFAULT_HOTKEYS.actions, launch: "K" } }));
  assert.equal(keysFrom(saved).actions.launch, "K");
  assert.equal(keysFrom({ ...saved, actions: { ...saved.actions, launch: "B" } }), DEFAULT_HOTKEYS);
  assert.equal(keysFrom({ ...saved, actions: { ...saved.actions, launch: "KK" } }), DEFAULT_HOTKEYS);
  assert.equal(keysFrom({ actions: saved.actions }), DEFAULT_HOTKEYS);
  assert.equal(keysFrom("nope"), DEFAULT_HOTKEYS);
});

test("a saved tab order holds only with each tab once; moves clamp", () => {
  const turned = [...DESKTOP_TAB_ORDER].reverse();
  assert.deepEqual(tabsFrom(turned), turned);
  assert.equal(tabsFrom([DESKTOP_TAB_ORDER[0], DESKTOP_TAB_ORDER[0], ...DESKTOP_TAB_ORDER.slice(2)]), DESKTOP_TAB_ORDER);
  assert.equal(tabsFrom(null), DESKTOP_TAB_ORDER);
  const [first, second] = DESKTOP_TAB_ORDER;
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, 1).slice(0, 2), [second, first]);
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, 99).at(-1), first);
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, -5), DESKTOP_TAB_ORDER);
});

test("market cap boxes show K, M and B", () => {
  assert.equal(capText(5000), "5K");
  assert.equal(capText(1_200_000), "1.2M");
  assert.equal(capText(950), "950");
  // A cap the short form cannot say exactly shows the shortest exact text that fits the box, so an edit keeps it.
  assert.equal(capText(10_004), "10004");
  assert.equal(capText(999_999), "999999");
  assert.equal(capText(1_000_001_000), "1000001K");
  assert.equal(capText(1_000_001_000_000), "1000001M");
  // No exact text fits: short, as before, and whole billions once short does not fit either.
  assert.equal(capText(1_000_001_001), "1B");
  assert.equal(capText(123_456_789), "123.46M");
  assert.equal(capText(12_345_670_000_000), "12346B");
  assert.equal(capText(1e21), "9999999B");
  for (const value of [10_004, 999_999, 1_000_001_000, 1_000_001_000_000]) {
    const text = capText(value);
    assert.ok(text.length <= CAP_BOX_CHARS, text);
    assert.equal(capNumber(text), value, `${text} reads back exactly`);
  }
  for (const value of [1_000_001_001, 123_456_789, 12_345_670_000_000, 1e21]) {
    const text = capText(value);
    assert.ok(text.length <= CAP_BOX_CHARS, text);
    assert.notEqual(capNumber(text), null, `${text} reads`);
  }
});

test("a change to one filter keeps a market cap bound the trader did not edit", () => {
  // 995,001,001 shows as "995M" in its box; Holders changes.
  const saved = { rows: { mcMax: "995001001", hold: "10" }, known: false };
  const shown = laneFilterOf("new", saved);
  assert.equal(shown.mcMax, "995M");
  assert.deepEqual(nextLaneChoice("new", saved, { ...shown, holders: 50 }, ["holders"]).rows, { mcMax: "995001001", hold: "50" });
  // The other box changes: still kept.
  assert.deepEqual(nextLaneChoice("new", saved, { ...shown, mcMin: "5K" }, ["mcMin"]).rows, { mcMin: "5000", mcMax: "995001001", hold: "10" });
  // The box itself is edited or cleared: the new text wins, even when it reads the same as the old label.
  assert.equal(nextLaneChoice("new", saved, { ...shown, mcMax: "996M" }, ["mcMax"]).rows.mcMax, "996000000");
  assert.equal(nextLaneChoice("new", saved, { ...shown, mcMax: "995M" }, ["mcMax"]).rows.mcMax, "995000000");
  assert.equal(nextLaneChoice("new", saved, { holders: 10 }, ["mcMax"]).rows.mcMax, undefined);
});

test("a lane's desktop filter and the phone's saved choice are the same filter", () => {
  const graduated = laneChoiceOf("graduated", { mcMin: "5K", holders: 40, lastTrade: 3 });
  assert.deepEqual(graduated, { rows: { mcMin: "5000", hold: "40", last: "180" }, known: false });
  assert.deepEqual(laneFilterOf("graduated", graduated), { mcMin: "5K", holders: 40, lastTrade: 3 });

  const fresh = laneChoiceOf("new", { age: 10, knownDev: true, mcMax: "bad" });
  assert.deepEqual(fresh, { rows: { win: "10" }, known: true });
  assert.deepEqual(laneFilterOf("new", fresh), { age: 10, knownDev: true });

  assert.deepEqual(laneChoiceOf("graduating", { progress: 80, knownDev: true }), { rows: { prog: "80" }, known: false });
});

test("the dock shows the total with cents and today's move, or nothing before the read", () => {
  assert.equal(dockFigures({ status: "loading" }, false), null);
  assert.equal(dockFigures({ status: "ready", summary: { total_usd: null, today: null } }, false), null);
  assert.deepEqual(dockFigures({ status: "ready", summary: { total_usd: 14251.95, today: { usd: -96.4, pct: -0.6 } } }, false), {
    total: "$14,251.95",
    today: { amount: "$96.40", dir: "down" },
  });
  assert.deepEqual(dockFigures({ status: "ready", summary: { total_usd: null, known_value_usd: 12, today: { usd: 0, pct: 0 } } }, false)?.today?.dir, "flat");
  assert.deepEqual(dockFigures({ status: "ready", summary: { total_usd: 1, today: null } }, true)?.today, null);
});

const COIN: PortfolioCoin = {
  coin_type: "0xabc::stone::STONE",
  symbol: "STONE",
  name: "Stone Cut",
  balance: "1",
  value_usd: "1234.50",
  basis_usd: "800.00",
  basis_complete: true,
  pnl_usd: "434.50",
  pnl_multiple: "1.5431",
} as PortfolioCoin;

test("a held coin shows its value, cost and gain, or hides them", () => {
  const shown = portfolioCoinOf(COIN, false);
  assert.equal(shown.value, "$1,235");
  assert.equal(shown.cost, "$800.00");
  assert.deepEqual(shown.gain, { amount: "$434.50", dir: "up", pct: "+54.3%" });
  assert.equal(shown.buy.label, "Buy Stone Cut");
  const hidden = portfolioCoinOf(COIN, true);
  assert.equal(hidden.cost, null);
  assert.equal(hidden.gain, null);
  assert.notEqual(hidden.value, shown.value);
  assert.deepEqual(portfolioCoinOf({ ...COIN, pnl_usd: "-10.00", pnl_multiple: "0.9000" }, false).gain, { amount: "$10.00", dir: "down", pct: "−10.0%" });
  assert.equal(portfolioCoinOf({ ...COIN, pnl_usd: null, pnl_multiple: null, value_usd: null }, false).value, "—");
});

test("the header's buy pill reads the phone ticker's buy", () => {
  assert.equal(desktopBuyOf(null), null);
  const buy = desktopBuyOf({
    id: "t1",
    who: { name: "ana", avatar: null },
    verb: "backed",
    amount: 37.46,
    pay: "SUI",
    big: false,
    coin: { symbol: "STONE", name: "Stone Cut", href: "/coin/x", logo: null },
  });
  assert.equal(buy?.amount, "37.5 SUI");
  assert.equal(buy?.presale, true);
  assert.equal(desktopBuyOf({ ...{ id: "t2", who: { name: "b", avatar: null }, verb: "bought", amount: 1234.6, pay: "SUI", big: true, coin: { symbol: "S", name: "S", href: "/", logo: null } } })?.amount, "1,235 SUI");
});

test("a tab's Filters keep rows inside each set range; an unknown figure fails a set range", () => {
  const filter = withRange(withRange(NO_TAB_FILTER, "mc", "min", "10K"), "vol", "max", "1M");
  assert.equal(passesTabFilter(filter, { mc: "25000", vol: "5000" }, false), true);
  assert.equal(passesTabFilter(filter, { mc: "9999", vol: "5000" }, false), false);
  assert.equal(passesTabFilter(filter, { mc: "25000", vol: "2000000" }, false), false);
  assert.equal(passesTabFilter(filter, { mc: null, vol: "5000" }, false), false);
  // An end that does not read filters nothing; clearing a box drops it.
  assert.equal(passesTabFilter(withRange(NO_TAB_FILTER, "mc", "min", "abc"), { mc: null }, false), true);
  assert.deepEqual(withRange(filter, "mc", "min", "").ranges.mc, {});
  assert.equal(passesTabFilter({ ...NO_TAB_FILTER, verified: true }, {}, false), false);
  assert.equal(passesTabFilter({ ...NO_TAB_FILTER, verified: true }, {}, true), true);
});

test("Show more adds the board's step to each tab's first rows", () => {
  assert.equal(shownRows("launches", 0), 9);
  assert.equal(shownRows("launches", 2), 17);
  assert.equal(shownRows("trending", 1), 20);
  assert.equal(shownRows("following", 1), 25);
});

test("a Trending header sorts highest first, then lowest first, then the read's order; unknowns stay last", () => {
  const first = nextTableSort(null, "mc");
  assert.deepEqual(first, { key: "mc", asc: false });
  assert.deepEqual(nextTableSort(first, "mc"), { key: "mc", asc: true });
  assert.equal(nextTableSort({ key: "mc", asc: true }, "mc"), null);
  assert.deepEqual(nextTableSort(first, "vol"), { key: "vol", asc: false });
  const rows = [{ v: 2 }, { v: null }, { v: 5 }, { v: 1 }];
  const figure = (row: { v: number | null }) => row.v;
  assert.deepEqual(sortByFigure(rows, first, figure).map((row) => row.v), [5, 2, 1, null]);
  assert.deepEqual(sortByFigure(rows, { key: "mc", asc: true }, figure).map((row) => row.v), [1, 2, 5, null]);
  assert.equal(sortByFigure(rows, null, figure), rows);
});

test("board coins: every lane's row as a search view and a swap market; a curve coin carries its launch", () => {
  const now = 1_800_000_000_000;
  const row = (key: string, over: Record<string, unknown>) => ({
    presale_id: null, launch_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), name: `${key} coin`, decimals: 9, icon_url: null,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: now, progress_bps: 5_000, known_deployer: false,
    launched_ms: now - 120_000, last_trade_ms: now, price_usd: "0.00002", price_as_of_ms: now, change_24h_bps: 180, spark: [],
    verified_team: true, links: { x: null, website: null, telegram: null }, live_inputs: { circulating_supply: "1000000000000000000" },
    lifecycle: "live", tradable: true, curve: { lifecycle: "live" }, sale: null, quote: { symbol: "SUI", type: "0x2::sui::SUI" },
    ...over,
  }) as unknown as AppHomeCoin;
  const curve = row("a", { launch_id: "0xlaunch" });
  const done = row("b", { lifecycle: "migrated", curve: null });
  const { views, markets } = boardCoins({ new: [curve], graduating: [], graduated: [done] }, liveFigures, now);
  assert.deepEqual(views.map((view) => [view.symbol, view.kind]), [["A", "bonding"], ["B", "graduated"]]);
  assert.equal(markets[0]?.coin.launch_id, "0xlaunch", "the dialog routes a curve coin to its curve");
  assert.equal(markets[1]?.coin.launch_id, undefined);
  assert.deepEqual(markets[0]?.change, { text: "+1.8%", dir: "up" });
  assert.equal(markets[0]?.marketCap, views[0]?.marketCap);
  assert.equal(markets[0]?.verified, true);
  assert.deepEqual(boardCoins(null, liveFigures, now), { views: [], markets: [] });
});
