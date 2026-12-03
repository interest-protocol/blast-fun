import assert from "node:assert/strict";
import test from "node:test";

import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { DEFAULT_HOTKEYS } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { DESKTOP_TAB_ORDER } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";

import { keysFrom, tabsFrom } from "./desktop-prefs.ts";
import {
  capNumber,
  capText,
  desktopBuyOf,
  dockFigures,
  hotkeyTarget,
  laneChoiceOf,
  laneFilterOf,
  moveTab,
  portfolioCoinOf,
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

test("market cap boxes read K, M and B", () => {
  assert.equal(capNumber("5K"), 5000);
  assert.equal(capNumber(" 1.2m "), 1_200_000);
  assert.equal(capNumber("950"), 950);
  assert.equal(capNumber("5Q"), null);
  assert.equal(capNumber(""), null);
  assert.equal(capText(5000), "5K");
  assert.equal(capText(1_200_000), "1.2M");
  assert.equal(capText(950), "950");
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
