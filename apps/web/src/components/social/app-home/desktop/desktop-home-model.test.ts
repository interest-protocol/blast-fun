import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { trendingSwapMarkets } from "../swap/swap-market-model.ts";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { DEFAULT_HOTKEYS, keysInOrder } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { blastColumns, switchColumn, TABLE_COLUMNS } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import { DESKTOP_TAB_ORDER } from "#web/components/blast-ui/blocks/home/desktop/desktop-tabs.ts";
import { TRENDING_LISTS, TRENDING_SORTS } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import { CAP_BOX_CHARS, capNumber, capText } from "#web/components/blast-ui/blocks/home/dollar-text.ts";

import { KEYS_KEY, keysFrom, saveDesktopPrefs, tabsFrom } from "./desktop-prefs.ts";
import { liveFigures } from "../app-home-model.ts";
import { TRENDING_ORDER } from "../phone-home-model.ts";
import {
  boardCoins,
  cashCoinOf,
  desktopBuyOf,
  balanceFigures,
  heldFigures,
  HEADER_SORTS,
  headerOfSort,
  hotkeyTarget,
  laneChoiceOf,
  nextLaneChoice,
  laneFilterOf,
  moveTab,
  portfolioCoinOf,
  shownRows,
  tableChange,
  headerPress,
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
  assert.deepEqual(keysFrom({ ...saved, actions: { ...saved.actions, launch: "T" } }), DEFAULT_HOTKEYS);
  assert.deepEqual(keysFrom({ ...saved, actions: { ...saved.actions, launch: "KK" } }), DEFAULT_HOTKEYS);
  assert.deepEqual(keysFrom({ actions: saved.actions }), DEFAULT_HOTKEYS);
  assert.deepEqual(keysFrom("nope"), DEFAULT_HOTKEYS);
  // A set this device cannot use still leaves Q on the tab in the first place.
  const turned = [...DESKTOP_TAB_ORDER].reverse();
  assert.deepEqual(turned.map((tab) => keysFrom("nope", turned).tabs[tab]), ["Q", "W", "E"]);
});

const legacyActions = { search: "/", launch: "L", blast: "B", swap: "S", portfolio: "P", sound: "M", pay: "U", view: "G", display: "D", help: "?" };

test("every default shortcut reaches one action or tab", () => {
  const { actions, tabs } = DEFAULT_HOTKEYS;
  for (const [action, key] of Object.entries(actions)) {
    assert.deepEqual(hotkeyTarget(press(key.toLowerCase()), DEFAULT_HOTKEYS, false), { kind: "action", action });
  }
  for (const [tab, key] of Object.entries(tabs)) {
    assert.deepEqual(hotkeyTarget(press(key.toLowerCase()), DEFAULT_HOTKEYS, false), { kind: "tab", tab });
  }
  assert.deepEqual(keysFrom({ actions: legacyActions, tabs }), DEFAULT_HOTKEYS);
});

test("adding shortcuts preserves earlier bindings, including O and B", () => {
  const actions = { ...legacyActions, blast: "L", launch: "B", sound: "O", display: "A", view: "R", swap: "N" };
  const updated = keysFrom({ actions, tabs: DEFAULT_HOTKEYS.tabs });
  assert.equal(updated.actions.launch, "B");
  assert.equal(updated.actions.sound, "O");
  assert.equal("blast" in updated.actions, false);
  const keys = [...Object.values(updated.actions), ...Object.values(updated.tabs)];
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keysFrom(updated), updated);
});

test("B turns Blast mode on, also with keys saved while it had T or before there was one; a key the reader set stays", () => {
  const { tabs } = DEFAULT_HOTKEYS;
  const rest = Object.fromEntries(Object.entries(DEFAULT_HOTKEYS.actions).filter(([action]) => action !== "buyMode"));
  const before = { ...rest, preset: "B" };
  assert.deepEqual(hotkeyTarget(press("b"), DEFAULT_HOTKEYS, false), { kind: "action", action: "buyMode" });
  assert.deepEqual(keysFrom({ actions: before, tabs }), DEFAULT_HOTKEYS);
  assert.deepEqual(keysFrom({ actions: { ...before, buyMode: "T" }, tabs }), DEFAULT_HOTKEYS);
  for (const [name, own] of Object.entries({
    "Blast mode": { ...before, buyMode: "Z" },
    "the preset": { ...before, buyMode: "T", preset: "Z" },
    "another action": { ...before, buyMode: "Z", launch: "T" },
  })) assert.deepEqual(keysFrom({ actions: own, tabs }).actions, own, name);
  assert.deepEqual(keysFrom({ actions: { ...before, launch: "T" }, tabs }).actions, { ...before, launch: "T", buyMode: "F" });

  // Whoever sets T for it from here on keeps T.
  const chosen = { actions: { ...before, buyMode: "T" }, tabs } as typeof DEFAULT_HOTKEYS;
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  Object.assign(globalThis, { window: { localStorage: storage } });
  try { saveDesktopPrefs({ keys: chosen }); } finally { Reflect.deleteProperty(globalThis, "window"); }
  assert.deepEqual(keysFrom(JSON.parse(kept.get(KEYS_KEY)!)), chosen);
});

test("keys saved while Following held one deal the three tabs Q W E again", () => {
  const actions = { ...legacyActions, launch: "K", following: "E" };
  const old = keysFrom({ actions, tabs: { ...DEFAULT_HOTKEYS.tabs, posts: "R" } });
  assert.equal("following" in old.actions, false, "the Following key is gone");
  assert.equal(old.actions.launch, "K", "the reader's own action keys stay");
  assert.deepEqual(old.tabs, DEFAULT_HOTKEYS.tabs, "and the strip reads Q W E");
  assert.deepEqual(hotkeyTarget(press("e"), old, false), { kind: "tab", tab: "posts" }, "E is Posts, never Following");
  const savedAsATab = keysFrom({ actions: legacyActions, tabs: { ...DEFAULT_HOTKEYS.tabs, posts: "R", following: "E" } });
  assert.deepEqual(savedAsATab.tabs, DEFAULT_HOTKEYS.tabs);
});

test("the migrated keys are dealt over the reader's own strip, and an action on Q W E is swapped, not dropped", () => {
  const [launches, trending, posts] = DESKTOP_TAB_ORDER;
  const turned = [posts!, launches!, trending!];
  const saved = { actions: { ...legacyActions, following: "E" }, tabs: { [posts!]: "Q", [launches!]: "W", [trending!]: "R" } };
  const dealt = keysFrom(saved, turned);
  assert.deepEqual(turned.map((tab) => dealt.tabs[tab]), ["Q", "W", "E"], "the strip still reads Q W E left to right");
  assert.deepEqual(hotkeyTarget(press("q"), dealt, false), { kind: "tab", tab: posts }, "Q reaches the tab in the first place");

  const taken = keysFrom({ actions: { ...legacyActions, view: "E", following: "G" }, tabs: { ...DEFAULT_HOTKEYS.tabs, posts: "R" } });
  assert.deepEqual(taken.tabs, DEFAULT_HOTKEYS.tabs, "Posts takes E");
  assert.equal(taken.actions.view, "R", "and the action that held E takes the key Posts gave up");
  assert.equal(taken.actions.launch, DEFAULT_HOTKEYS.actions.launch, "the rest of the reader's keys are untouched");
});

test("a saved tab order holds only with each tab once; moves clamp", () => {
  const turned = [...DESKTOP_TAB_ORDER].reverse();
  assert.deepEqual(tabsFrom(turned), turned);
  assert.equal(tabsFrom([DESKTOP_TAB_ORDER[0], DESKTOP_TAB_ORDER[0], ...DESKTOP_TAB_ORDER.slice(2)]), DESKTOP_TAB_ORDER);
  assert.equal(tabsFrom(null), DESKTOP_TAB_ORDER);
  assert.deepEqual(tabsFrom(["posts", "following", "trending", "launches"]), ["posts", "trending", "launches"], "an order saved with the old Following tab keeps the rest");
  const [first, second] = DESKTOP_TAB_ORDER;
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, 1).slice(0, 2), [second, first]);
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, 99).at(-1), first);
  assert.deepEqual(moveTab(DESKTOP_TAB_ORDER, first!, -5), DESKTOP_TAB_ORDER);
});

test("a moved tab takes its new place's key, so the strip reads Q W E left to right", () => {
  const [first, second, third] = DESKTOP_TAB_ORDER;
  const board = DEFAULT_HOTKEYS.tabs;
  const next = moveTab(DESKTOP_TAB_ORDER, third!, 0);
  const dealt = keysInOrder(DESKTOP_TAB_ORDER, next, board);
  assert.deepEqual(next.map((tab) => dealt[tab]), ["Q", "W", "E"], "the keys stay in the strip's order");
  assert.equal(dealt[third!], "Q", "the tab that moved to the front answers to the first key");
  assert.equal(dealt[first!], "W", "and the one it displaced takes the next");
  // Keys a reader set themselves move the same way: by place, keeping the order they put them in.
  const mine = { ...board, [first!]: "A", [second!]: "S", [third!]: "D" };
  const turned = [...DESKTOP_TAB_ORDER].reverse();
  assert.deepEqual(turned.map((tab) => keysInOrder(DESKTOP_TAB_ORDER, turned, mine)[tab]), ["A", "S", "D"]);
  assert.deepEqual(keysInOrder(DESKTOP_TAB_ORDER, DESKTOP_TAB_ORDER, board), board, "no move, no change");
});

test("market cap boxes read and show K, M and B", () => {
  assert.equal(capNumber("5K"), 5000);
  assert.equal(capNumber(" 1.2m "), 1_200_000);
  assert.equal(capNumber("950"), 950);
  assert.equal(capNumber("5Q"), null);
  assert.equal(capNumber(""), null);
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
  const graduated = laneChoiceOf("graduated", { age: 1440, mcMin: "5K", volume: 5000, liquidity: 10000, holders: 40, lastTrade: 3 });
  assert.deepEqual(graduated, { rows: { mcMin: "5000", vol: "5000", liq: "10000", hold: "40", win: "1440", last: "180" }, known: false });
  assert.deepEqual(laneFilterOf("graduated", graduated), { age: 1440, mcMin: "5K", volume: 5000, liquidity: 10000, holders: 40, lastTrade: 3 });

  const fresh = laneChoiceOf("new", { age: 10, verified: true, mcMax: "bad" });
  assert.deepEqual(fresh, { rows: { win: "10" }, known: true });
  assert.deepEqual(laneFilterOf("new", fresh), { age: 10, verified: true });

  // Verified is every lane's, and the phone's sheet reads the same switch.
  const graduating = laneChoiceOf("graduating", { progress: 80, verified: true });
  assert.deepEqual(graduating, { rows: { prog: "80" }, known: true });
  assert.deepEqual(laneFilterOf("graduating", graduating), { progress: 80, verified: true });
});

test("the header balance shows the total with cents and today's move, or nothing before the read", () => {
  assert.equal(balanceFigures({ status: "loading" }, false), null);
  assert.equal(balanceFigures({ status: "ready", summary: { total_usd: null, today: null } }, false), null);
  assert.deepEqual(balanceFigures({ status: "ready", summary: { total_usd: 14251.95, today: { usd: -96.4, pct: -0.6 } } }, false), {
    total: "$14,251.95",
    today: { amount: "0.6%", dir: "down" },
    todayUsd: "$96.40",
    empty: false,
  });
  assert.deepEqual(balanceFigures({ status: "ready", summary: { total_usd: 12, today: { usd: 0, pct: 0 } } }, false)?.today?.dir, "flat");
  const hidden = balanceFigures({ status: "ready", summary: { total_usd: 14251.95, today: null } }, true);
  assert.equal(hidden?.today, null);
  assert.equal(hidden?.empty, false);
  const tinyBalance = balanceFigures({ status: "ready", summary: { total_usd: 0.004, today: null } }, false);
  assert.equal(tinyBalance?.total, "<$0.01");
  assert.equal(tinyBalance?.empty, false);
  // A read $0 offers Deposit; an unpriced balance is not $0.
  assert.equal(balanceFigures({ status: "ready", summary: { total_usd: 0, today: null } }, false)?.empty, true);
  assert.equal(balanceFigures({ status: "ready", summary: { total_usd: 0, unpriced_assets: true, today: null } }, false)?.empty, false);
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
  assert.equal(shown.buy?.label, "Buy Stone Cut");
  const hidden = portfolioCoinOf(COIN, true);
  assert.equal(hidden.cost, null);
  assert.equal(hidden.gain, null);
  assert.notEqual(hidden.value, shown.value);
  assert.deepEqual(portfolioCoinOf({ ...COIN, pnl_usd: "-10.00", pnl_multiple: "0.9000" }, false).gain, { amount: "$10.00", dir: "down", pct: "−10.0%" });
  assert.equal(portfolioCoinOf({ ...COIN, pnl_usd: null, pnl_multiple: null, value_usd: null }, false).value, "");
});

test("a coin in Positions shows what it is worth and the gain, never a figure nobody knows", () => {
  assert.deepEqual(heldFigures(COIN, false), { usd: 1234.5, worth: "$1,235", gain: { dir: "up", text: "+$434.50" } });
  assert.deepEqual(heldFigures({ ...COIN, pnl_usd: "-10.00", pnl_multiple: "0.9000" }, false).gain, { dir: "down", text: "\u2212$10.00" });
  assert.deepEqual(heldFigures({ ...COIN, basis_usd: null, pnl_usd: null, pnl_multiple: null }, false), { usd: 1234.5, worth: "$1,235", gain: null }, "its cost is unknown");
  assert.deepEqual(heldFigures(COIN, true), { usd: 1234.5, worth: "\u2022\u2022\u2022\u2022", gain: null }, "hidden balances");
  for (const unknown of [null, { ...COIN, value_usd: null }]) assert.deepEqual(heldFigures(unknown, false), { usd: null, worth: "", gain: null });
});

test("rounded dollars or a rounded multiple keep the direction of a small return", () => {
  const gain = (usd: string, multiple: string) => portfolioCoinOf({ ...COIN, value_usd: COIN.basis_usd, pnl_usd: usd, pnl_multiple: multiple }, false).gain;
  assert.deepEqual(gain("-0.00", "0.5350"), { amount: "<$0.01", dir: "down", pct: "−46.5%" });
  assert.deepEqual(gain("0.00", "1.0001"), { amount: "<$0.01", dir: "up", pct: "+<0.1%" });
  assert.deepEqual(gain("-0.01", "1.0000"), { amount: "$0.01", dir: "down", pct: "−<0.1%" });
  assert.deepEqual(gain("0.00", "1.0000"), { amount: "$0.00", dir: "flat", pct: "0.0%" });
});

test("an unpriced asset keeps the priced subtotal and the reported 24-hour move", () => {
  const summary = { total_usd: null, known_value_usd: 226.77, unpriced_assets: true as const, today: { usd: -2.29, pct: -1 } };
  assert.deepEqual(balanceFigures({ status: "ready", summary }, false), {
    total: "$226.77", hasUnpricedAssets: true, today: { amount: "1%", dir: "down" }, todayUsd: "$2.29", empty: false,
  });
  assert.deepEqual(balanceFigures({ status: "ready", summary }, true), {
    total: "••••", hasUnpricedAssets: true, today: { amount: "••••", dir: "flat" }, todayUsd: null, empty: false,
  });
  const zero = { ...summary, known_value_usd: 0, today: null };
  assert.deepEqual(balanceFigures({ status: "ready", summary: zero }, false), {
    total: null, hasUnpricedAssets: true, today: null, todayUsd: null, empty: false,
  }, "nothing priced yet is unknown, not zero");
  const older = { total_usd: 303.26, outdated: true as const, today: { usd: 3, pct: 1 } };
  assert.deepEqual(balanceFigures({ status: "ready", summary: older }, false), {
    total: "$303.26", outdated: true, today: null, todayUsd: null, empty: false,
  });
  const unknown = { total_usd: null, unpriced_assets: true as const, today: null };
  assert.deepEqual(balanceFigures({ status: "ready", summary: unknown }, false), {
    total: null, hasUnpricedAssets: true, today: null, todayUsd: null, empty: false,
  });
});

test("a row with no gain draws no dash and says why", () => {
  const noBasis = portfolioCoinOf({ ...COIN, basis_usd: null, pnl_usd: null, pnl_multiple: null }, false);
  assert.equal(noBasis.gain, null);
  assert.deepEqual(noBasis.gainMissing, { note: "What you paid for this isn\u2019t known yet, so there is no gain." });
  const unclassified = portfolioCoinOf({
    ...COIN, basis_usd: null, basis_complete: false, basis_unavailable_reason: "missing_trade_classification", pnl_usd: null, pnl_multiple: null,
  }, false);
  assert.equal(unclassified.cost, null);
  assert.equal(unclassified.gainMissing?.note, "Some past transactions couldn’t be identified as trades, so gain isn’t available.");
  assert.equal(portfolioCoinOf({ ...COIN, basis_complete: false, pnl_usd: null, pnl_multiple: null }, false).gainMissing?.note,
    "Part of what you paid for this isn\u2019t known yet, so there is no gain.");
  const noPrice = portfolioCoinOf({ ...COIN, value_usd: null }, false);
  assert.equal(noPrice.gain, null);
  assert.equal(noPrice.cost, "$800.00");
  assert.equal(noPrice.gainMissing, undefined);
  assert.equal(portfolioCoinOf({ ...COIN, basis_usd: "0.00", pnl_usd: null, pnl_multiple: null }, false).gainMissing?.note,
    "You paid nothing for this, so there is no gain to measure.");
  // Hidden amounts hide the figure and explain nothing.
  assert.deepEqual(portfolioCoinOf(COIN, true).gainMissing, { text: "\u2022\u2022\u2022\u2022" });
  // A gain it can show needs no stand-in.
  assert.equal(portfolioCoinOf(COIN, false).gainMissing, undefined);
});

test("a holding shows how much of it you hold, and a sub-cent value is never $0.00", () => {
  assert.equal(portfolioCoinOf({ ...COIN, decimals: 6, balance: "1500000" }, false).amount, "1.5 STONE");
  // Without its decimals the amount cannot be read, so the row shows none.
  assert.equal(portfolioCoinOf(COIN, false).amount, null);
  assert.equal(portfolioCoinOf({ ...COIN, value_usd: "0.00", value_usd_exact: "0.004" }, false).value, "<$0.01");
});

test("cash opens its coin page and keeps Swap instead of a quick buy or gain", () => {
  const sui = cashCoinOf("sui", { units: 140.1, usd: 507.16 }, false);
  assert.equal(sui.key, SUI_COIN_TYPE);
  assert.equal(sui.name, "Sui");
  assert.equal(sui.value, "$507.16");
  assert.equal(sui.amount, "140.1 SUI");
  assert.equal(sui.href, `/coin/${encodeURIComponent(SUI_COIN_TYPE)}`);
  assert.equal(sui.buy, undefined);
  assert.equal(sui.gain, null);
  assert.equal(sui.gainMissing?.note, "Cash in your wallet, so there is no gain to measure.");
  // Dust reads as the amount it is, as it does in Withdraw; a sub-cent value is never $0.00.
  const usdc = cashCoinOf("usdc", { units: 0.0004, usd: 0.0004 }, false);
  assert.equal(usdc.href, `/coin/${encodeURIComponent(USDC_COIN_TYPE)}`);
  assert.equal(usdc.buy, undefined);
  assert.equal(usdc.amount, "0.0004 USDC");
  assert.equal(usdc.value, "<$0.01");
  assert.equal(cashCoinOf("usdc", { units: 1, usd: null }, false).value, "", "no dollar rate: nothing, never a dash");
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

test("a list grows by the board's step from each tab's first rows", () => {
  assert.equal(shownRows("launches", 0), 9);
  assert.equal(shownRows("launches", 2), 17);
  assert.equal(shownRows("trending", 1), 22);
  assert.ok(shownRows("trending", 4) >= 50, "four reads can reach the last rows");
});

test("a Trending header and its sort chip are one control", () => {
  // Every header sort opens a list or a Sort the bar offers, or ranks Trending's read in the browser; the server reads an order for each.
  for (const sort of Object.values(HEADER_SORTS)) {
    assert.ok([...TRENDING_LISTS, ...TRENDING_SORTS].some((option) => option.value === sort) || TRENDING_ORDER[sort] === "trending", sort);
    assert.ok(Object.hasOwn(TRENDING_ORDER, sort), sort);
  }
  assert.equal(headerOfSort("marketCap"), "mc", "the chosen Sort shows on its header");
  assert.equal(headerOfSort("trending"), null, "daily Trending is a mixed order");
  assert.equal(headerOfSort("newest"), null, "Newest has no column");
  // The change and Holders headers open their lists, and a second press goes back.
  assert.deepEqual(headerPress("trending", null, "c1"), { sort: "gainers", headerSort: null });
  assert.deepEqual(headerPress("gainers", null, "c1"), { sort: "trending", headerSort: null });
  assert.deepEqual(headerPress("trending", null, "hold"), { sort: "mostHeld", headerSort: null });
  assert.deepEqual(headerPress("mostHeld", null, "hold"), { sort: "trending", headerSort: null });
  assert.deepEqual(headerPress("gainers", "net", "c1"), { sort: "gainers", headerSort: null }, "Movers under Net comes back as Movers");
  // Every other header sorts the list that is open and leaves the choice under it.
  assert.deepEqual(headerPress("trending", null, "vol"), { headerSort: "volume" });
  assert.deepEqual(headerPress("trending", "volume", "vol"), { headerSort: null });
  assert.deepEqual(headerPress("gainers", null, "net"), { headerSort: "net" });
  assert.deepEqual(headerPress("gainers", "net", "net"), { headerSort: null });
  // Market cap is Trending's own Sort, and a header's sort inside Movers or Most holders.
  assert.deepEqual(headerPress("trending", "net", "mc"), { sort: "marketCap", headerSort: null });
  assert.deepEqual(headerPress("marketCap", null, "mc"), { sort: "trending", headerSort: null });
  assert.deepEqual(headerPress("gainers", null, "mc"), { headerSort: "marketCap" });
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
    // The window's trade count, which decides whether a percentage means anything (`tradedIn`).
    activity: {
      scope: "pool", window: "24h", from_ms: now - 86_400_000, to_ms: now,
      events: 7, buyers: 2, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [], committed: [],
    },
  }) as unknown as AppHomeCoin;
  const curve = row("a", { launch_id: "0xlaunch" });
  const done = row("b", { lifecycle: "migrated", curve: null });
  const unsupported = row("c", { launch_id: "0xother", quote: { symbol: "OTHER", type: "0x3::other::OTHER" } });
  const unlisted = row("d", { lifecycle: "migrated", tradable: false, curve: null });
  const { views, markets } = boardCoins({ new: [curve, unsupported], graduating: [], graduated: [done, unlisted] }, liveFigures, now);
  assert.deepEqual(views.map((view) => [view.symbol, view.kind]), [["A", "bonding"], ["C", "bonding"], ["B", "graduated"], ["D", "graduated"]]);
  assert.deepEqual(markets.map((market) => [market.coin.symbol, market.column]), [["A", "new"], ["B", "graduated"]]);
  const ranked = [done, unlisted, curve, unsupported, done] as unknown as readonly HomeCoin[];
  assert.deepEqual(trendingSwapMarkets(ranked, now).map(({ coin }) => coin.symbol), ["B", "A"], "keeps Home's ranking after removing ineligible markets");
  assert.equal(markets[0]?.coin.launch_id, "0xlaunch", "the dialog routes a curve coin to its curve");
  assert.equal(markets[1]?.coin.launch_id, undefined);
  assert.deepEqual(markets[0]?.change, { text: "+1.8%", dir: "up", bps: 180 });
  assert.equal(markets[0]?.marketCap, views[0]?.marketCap);
  assert.equal(markets[0]?.verified, true);
  assert.deepEqual(boardCoins(null, liveFigures, now), { views: [], markets: [] });
});

test("a table loses its header's sort with the column, and only then", () => {
  const all = blastColumns(new Set(TABLE_COLUMNS));
  assert.equal(tableChange(switchColumn(all, "net", false), "net").headerSort, null);
  assert.equal(tableChange(switchColumn(all, "dev", false), "net").headerSort, "net");
  assert.deepEqual(tableChange(null, "net"), { table: null, headerSort: "net" });
});
