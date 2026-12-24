import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { latestHomeTickerTrade, useHomeTradeHistory } = await import("./use-home-board.ts");
const { useKeptTrade } = await import("./use-kept-trade.ts");

type Kept = ReturnType<typeof useKeptTrade>;
type Trade = NonNullable<Kept["kept"]>;

const coin = { presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat" } as unknown as AppHomeCoin;

test("the kept trade takes a correction that lands after its 8 s timer, and the next trade replaces it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let home!: Kept;
  function Home() {
    home = useKeptTrade(useHomeTradeHistory());
    return null;
  }
  // A board reports a trade the way `useHomeBoard` does: through the history's `setTrade`.
  const report = (trade: Trade) => act(async () => home.history.setTrade((current) => latestHomeTickerTrade(current, trade)));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Home />));
    const aggregate: Trade = { id: "43:1:4294967295:0", coin, side: "buy", atMs: 0, actor: null, amount: 12, pay: "SUI", big: false, expiresAt: 8_000 };
    await report(aggregate);
    assert.equal(home.history.latestTrade?.amount, 12);

    await act(async () => t.mock.timers.tick(8_000));
    assert.equal(home.history.latestTrade, null, "the timer ran out");
    assert.equal(home.kept?.amount, 12, "the trade stays");

    await act(async () => t.mock.timers.tick(2_000));
    await report({ ...aggregate, actor: "0x1234", amount: 10, position: "43:1:3:0", expiresAt: 18_000 });
    assert.deepEqual([home.kept?.amount, home.kept?.actor], [10, "0x1234"], "a correction after the timer reaches the kept trade");

    const next: Trade = { ...aggregate, id: "44:1:0:0", amount: 3, atMs: 11_000, expiresAt: 19_000 };
    await report(next);
    const fresh = home.history.latestTrade as Trade | null;
    assert.deepEqual([home.kept?.id, home.kept?.amount, fresh?.id], ["44:1:0:0", 3, "44:1:0:0"], "a new trade is the kept one, fresh");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
