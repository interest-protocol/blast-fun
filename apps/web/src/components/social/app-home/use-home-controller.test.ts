import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { APP_HOME_DEFAULT_PREFS, NO_TAB_FILTER, type AppHomePrefs } from "./app-home-model.ts";
import { NO_QUICK_BUYS, quickBuyReducer, quickBuyStep, useHomeController } from "./use-home-controller.ts";

test("quick buy: signed out signs in; one buy per coin in flight; success counts once, failure frees it", () => {
  assert.equal(quickBuyStep({ signedIn: false, busy: false }), "signIn");
  assert.equal(quickBuyStep({ signedIn: true, busy: true }), "wait");
  assert.equal(quickBuyStep({ signedIn: true, busy: false }), "buy");

  const busy = quickBuyReducer(NO_QUICK_BUYS, { type: "start", key: "a" });
  assert.equal(quickBuyReducer(busy, { type: "start", key: "a" }), busy, "a second tap while busy changes nothing");
  const both = quickBuyReducer(busy, { type: "start", key: "b" });
  const landed = quickBuyReducer(both, { type: "success", key: "a" });
  assert.deepEqual([...landed.busy], ["b"]);
  assert.equal(landed.bought.get("a"), 1);
  assert.equal(quickBuyReducer(landed, { type: "success", key: "a" }), landed, "an answer for a coin not in flight is ignored");
  const failed = quickBuyReducer(landed, { type: "failure", key: "b" });
  assert.deepEqual([...failed.busy], []);
  assert.equal(failed.bought.has("b"), false);
});

test("choices: each applies to the latest prefs, so two in one press both hold", () => {
  let saved: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, sort: "gainers", tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: "5K" } }, verified: false } } };
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => { saved = change(saved); };
  function Probe() {
    const home = useHomeController(saved, update);
    // Trending's Reset clears its Filters and its sort in one press.
    home.setTabFilter("trending", NO_TAB_FILTER);
    home.setSort("trending");
    home.pickLane("graduated");
    home.openTab("posts");
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  assert.equal(saved.tabFilters.trending, NO_TAB_FILTER);
  assert.equal(saved.sort, "trending");
  assert.equal(saved.lane, "graduated");
  assert.equal(saved.tab, "posts");
});
