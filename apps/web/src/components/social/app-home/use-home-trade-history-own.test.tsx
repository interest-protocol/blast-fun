import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { latestHomeTickerTrade, useHomeTradeHistory } = await import("./use-home-board.ts");

type History = ReturnType<typeof useHomeTradeHistory>;
type Trade = NonNullable<History["latestTrade"]>;

const coin = { presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat" } as unknown as AppHomeCoin;
/** Every trade here outlives the test, so the ticker's own 8 s timer never decides an assertion. */
const trade = (over: Partial<Trade>): Trade => ({ id: "43:1:0:0", coin, side: "buy", atMs: 0, actor: null, amount: 12, pay: "SUI", big: false, expiresAt: Date.now() + 60_000, ...over });

/** The viewer's own wallet, as the account reports it: the tape compares without case. */
const MINE = new Set(["0xmine"]);

async function mount(own: ReadonlySet<string>) {
  let history!: History;
  function Home() {
    history = useHomeTradeHistory(own);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Home />));
  return {
    get latest() { return history.latestTrade; },
    report: (next: Trade) => act(async () => history.setTrade((current) => latestHomeTickerTrade(current, next))),
    async close() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("the tape shows another trader's buy", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: "0xother" }));
    assert.equal(home.latest?.actor, "0xother");
  } finally {
    await home.close();
  }
});

test("the tape never takes the viewer's own buy", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: "0xMINE" }));
    assert.equal(home.latest, null, "the viewer's own buy is confirmed by its receipt, not the tape");
  } finally {
    await home.close();
  }
});

test("the viewer's own buy leaves the tape when its trader is reported late", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: null }));
    assert.equal(home.latest?.amount, 12, "nobody knows whose fill it is yet");
    await home.report(trade({ actor: "0xmine", amount: 10, position: "43:1:3:0" }));
    assert.equal(home.latest, null, "the correction names the viewer, so it goes");
  } finally {
    await home.close();
  }
});

test("the viewer's own buy does not displace the trade already on the tape", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: "0xother" }));
    await home.report(trade({ id: "44:1:0:0", actor: "0xmine", atMs: 1_000 }));
    assert.equal(home.latest?.actor, "0xother", "the other trader's buy keeps the tape");
  } finally {
    await home.close();
  }
});

test("with no account the tape shows every trade", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: "0xmine" }));
    assert.equal(home.latest?.actor, "0xmine");
  } finally {
    await home.close();
  }
});
