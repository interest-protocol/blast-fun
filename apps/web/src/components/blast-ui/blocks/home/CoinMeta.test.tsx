import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMeta } = await import("./CoinMeta.tsx");
const { FeedLive } = await import("./feed-live.tsx");
const { FIGURE_TURN_MS, resetFigureTurn } = await import("./figure-turn.ts");
const { BUSY_ACTIVITY, QUIET_ACTIVITY } = await import("./phone/example-phone-coins.ts");

const untraded = { ...BUSY_ACTIVITY, volume: { ...BUSY_ACTIVITY.volume, text: "$0" }, tradeSides: undefined, trades: undefined };

async function lane(t: TestContext, age: string | null, tight = false, byHolders = false) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  resetFigureTurn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<FeedLive live>
    <CoinMeta activity={BUSY_ACTIVITY} age={age} byHolders={byHolders} compact tight={tight} holders={12} oneLine />
    <CoinMeta activity={BUSY_ACTIVITY} age={age} byHolders={byHolders} compact tight={tight} holders={4_000} oneLine standout={{ holders: true, liquidity: true }} />
    <CoinMeta activity={untraded} age={age} byHolders={byHolders} compact tight={tight} holders={31} oneLine />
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

test("a list ranked by holders leads with them on every row, beside an age or a Sell too", async (t) => {
  for (const [age, tight, drawn] of [[null, false, ["holders", "volume"]], ["3h", false, ["age", "holders"]], [null, true, ["holders"]]] as const) {
    const { rows, tick } = await lane(t, age, tight, true);
    const parts = () => [...rows[0]!.querySelectorAll("[data-part]")].map((part) => part.getAttribute("data-part"));
    assert.deepEqual(parts(), drawn);
    await tick();
    assert.deepEqual(parts(), drawn, "and never takes turns");
    t.mock.timers.reset();
  }
});

test("a held coin in a lane with no age keeps its volume, as the rows around it lead with", async (t) => {
  const { rows, shown, tick } = await lane(t, null, true);
  const parts = () => rows.map((row) => [...row.querySelectorAll("[data-part]")].map((part) => part.getAttribute("data-part")));
  assert.deepEqual(parts(), [["volume"], ["volume"], ["holders"]], "a coin nobody traded has only its holders to show");
  const heard = (row: Element) => [...row.children].filter((part) => !part.hasAttribute("aria-hidden")).map((part) => part.textContent).join();
  assert.ok(heard(rows[0]!).includes(BUSY_ACTIVITY.volume!.label), "a reader still hears the volume");
  assert.match(heard(rows[0]!), /12 holders/, "and the holders");
  assert.match(heard(rows[2]!), /^31 holders$/);
  await tick();
  assert.deepEqual(parts(), [["volume"], ["volume"], ["holders"]]);
  assert.deepEqual(shown(), ["empty", "empty", "empty"], "and nothing turns");
});

test("a quiet coin takes its turn with the rest: its last trade while they show volume, then its holders", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  resetFigureTurn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<FeedLive live>
    <CoinMeta activity={BUSY_ACTIVITY} age="3h" compact holders={12} oneLine />
    <CoinMeta activity={QUIET_ACTIVITY} age="9d" compact holders={40} oneLine />
  </FeedLive>));
  const shown = () => [...container.querySelectorAll("[data-on] [aria-hidden]")].map((figure) => figure.textContent);
  assert.match(shown()[0]!, /^Vol/);
  assert.equal(shown()[1], "Buy $12.40 3d");
  await act(async () => t.mock.timers.tick(FIGURE_TURN_MS));
  assert.ok(!shown().some((text) => /Vol|Buy/.test(text ?? "")), "both rows show their holders");
});
