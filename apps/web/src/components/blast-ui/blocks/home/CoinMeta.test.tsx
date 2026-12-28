import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMeta } = await import("./CoinMeta.tsx");
const { FeedLive } = await import("./feed-live.tsx");
const { FIGURE_TURN_MS, resetFigureTurn } = await import("./figure-turn.ts");
const { BUSY_ACTIVITY } = await import("./phone/example-phone-coins.ts");

const untraded = { ...BUSY_ACTIVITY, volume: { ...BUSY_ACTIVITY.volume, text: "$0" }, tradeSides: undefined, trades: undefined };

async function lane(t: TestContext, age: string | null) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  resetFigureTurn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<FeedLive live>
    <CoinMeta activity={BUSY_ACTIVITY} age={age} compact holders={12} oneLine />
    <CoinMeta activity={BUSY_ACTIVITY} age={age} compact holders={4_000} oneLine standout={{ holders: true, liquidity: true }} />
    <CoinMeta activity={untraded} age={age} compact holders={31} oneLine />
  </FeedLive>));
  const rows = [...container.children];
  return {
    shown: () => rows.map((row) => row.querySelector("[data-on]")?.textContent?.startsWith("Vol") ? "volume" : row.querySelector("[data-on]") ? "holders" : "empty"),
    tick: () => act(async () => t.mock.timers.tick(FIGURE_TURN_MS)),
    rows,
  };
}

test("every phone row shows volume, then every row shows holders, whatever stands out on a coin", async (t) => {
  const { rows, shown, tick } = await lane(t, "3h");
  assert.deepEqual(shown(), ["volume", "volume", "empty"], "a coin nobody traded leaves its place empty, not another figure");
  assert.ok(rows[2]!.querySelector("[data-empty]"), "and its dot waits with it");
  await tick();
  assert.deepEqual(shown(), ["holders", "holders", "holders"]);
  await tick();
  assert.deepEqual(shown(), ["volume", "volume", "empty"]);
});

test("where the lane shows no age, volume and holders both stay and nothing turns", async (t) => {
  const { rows } = await lane(t, null);
  for (const row of rows.slice(0, 2)) {
    assert.equal(row.querySelector("[data-on]"), null);
    assert.deepEqual([...row.querySelectorAll("[data-part]")].map((part) => part.getAttribute("data-part")), ["volume", "holders"]);
  }
});
