import assert from "node:assert/strict";
import test from "node:test";

import { HOME_DEFAULT_VIEW, viewSearchOf, viewStateOf } from "./home-state.ts";

test("the old Home reads only its own windows: a 5m or 6h link opens the default window", () => {
  for (const window of ["5m", "6h", "7d"]) {
    const state = viewStateOf(new URLSearchParams({ w: window }));
    assert.equal(state.window, HOME_DEFAULT_VIEW.window, window);
    assert.equal(viewSearchOf(state).includes("w="), false, window);
  }
  assert.equal(viewStateOf(new URLSearchParams({ w: "24h" })).window, "24h");
});
