import assert from "node:assert/strict";
import test from "node:test";
import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import { takeCrossings } from "./told-crossings.ts";

test("a crossing is taken once in this browser, and one set again since is another", async (t) => {
  t.after(installTestDom());
  const of = (alert_id: string, set_no = "1") => ({ alert_id, set_no }) as PriceAlert;
  const ids = (taken: readonly PriceAlert[]) => taken.map(({ alert_id, set_no }) => `${alert_id}${set_no}`);
  const [first, second] = await Promise.all([takeCrossings([of("a"), of("b")]), takeCrossings([of("b"), of("c")])]);
  assert.deepEqual([ids(first!), ids(second!)], [["a1", "b1"], ["c1"]]);
  assert.deepEqual(ids(await takeCrossings([of("a"), of("a", "2")])), ["a2"]);
});
