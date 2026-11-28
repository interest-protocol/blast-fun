import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { rememberHomeFilters, restoreHomeFilters } from "./home-filter-preferences.ts";
import { HOME_DEFAULT_FEED, viewStateOf, withTab } from "./home-state.ts";

const { window } = installTestDom();
const STORAGE_KEY = "blast.homeFilters.v1";
const home = "https://blast.test/";

test("Home restores saved filters, skips explicit views, and retains unrelated URL parameters", () => {
  window.localStorage.clear();
  const selected = viewStateOf(new URLSearchParams("src=following&w=24h&min=5&sort=newest&age=7d&tradable=1&page=4"));
  rememberHomeFilters(HOME_DEFAULT_FEED, selected);

  // Filters and window are saved; the tab is not, so a bare Home opens on Trending (Jose, 2026-11-28).
  assert.equal(window.localStorage.getItem(STORAGE_KEY), "?sort=relevant&w=24h&min=5&age=7d&tradable=1");
  assert.equal(restoreHomeFilters(new URL(`${home}?ref=jose#coins`))?.href,
    `${home}?ref=jose&sort=relevant&w=24h&min=5&age=7d&tradable=1#coins`);
  // A tab alone saves nothing.
  window.localStorage.clear();
  rememberHomeFilters(HOME_DEFAULT_FEED, { ...HOME_DEFAULT_FEED, stage: "graduated", sort: "market_cap" });
  assert.equal(window.localStorage.getItem(STORAGE_KEY), null);
  rememberHomeFilters(HOME_DEFAULT_FEED, selected);
  assert.equal(restoreHomeFilters(new URL(`${home}?w=1h`)), null);
  assert.equal(restoreHomeFilters(new URL(`${home}?page=2`)), null);

  const linked = viewStateOf(new URLSearchParams("w=1h&page=2"));
  rememberHomeFilters(linked, { ...linked, source: "watchlist", page: 1 });
  assert.equal(restoreHomeFilters(new URL(home))?.searchParams.get("w"), "24h");

  rememberHomeFilters(selected, HOME_DEFAULT_FEED);
  assert.equal(restoreHomeFilters(new URL(home)), null);
});

test("Home validates stored filters and tolerates denied storage", (t) => {
  window.localStorage.setItem(STORAGE_KEY, "sort=unknown&w=24h&min=999&src=following&page=4");
  // An unknown sort is dropped with the tab: the window alone comes back, on Trending.
  assert.equal(restoreHomeFilters(new URL(home))?.href, `${home}?sort=relevant&w=24h`);

  // A value saved while Home opened on Closest to graduating keeps its filters, not that tab.
  window.localStorage.setItem(STORAGE_KEY, "?stage=almost&w=24h&min=5");
  assert.equal(restoreHomeFilters(new URL(home))?.href, `${home}?sort=relevant&w=24h&min=5`);

  window.localStorage.setItem(STORAGE_KEY, "w=unknown&min=999&page=4");
  assert.equal(restoreHomeFilters(new URL(home)), null);

  t.mock.getter(window, "localStorage", () => { throw new window.DOMException("Storage is disabled", "SecurityError"); });
  assert.equal(restoreHomeFilters(new URL(home)), null);
  assert.doesNotThrow(() => rememberHomeFilters(HOME_DEFAULT_FEED, { ...HOME_DEFAULT_FEED, sort: "trending", window: "24h" }));
});

test("New's own age is part of its tab, so it is never saved as the Launched filter", () => {
  window.localStorage.clear();
  const fresh = withTab(HOME_DEFAULT_FEED, "new");
  rememberHomeFilters(HOME_DEFAULT_FEED, fresh);
  rememberHomeFilters(fresh, { ...fresh, age: "7d" });
  assert.equal(window.localStorage.getItem(STORAGE_KEY), null);
  // A window picked on New is saved without New's age.
  rememberHomeFilters(fresh, { ...fresh, window: "24h" });
  assert.equal(restoreHomeFilters(new URL(home))?.href, `${home}?sort=relevant&w=24h`);
});
