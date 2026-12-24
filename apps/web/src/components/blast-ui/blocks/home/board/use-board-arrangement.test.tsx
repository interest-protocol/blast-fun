import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { BoardArrangement, BoardStep } from "./board-arrange.ts";
import type { BoardRankCoin } from "./board-seats.ts";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useBoardArrangement } = await import("./use-board-arrangement.ts");

const NOW = Date.UTC(2099, 0, 1);
const flow = { usd: 100, buyers: 4 };
const coin = (key: string, mine: number | null): BoardRankCoin => ({ key, stage: "graduated", cap: 50_000, full: 1, launchedMs: NOW - 86_400_000, mine, hour: flow, minutes: flow });
const step = (filter: BoardStep["filter"]): BoardStep => ({ coins: [coin("0x1", null), coin("0x2", 12)], filter, nowMs: NOW, room: { w: 390, h: 520, phone: true } });

test("no square of the last filter waits where the coins of another one are still being read", async (t) => {
  const busyUntil = { current: 0 };
  let seated: readonly string[] | null = null;
  const keep = (arranged: BoardArrangement | null) => { seated = arranged && [...arranged.seated].sort(); };
  function Squares({ now }: Readonly<{ now: BoardStep | null }>) {
    const arranged = useBoardArrangement(now, busyUntil);
    useLayoutEffect(() => keep(arranged));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const shown = async (now: BoardStep | null) => {
    await act(async () => root.render(<Squares now={now} />));
    return seated;
  };
  assert.deepEqual(await shown(step("all")), ["0x1", "0x2"]);
  assert.equal(await shown(null), null, "your positions are being read");
  assert.deepEqual(await shown(step("mine")), ["0x2"]);
});
