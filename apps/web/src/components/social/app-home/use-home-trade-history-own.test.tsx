import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { latestHomeTickerTrade, useHomeTradeHistory } = await import("./use-home-board.ts");
const { useKeptTrade } = await import("./use-kept-trade.ts");

type History = ReturnType<typeof useHomeTradeHistory>;
type Trade = NonNullable<History["latestTrade"]>;

const coin = { presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat" } as unknown as AppHomeCoin;
/** Every trade here outlives the test, so the ticker's own 8 s timer never decides an assertion. */
const trade = (over: Partial<Trade>): Trade => ({ id: "43:1:0:0", coin, side: "buy", atMs: 0, actor: null, amount: 12, pay: "SUI", big: false, expiresAt: Date.now() + 60_000, ...over });

/** The viewer's own wallet, as the account reports it: the tape compares without case. */
const MINE = new Set(["0xmine"]);

/** Home as the phone builds it: the tape, plus the copy kept across tab switches. Both are judged the same way. */
async function mount(own: ReadonlySet<string>) {
  let home!: ReturnType<typeof useKeptTrade>;
  function Home({ wallets }: Readonly<{ wallets: ReadonlySet<string> }>) {
    home = useKeptTrade(useHomeTradeHistory(wallets));
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Home wallets={own} />));
  return {
    get latest() { return home.history.latestTrade; },
    get kept() { return home.kept; },
    report: (next: Trade) => act(async () => home.history.setTrade((current) => latestHomeTickerTrade(current, next))),
    /** The account loads: the viewer's wallets reach a Home that has been running without them. */
    signIn: (wallets: ReadonlySet<string>) => act(async () => root.render(<Home wallets={wallets} />)),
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

test("the kept copy never holds the viewer's own buy either", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: "0xother" }));
    await home.report(trade({ id: "44:1:0:0", actor: "0xmine", atMs: 1_000 }));
    assert.deepEqual([home.latest?.actor, home.kept?.actor], ["0xother", "0xother"], "the phone shows the kept copy, so it is judged too");
  } finally {
    await home.close();
  }
});

test("the viewer's own buy leaves both copies when the account loads after it", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: "0xmine" }));
    assert.equal(home.latest?.actor, "0xmine", "no account yet, so the tape has no reason to drop it");
    await home.signIn(MINE);
    assert.deepEqual([home.latest, home.kept], [null, null], "the wallets arrive and the viewer's own buy goes");
  } finally {
    await home.close();
  }
});

test("the account loading leaves another trader's buy alone", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: "0xother" }));
    await home.signIn(MINE);
    assert.deepEqual([home.latest?.actor, home.kept?.actor], ["0xother", "0xother"]);
  } finally {
    await home.close();
  }
});
