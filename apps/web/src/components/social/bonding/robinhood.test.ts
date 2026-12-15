import assert from "node:assert/strict";
import test from "node:test";

import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { canExpand } from "./robinhood.ts";

test("the campaign link requires opt-in and a matching graduated market", () => {
  const market = coinScreenFixture();
  assert.equal(canExpand(market, true), true);
  assert.equal(canExpand(market, false), false);
  assert.equal(canExpand(coinScreenFixture("live"), true), false);
  assert.equal(canExpand(coinScreenFixture("migration_ready"), true), false);
  assert.equal(canExpand({ ...market, confirmed: false }, true), false);
  assert.equal(canExpand({ ...market, conflict: { indexed: "live", fresh: "migrated" } }, true), false);
  assert.equal(canExpand({ ...market, fresh: { status: "unavailable", reason: "offline" } }, true), false);
});
