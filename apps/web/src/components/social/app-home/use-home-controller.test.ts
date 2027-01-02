import assert from "node:assert/strict";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { APP_HOME_DEFAULT_PREFS, NO_TAB_FILTER, type AppHomePrefs } from "./app-home-model.ts";
import { createQuickBuys, NO_QUICK_BUYS, quickBuyPress, quickBuyReducer, useHomeController } from "./use-home-controller.ts";

test("quick buy: signed out signs in; one buy per coin in flight; success counts once, failure frees it", () => {
  const press = (over: Partial<Parameters<typeof quickBuyPress>[0]> = {}) =>
    quickBuyPress({ signedIn: true, busy: false, enough: true, join: false, walletPending: false, wallet: true, reconnected: false, ...over });
  assert.equal(press({ signedIn: false, wallet: false }), "signIn");
  assert.equal(press({ busy: true }), "wait");
  assert.equal(press(), "buy");
  assert.equal(press({ enough: false }), "short");

  // A restoring session may be a guest: a join opens its sheet, never a wallet wait or sign-in.
  assert.equal(press({ signedIn: false, wallet: false, walletPending: true, join: true }), "join");
  assert.equal(press({ signedIn: false, wallet: false, walletPending: true }), "walletPending", "a buy that signs waits for the session");
  assert.equal(press({ wallet: false, walletPending: true, join: true }), "join", "a join never waits for the signing wallet");
  assert.equal(press({ wallet: false, walletPending: true }), "walletPending");
  // A signer the account does not list: reconnect first, then sign in again once that did not help.
  assert.equal(press({ wallet: false }), "reconnect");
  assert.equal(press({ wallet: false, reconnected: true }), "signInAgain");

  const busy = quickBuyReducer(NO_QUICK_BUYS, { type: "start", key: "a" });
  const twice = quickBuyReducer(busy, { type: "start", key: "a" });
  assert.deepEqual([...quickBuyReducer(twice, { type: "success", key: "a" }).busy], [["a", 1]], "two clicks are two buys: the coin is busy until both are answered");
  const submitted = quickBuyReducer(busy, { type: "submitted", key: "a" });
  assert.equal(submitted.bought.has("a"), false, "submission is not a confirmed buy");
  const both = quickBuyReducer(busy, { type: "start", key: "b" });
  const landed = quickBuyReducer(both, { type: "success", key: "a" });
  assert.deepEqual([...landed.busy.keys()], ["b"]);
  assert.equal(landed.bought.get("a"), 1);
  assert.equal(quickBuyReducer(landed, { type: "success", key: "a" }), landed, "an answer for a coin not in flight is ignored");
  const failed = quickBuyReducer(landed, { type: "failure", key: "b" });
  assert.deepEqual([...failed.busy], []);
  assert.equal(failed.bought.has("b"), false);
});

test("quick buys publish every tap at once and stay local to the mounted board", () => {
  const board = createQuickBuys();
  const other = createQuickBuys();
  const changes: string[][] = [];
  const stop = board.subscribe(() => changes.push([...board.read().busy].map(([key, count]) => `${key}${count}`)));
  board.buy({ type: "start", key: "a" });
  assert.equal(board.read().busy.has("a"), true);
  board.buy({ type: "start", key: "a" });
  board.buy({ type: "start", key: "b" });
  board.buy({ type: "success", key: "a" });
  board.buy({ type: "failure", key: "a" });
  stop();
  board.buy({ type: "failure", key: "b" });
  assert.deepEqual(changes, [["a1"], ["a2"], ["a2", "b1"], ["a1", "b1"], ["b1"]]);
  assert.equal(board.read().bought.get("a"), 1);
  assert.equal(board.read().busy.size, 0);
  assert.equal(other.read(), NO_QUICK_BUYS);
});

test("choices: each applies to the latest prefs, so two in one press both hold", () => {
  const scrolled: unknown[] = [];
  let saved: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, sort: "gainers", tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: "5K" } } } } };
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => { saved = change(saved); };
  function Probe() {
    const home = useHomeController(saved, update);
    // Trending's Reset clears its Filters and its sort in one press.
    home.setTabFilter("trending", NO_TAB_FILTER);
    home.setSort("trending");
    home.pickLane("graduated");
    Object.assign(globalThis, { window: { scrollTo: (to: unknown) => { scrolled.push(to); } } });
    home.openTab("posts");
    Reflect.deleteProperty(globalThis, "window");
    return null;
  }
  renderToStaticMarkup(createElement(PresetPrefsProvider, { initial: PRESET_DEFAULT_PREFS }, createElement(Probe)));
  assert.equal(saved.tabFilters.trending, NO_TAB_FILTER);
  assert.equal(saved.sort, "trending");
  assert.equal(saved.lane, "graduated");
  assert.equal(saved.tab, "posts");
  assert.deepEqual(scrolled, [{ top: 0, behavior: "instant" }], "a tab opens at its top");
});

test("the Top 10 opens in its own order and with every coin, whatever Trending was set to", () => {
  let saved: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, trendingWindow: "1h", sort: "gainers", headerSort: "net", positions: true, tabFilters: { trending: { ranges: { mc: { min: "5K" } } } } };
  function Probe() {
    const home = useHomeController(saved, (change) => { saved = change(saved); });
    Object.assign(globalThis, { window: { scrollTo: () => undefined } });
    home.openTopTen();
    Reflect.deleteProperty(globalThis, "window");
    return null;
  }
  renderToStaticMarkup(createElement(PresetPrefsProvider, { initial: PRESET_DEFAULT_PREFS }, createElement(Probe)));
  assert.deepEqual({ ...saved, positions: undefined }, { ...APP_HOME_DEFAULT_PREFS, tab: "trending", trendingWindow: "24h", positions: undefined });
  assert.equal(saved.positions, false);
});

test("what a list shows is remembered for Focus and for Standard, and for a computer and a phone, each on its own", () => {
  const press = (saved: AppHomePrefs, act: (home: ReturnType<typeof useHomeController>) => void) => {
    let next = saved;
    function Probe() {
      act(useHomeController(saved, (change) => { next = change(next); }));
      return null;
    }
    renderToStaticMarkup(createElement(PresetPrefsProvider, { initial: PRESET_DEFAULT_PREFS }, createElement(Probe)));
    return next;
  };
  const leftOut = (saved: AppHomePrefs, list: "new" | "trending", phone = false) => {
    let left: readonly string[] = [];
    press(saved, (home) => { left = home.leftOut(list, phone); });
    return left;
  };
  const standard = press(APP_HOME_DEFAULT_PREFS, (home) => home.hideParts(["new"], ["buy"], false));
  assert.deepEqual([leftOut(standard, "new", true), leftOut({ ...standard, focus: true }, "new", true)], [[], ["graph", "links"]], "a phone still shows everything its density starts with");
  const both = press(standard, (home) => home.hideParts(["new"], ["graph"], true));
  assert.deepEqual([leftOut(both, "new"), leftOut(both, "new", true)], [["buy"], ["graph"]]);
  const focus = { ...standard, focus: true };
  assert.deepEqual([leftOut(standard, "new"), leftOut(focus, "new"), leftOut(standard, "trending")], [["buy"], ["graph", "links"], []]);
  const own = press(focus, (home) => home.hideParts(["new"], [], false));
  assert.deepEqual([leftOut(own, "new"), leftOut(own, "trending"), leftOut({ ...own, focus: undefined }, "new")], [[], ["graph", "links"], ["buy"]]);
  assert.equal(press(own, (home) => home.hideParts(["new"], ["links", "graph"], false)).focusHidden, undefined, "as it starts, nothing is kept");
});
