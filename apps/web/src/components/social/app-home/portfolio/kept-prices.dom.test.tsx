import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import type { LivePrices } from "./portfolio-model";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { fillPrices, giveUp, judge, keep, NOTHING_KEPT, useKeptPrices } = await import("./kept-prices.ts");

const prices = (all: Readonly<Record<string, number | null>>): LivePrices => new Map(Object.entries(all));

test("the last prices stand in for lost ones, and the wallet's own where the stream told none", () => {
  const kept = keep(NOTHING_KEPT, prices({ sui: 3, moon: 2 }));
  assert.deepEqual(fillPrices(kept, prices({ sui: null, moon: null })), { prices: prices({ sui: 3, moon: 2 }), lost: ["sui", "moon"], live: false });
  assert.deepEqual(fillPrices(kept, prices({ sui: 4, moon: null })), { prices: prices({ sui: 4, moon: 2 }), lost: ["moon"], live: true });
  assert.deepEqual(fillPrices(kept, prices({ sui: 4, sun: null })), { prices: prices({ sui: 4 }), lost: ["sun"], live: true });
  assert.deepEqual([...keep(kept, prices({ sui: 4 })).last], [["sui", 4]]);
});

test("a coin that was given up has no price until it gets one", () => {
  const live = prices({ sui: 4, moon: null }), none = prices({ sui: null, moon: null });
  const kept = giveUp(keep(NOTHING_KEPT, prices({ sui: 3, moon: 2 })), ["moon"]);
  assert.deepEqual(fillPrices(kept, live), { prices: live, lost: [], live: true });
  assert.equal(fillPrices(keep(kept, none), none).prices.get("moon"), null);
  assert.equal(keep(kept, prices({ sui: 4, moon: 5 })).gone.size, 0);
});

test("each price is old by its own time, and goes only when the others have been back as long", () => {
  const lost = new Map([["sui", 0], ["moon", 9_000]]);
  assert.deepEqual(judge({ lost, live: null }, 10_000), { old: ["sui"], gone: [] });
  assert.deepEqual(judge({ lost, live: 15_000 }, 20_000), { old: ["sui", "moon"], gone: [] });
  assert.deepEqual(judge({ lost, live: 0 }, 10_000), { old: ["sui"], gone: ["sui"] });
});

async function wallet(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_800_000_000_000 });
  let away = false;
  Object.defineProperty(document, "visibilityState", { get: () => away ? "hidden" : "visible", configurable: true });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); t.mock.timers.reset(); Reflect.deleteProperty(document, "visibilityState"); });
  let now!: ReturnType<typeof useKeptPrices>;
  function Wallet({ live, on = true }: Readonly<{ live: LivePrices; on?: boolean }>) {
    now = useKeptPrices(live, on);
    return null;
  }
  return {
    show: (sui: number | null, moon: number | null, on?: boolean) => act(async () => root.render(<Wallet live={prices({ sui, moon })} on={on} />)),
    said: () => [now.prices.get("sui"), now.prices.get("moon"), [...now.old].join()],
    async pass(ms: number) { for (let at = 0; at < ms; at += 1_000) await act(async () => t.mock.timers.tick(1_000)); },
    go: (hidden: boolean) => act(async () => { away = hidden; document.dispatchEvent(testEvent("visibilitychange")); }),
  };
}

test("a tab that comes back keeps its prices until the new ones are there", async (t) => {
  const { show, said, pass, go } = await wallet(t);
  await show(3, 2);
  await go(true);
  await show(null, null);
  await pass(300_000);
  await go(false);
  assert.deepEqual(said(), [3, 2, ""], "back: a moment to get the new ones");
  await pass(5_000);
  await show(4, null);
  assert.deepEqual(said(), [4, 2, ""], "they come in parts");
  await show(4, 5);
  await pass(20_000);
  assert.deepEqual(said(), [4, 5, ""]);
  await show(null, null, false);
  assert.deepEqual(said(), [null, null, ""], "off, nothing is kept");
});

test("a price that was called old stays old until it is back, whatever else comes back or goes", async (t) => {
  const { show, said, pass, go } = await wallet(t);
  await show(3, 2);
  await show(null, null);
  await pass(9_000);
  assert.deepEqual(said(), [3, 2, ""]);
  await pass(2_000);
  assert.deepEqual(said(), [3, 2, "sui,moon"], "with the whole stream gone they stay, and are called old");
  await go(true);
  await go(false);
  assert.deepEqual(said(), [3, 2, "sui,moon"], "a look at another tab makes them no newer");
  await show(4, null);
  assert.deepEqual(said(), [4, 2, "moon"], "the other one is still old");
  await pass(5_000);
  await show(null, null);
  assert.deepEqual(said(), [4, 2, "moon"]);
  await show(5, null);
  await pass(9_000);
  assert.deepEqual(said(), [5, 2, "moon"]);
  await pass(2_000);
  assert.deepEqual(said(), [5, null, ""], "the others are back for good: this one has no price");
  await show(5, 6);
  assert.deepEqual(said(), [5, 6, ""]);
});
