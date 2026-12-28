import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import type { LivePrices } from "./portfolio-model";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { fillPrices, giveUp, keep, NOTHING_KEPT, useKeptPrices } = await import("./kept-prices.ts");

test("the last prices stand in for lost ones, and the wallet's own where the stream told none", () => {
  const kept = keep(NOTHING_KEPT, new Map([["sui", 3], ["moon", 2]]));
  assert.deepEqual(fillPrices(kept, new Map([["sui", null], ["moon", null]])), { prices: new Map([["sui", 3], ["moon", 2]]), lost: "all" });
  assert.deepEqual(fillPrices(kept, new Map([["sui", 4], ["moon", null]])), { prices: new Map([["sui", 4], ["moon", 2]]), lost: "some" });
  assert.deepEqual(fillPrices(kept, new Map([["sui", 4], ["sun", null]])), { prices: new Map([["sui", 4]]), lost: "some" });
  assert.deepEqual([...keep(kept, new Map([["sui", 4]])).last], [["sui", 4]]);
});

test("a coin that was given up has no price until it gets one", () => {
  const live = new Map([["sui", 4], ["moon", null]]);
  const kept = giveUp(keep(NOTHING_KEPT, new Map([["sui", 3], ["moon", 2]])), live);
  assert.deepEqual(fillPrices(kept, live), { prices: live, lost: "none" });
  assert.equal(fillPrices(keep(kept, new Map([["sui", null], ["moon", null]])), new Map([["sui", null], ["moon", null]])).prices.get("moon"), null);
  assert.equal(keep(kept, new Map([["sui", 4], ["moon", 5]])).gone.size, 0);
});

test("a tab that comes back keeps its prices until the new ones are there", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); t.mock.timers.reset(); });
  let now!: ReturnType<typeof useKeptPrices>;
  function Wallet({ live, on = true }: Readonly<{ live: LivePrices; on?: boolean }>) {
    now = useKeptPrices(live, on);
    return null;
  }
  const show = (sui: number | null, moon: number | null, on?: boolean) => {
    const live = new Map([["sui", sui], ["moon", moon]]);
    return act(async () => root.render(<Wallet live={live} on={on} />));
  };
  const said = () => [now.prices.get("sui"), now.prices.get("moon"), now.old];
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));

  await show(3, 2);
  await show(null, null);
  assert.deepEqual(said(), [3, 2, false], "lost while away");
  await pass(300_000);
  assert.deepEqual(said(), [3, 2, true], "with the whole stream gone they are called old");
  await act(async () => document.dispatchEvent(testEvent("visibilitychange")));
  assert.deepEqual(said(), [3, 2, false], "back: a moment to get the new ones");
  await show(4, null);
  assert.deepEqual(said(), [4, 2, false], "they come in parts");
  await show(4, 5);
  await pass(20_000);
  assert.deepEqual(said(), [4, 5, false]);

  await show(4, null);
  await pass(9_000);
  assert.deepEqual(said(), [4, 5, false]);
  await pass(2_000);
  assert.deepEqual(said(), [4, null, false], "a coin the others are live without has no price");
  await show(null, null);
  assert.deepEqual(said(), [4, null, false]);
  await show(null, null, false);
  assert.deepEqual(said(), [null, null, false], "off, nothing is kept");
});
