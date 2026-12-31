import assert from "node:assert/strict";
import test from "node:test";
import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import { takeCrossings } from "./told-crossings.ts";

test("a crossing is taken once in this browser, and one set again since is another", async (t) => {
  const dom = installTestDom();
  t.after(() => dom.window.close());
  const of = (alert_id: string, set_no = "1") => ({ alert_id, set_no }) as PriceAlert;
  const ids = (taken: readonly PriceAlert[]) => taken.map(({ alert_id, set_no }) => `${alert_id}${set_no}`);
  const here = () => true;
  const [first, second] = await Promise.all([takeCrossings([of("a"), of("b")], here), takeCrossings([of("b"), of("c")], here)]);
  assert.deepEqual([ids(first!), ids(second!)], [["a1", "b1"], ["c1"]]);
  assert.deepEqual(ids((await takeCrossings([of("a"), of("a", "2")], here))!), ["a2"]);
  assert.equal(await takeCrossings([of("d")], () => false), null, "an account that left before its turn");
  assert.deepEqual(ids((await takeCrossings([of("d")], here))!), ["d1"], "is said once it is back");
});
