import assert from "node:assert/strict";
import test from "node:test";

import { appHomeSchema } from "@blast/core/modules/social/contracts/app-home.ts";

import { Board } from "../../../../e2e/stub/home-read.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
// The page's live feed needs one to exist; the test answers for it, so it is never opened.
Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: class {} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { tabMarketStream } = await import("#web/components/launchpad/market-stream-hub.ts");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { statKey } = await import("./app-home-live.ts");
const { useHomeBoard } = await import("./use-home-board.ts");

const initial = appHomeSchema.parse(new Board().read("24h", true, {}, true));
const ROWS = initial.columns.new.slice(0, 3).map((coin) => statKey(coin.coin_type));

test("without the live lanes, Home is drawn again once a scroll rests, not for each row that passes", async (t) => {
  let cross!: (row: string, isIntersecting: boolean) => void;
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: class {
    constructor(report: (entries: readonly object[]) => void) {
      cross = (row, isIntersecting) => report([{ target: document.querySelector(`[data-stat="${row}"]`), isIntersecting }]);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } });
  const hub = tabMarketStream();
  assert.ok(hub);
  t.mock.method(hub, "subscribe", ({ homeLanes, listener }: Parameters<typeof hub.subscribe>[0]) => {
    if (homeLanes) listener.state("unavailable");
    return { stop() {} };
  });
  t.mock.method(globalThis, "fetch", () => new Promise(() => {}));
  const client = createTestQueryClient();
  let draws = 0;
  function Home() {
    draws++;
    const { observe } = useHomeBoard({ initial, initialAt: Date.now(), nowMs: initial.clock_ms!, followed: ["new"] });
    return ROWS.map((row) => <div data-stat={row} key={row} ref={observe} />);
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: previous });
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => root.render(<QueryProvider client={client}><Home /></QueryProvider>));

  const before = draws;
  for (const row of ROWS) await act(async () => cross(row, true));
  assert.equal(draws, before, "still scrolling");
  await act(async () => t.mock.timers.tick(200));
  assert.ok(draws > before);
});
