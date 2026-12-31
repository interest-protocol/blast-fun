import assert from "node:assert/strict";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { normalizeStructTag } = await import("@mysten/sui/utils");
const { latestHomeTickerTrade, useHomeTradeHistory, useHomeTrades } = await import("./use-home-board.ts");
const { claimOwnTrade, forgetOwnTrades } = await import("./own-trades.ts");
const { forgetTapeNames, learnTapeName, setTapeNamesEnabled, tapeNamesWanted, wantsSellReturn } = await import("../buy-alerts/tape-names.ts");
const { useKeptTrade } = await import("./use-kept-trade.ts");
const { popView } = await import("#web/components/blast-ui/blocks/home/desktop/coin.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("../use-social-account.ts");

type History = ReturnType<typeof useHomeTradeHistory>;
type Trade = NonNullable<History["latestTrade"]>;

const coin = { presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat" } as unknown as AppHomeCoin;
/** Every trade here outlives the test, so the ticker's own 8 s timer never decides an assertion. */
const trade = (over: Partial<Trade>): Trade => ({ id: "43:1:0:0", coin, side: "buy", atMs: 0, actor: null, amount: 12, pay: "SUI", big: false, expiresAt: Date.now() + 60_000, ...over });

/** The viewer's own wallet and another trader's, in the canonical form the account and the hints both carry. */
const MINE_ADDRESS = `0x${"a".repeat(64)}`;
const OTHER_ADDRESS = `0x${"b".repeat(64)}`;
const MINE = new Set([MINE_ADDRESS]);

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


test("the tape never takes the viewer's own buy", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: MINE_ADDRESS }));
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
    await home.report(trade({ actor: MINE_ADDRESS, amount: 10, position: "43:1:3:0" }));
    assert.equal(home.latest, null, "the correction names the viewer, so it goes");
  } finally {
    await home.close();
  }
});


test("with no account the tape shows every trade", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: MINE_ADDRESS }));
    assert.equal(home.latest?.actor, MINE_ADDRESS);
  } finally {
    await home.close();
  }
});

test("the kept copy never holds the viewer's own buy either", async () => {
  const home = await mount(MINE);
  try {
    await home.report(trade({ actor: OTHER_ADDRESS }));
    await home.report(trade({ id: "44:1:0:0", actor: MINE_ADDRESS, atMs: 1_000 }));
    assert.deepEqual([home.latest?.actor, home.kept?.actor], [OTHER_ADDRESS, OTHER_ADDRESS], "the phone shows the kept copy, so it is judged too");
  } finally {
    await home.close();
  }
});

test("the viewer's own buy leaves both copies when the account loads after it", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: MINE_ADDRESS }));
    assert.equal(home.latest?.actor, MINE_ADDRESS, "no account yet, so the tape has no reason to drop it");
    await home.signIn(MINE);
    assert.deepEqual([home.latest, home.kept], [null, null], "the wallets arrive and the viewer's own buy goes");
  } finally {
    await home.close();
  }
});

test("the account loading leaves another trader's buy alone", async () => {
  const home = await mount(new Set());
  try {
    await home.report(trade({ actor: OTHER_ADDRESS }));
    await home.signIn(MINE);
    assert.deepEqual([home.latest?.actor, home.kept?.actor], [OTHER_ADDRESS, OTHER_ADDRESS]);
  } finally {
    await home.close();
  }
});

/** One SUI fill on the listed coin, as the market stream reports it: no trader named. */
const SUI_TYPE = `0x${"0".repeat(63)}2::sui::SUI`;
const cue = (over: Record<string, unknown> = {}) => ({
  source: "coin_swap", coin_type: normalizeStructTag(coin.coin_type), cursor: "50:1:0:0", side: "buy",
  timestamp_ms: Date.now(), quote_atoms: "400000000", quote_type: SUI_TYPE, pool_key: `cetus:0x${"c".repeat(64)}`, usd: "2", ...over,
} as unknown as Parameters<ReturnType<typeof useHomeTrades>["onTrade"]>[0]);

/** Home as a board runs it: the real path from a stream fill to the tape and the row's pop. */
type Viewer = Parameters<typeof SocialAccountContext>[0]["value"];
const viewer = (status: string, own?: ReadonlySet<string>) => ({
  status, account: own ? { callsign: "me", wallets: [...own].map((address) => ({ address })) } : null,
}) as unknown as Viewer;

async function mountLive(own?: ReadonlySet<string>, account: Viewer = own ? viewer("ready", own) : null) {
  let live!: ReturnType<typeof useHomeTrades>;
  let history!: History;
  function Board() {
    history = useHomeTradeHistory();
    live = useHomeTrades([coin], true, history);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const show = (value: Viewer) => act(async () => root.render(<SocialAccountContext value={value}><Board /></SocialAccountContext>));
  await show(account);
  return {
    show,
    get latest() { return live.state.latestTrade; },
    get pops() { return live.state.pops.size; },
    get pop() { return live.state.pops.values().next().value; },
    trade: (fill: ReturnType<typeof cue>) => act(async () => live.onTrade(fill)),
    async close() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("a fill the feed never names is kept off the tape by the viewer's own receipt", async () => {
  forgetOwnTrades();
  const home = await mountLive();
  try {
    claimOwnTrade("quick-buy:cat", coin.coin_type, "buy");
    await home.trade(cue());
    assert.equal(home.latest, null, "the receipt is the proof it was the viewer's, so the tape leaves it to the receipt");
    assert.equal(home.pops, 1, "the trade still happened, so the row still pops");
    await home.trade(cue({ cursor: "50:1:0:0", actor: OTHER_ADDRESS }));
    assert.equal(home.latest, null, "a later report of the same fill does not put it back");
  } finally {
    forgetOwnTrades();
    await home.close();
  }
});

test("while the viewer hides their money, the pop of their own trade tells none of it", async (t) => {
  forgetOwnTrades();
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-blast-ui", "");
  page.setAttribute("data-amounts", "hidden");
  const home = await mountLive(MINE);
  t.after(async () => { await home.close(); page.remove(); forgetOwnTrades(); });
  const said = () => popView(home.pop!).text;
  const says = async (over: Record<string, unknown>) => {
    await home.trade(cue(over));
    return said();
  };
  const curve = { side: "sell", pool_key: `blast_curve:0x${"d".repeat(64)}` };
  assert.equal(await says({ cursor: "50:1:0:0", actor: MINE_ADDRESS }), "Buy", "known by its address");
  claimOwnTrade("quick-sell:cat", coin.coin_type, "sell");
  assert.equal(await says({ cursor: "51:1:0:0", ...curve }), "Sell", "known by its receipt");
  assert.equal(home.pop!.sellPosition, undefined, "nor does its return follow");
  assert.equal(await says({ cursor: "52:1:0:0", actor: MINE_ADDRESS, usd: null }), "Buy", "nor what it paid in SUI");
  assert.equal(await says({ cursor: "53:1:0:0" }), "Buy", "one that nobody has named may be the viewer's");
  assert.equal(await says({ cursor: "54:1:0:0", actor: OTHER_ADDRESS }), "+$2", "another trader's money is no secret");
  await act(async () => setShellPref("amountsHidden", false));
  assert.equal(await says({ cursor: "55:1:0:0", side: "sell", actor: MINE_ADDRESS }), "−$2", "and neither is the viewer's, once shown");
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(said(), "Sell", "the eye hides it from a pop that is still up");
  // Until the account is read, a trade known by its address may be the viewer's as well.
  await home.show(viewer("loading"));
  assert.equal(await says({ cursor: "56:1:0:0", actor: MINE_ADDRESS }), "Buy");
  await home.show(viewer("error"));
  assert.equal(said(), "Buy", "a failed read says nothing about whose it is");
  await home.show(viewer("signed_out"));
  assert.equal(said(), "+$2", "a visitor owns no trade");
});

test("a fill the viewer has no receipt for reaches the tape", async () => {
  forgetOwnTrades();
  const home = await mountLive();
  try {
    await home.trade(cue());
    assert.equal(home.latest?.amount, 0.4, "another trader's buy is what the tape is for");
  } finally {
    await home.close();
  }
});

test("a swap cue names nobody: its cursor is the venue's, and no reader holds a row at it", async () => {
  forgetOwnTrades();
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const home = await mountLive();
  try {
    await home.trade(cue({ actor: OTHER_ADDRESS }));
    assert.equal(home.latest?.actor, OTHER_ADDRESS, "the fill still reaches the tape, by its address");
    // A name is read by the fill's own cursor, and only an activity hint's cursor is one the reader
    // holds a row at. This cue is a swap from the price stream: the indexer writes `activity` for
    // Blast-launched coins, and an ecosystem coin's swaps go to its own table, so asking here would
    // be a 404 on every tab for every fill, for ever, with no retry able to fix it. The hint for a
    // Blast coin's fill arrives on its own and carries the cursor that does resolve.
    assert.deepEqual(tapeNamesWanted(), [], "so nothing is asked, and the trader keeps a short address");
  } finally {
    await home.close();
    forgetTapeNames();
  }
});

test("the viewer's own fill never reaches the tape, so nobody is asked who they are", async () => {
  forgetOwnTrades();
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const home = await mountLive(MINE);
  try {
    await home.trade(cue({ actor: MINE_ADDRESS }));
    assert.equal(home.latest, null);
    assert.deepEqual(tapeNamesWanted(), [], "a name is only ever asked for a wallet on screen");
  } finally {
    await home.close();
    forgetTapeNames();
  }
});

test("a curve sell requests its exact fill and a late answer cannot dress a newer sale", async (t) => {
  const { tabActivityHints } = await import("../home/activity-hints.ts");
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : Reflect.deleteProperty(globalThis, "WebSocket"));
  const watch = t.mock.method(tabActivityHints()!, "subscribeHints", () => () => {});
  forgetOwnTrades();
  forgetTapeNames();
  setTapeNamesEnabled(true);
  const home = await mountLive(MINE);
  try {
    const receive = watch.mock.calls[0].arguments[0];
    assert.ok(receive);
    const sell = (cursor: string, actor = OTHER_ADDRESS) => act(async () => receive({
      cause: "hint", atMs: Date.now(),
      trade: {
        checkpoint: 150, cursor, coinType: coin.coin_type, kind: "trade_sell", venue: "blast_curve",
        quoteType: SUI_TYPE, quoteAtoms: "300000000", timestampMs: Date.now(), actor,
      },
    }));
    const first = "150:2:3:0";
    const second = "150:2:4:0";
    await sell(first);
    assert.equal(wantsSellReturn(first), true);
    assert.equal(home.pop?.sellPosition, first);
    assert.equal(home.pop?.sellReturn, undefined);
    await sell(second);
    assert.equal(wantsSellReturn(second), true);
    const sellReturn = { costAtoms: "100000000", proceedsAtoms: "300000000" };
    await act(async () => learnTapeName(first, { profile: null, sellReturn }));
    assert.equal(home.pop?.sellReturn, undefined);
    assert.equal(home.latest?.position, second);
    await act(async () => learnTapeName(second, { profile: null, sellReturn }));
    assert.deepEqual(home.pop?.sellReturn, sellReturn);
    const own = "150:3:0:0";
    await sell(own, MINE_ADDRESS);
    assert.equal(home.latest?.position, second, "own sale stays off the ticker");
    assert.equal(wantsSellReturn(own), true, "the card still reads its sale");
    await act(async () => learnTapeName(own, { profile: null, sellReturn }));
    assert.deepEqual(home.pop?.sellReturn, sellReturn);
    await act(async () => setTapeNamesEnabled(false));
    assert.equal(home.pop?.sellReturn, undefined);
  } finally {
    await home.close();
    forgetTapeNames();
  }
});

test("a curve buy's committed hint corrects the amount and the dollars its early one estimated", async (t) => {
  const { tabActivityHints } = await import("../home/activity-hints.ts");
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : Reflect.deleteProperty(globalThis, "WebSocket"));
  const watch = t.mock.method(tabActivityHints()!, "subscribeHints", () => () => {});
  forgetOwnTrades();
  const home = await mountLive(MINE);
  try {
    const receive = watch.mock.calls[0].arguments[0]!;
    const buy = (quoteAtoms: string, usd: string, over: object = {}) => act(async () => receive({
      cause: "hint", atMs: Date.now(),
      trade: { checkpoint: 150, cursor: "150:2:3:0", coinType: coin.coin_type, kind: "trade_buy", venue: "blast_curve", quoteType: SUI_TYPE, quoteAtoms, usd, timestampMs: Date.now(), actor: OTHER_ADDRESS, ...over },
    }));
    const shown = () => [home.latest?.amount, home.latest?.usd, home.latest?.position];
    await buy("10000000000", "32.00", { provisional: true });
    assert.deepEqual(shown(), [10, "32.00", undefined]);
    // The indexer sends no fee details for it.
    await buy("6000000000", "19.20");
    assert.deepEqual(shown(), [6, "19.20", "150:2:3:0"]);
  } finally {
    await home.close();
    forgetTapeNames();
  }
});

test("the Home header follows a Blast V1 coin off-board without stealing a visible row's flash", async (t) => {
  const { tabMarketStream } = await import("../../launchpad/market-stream-hub.ts");
  const { useHomeMarketTicker } = await import("./use-home-board.ts");
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : Reflect.deleteProperty(globalThis, "WebSocket"));
  const hub = tabMarketStream()!;
  const watch = t.mock.method(hub, "subscribe", () => ({ stop() {} }));
  const oldie = listedType("OLDIE");
  let board!: ReturnType<typeof useHomeTrades>;
  function Home({ listed }: Readonly<{ listed: boolean }>) {
    const history = useHomeTradeHistory(MINE);
    useHomeMarketTicker(history, true);
    board = useHomeTrades(listed ? [{ ...coin, coin_type: oldie, symbol: "OLDIE" }] : [coin], true, history);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Home listed={false} />));
    const request = watch.mock.calls[0].arguments[0];
    assert.ok(request);
    assert.ok(request.priceCoins?.includes(oldie));
    const buy = cue({ coin_type: oldie, actor: OTHER_ADDRESS });
    await act(async () => request.listener.tradeCue!(buy));
    assert.equal(board.state.latestTrade?.coin.symbol, "OLDIE");
    assert.equal(board.state.pops.size, 0);
    await act(async () => root.render(<Home listed />));
    const next = { ...buy, cursor: "51:1:0:0" };
    await act(async () => {
      request.listener.tradeCue!(next);
      board.onTrade(next);
      board.onTrade(next);
    });
    assert.equal(board.state.pops.get(oldie)?.side, "buy");
    assert.equal(board.state.seq, 1);
    assert.equal(board.state.latestTrade?.id, next.cursor);
    await act(async () => request.listener.tradeCue!({ ...buy, cursor: "52:1:0:0", actor: MINE_ADDRESS }));
    assert.equal(board.state.latestTrade?.id, next.cursor);
    const cetus = listedType("BELL");
    await act(async () => request.listener.tradeCue!({ ...buy, cursor: "53:1:0:0", quote_type: cetus }));
    assert.equal(board.state.latestTrade?.pay, "BELL");
    assert.equal(board.state.latestTrade?.amount, 0.4);
  } finally {
    await act(async () => root.unmount());
  }
});

test("a big coin everybody knows never takes the ticker, though its row still pops", async (t) => {
  const { tabMarketStream } = await import("../../launchpad/market-stream-hub.ts");
  const { useHomeMarketTicker } = await import("./use-home-board.ts");
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : Reflect.deleteProperty(globalThis, "WebSocket"));
  const watch = t.mock.method(tabMarketStream()!, "subscribe", () => ({ stop() {} }));
  const typeOf = (symbol: string) => normalizeStructTag(listedType(symbol));
  let board!: ReturnType<typeof useHomeTrades>;
  function Home() {
    const history = useHomeTradeHistory(MINE);
    useHomeMarketTicker(history, true);
    // BROOK as Trending lists it: a row of its own, so its fill has somewhere to pop.
    board = useHomeTrades([{ ...coin, coin_type: typeOf("BROOK"), symbol: "BROOK", launch_id: null }], true, history);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Home />));
    const watched = watch.mock.calls[0]?.arguments[0]?.priceCoins;
    assert.ok(watched);
    assert.deepEqual(["SUI", "BROOK", "vaultBTC"].filter((symbol) => watched.includes(typeOf(symbol))), [], "the tab opens no stream for them");
    assert.deepEqual(["SOLO", "LEAF", "OLDIE"].filter((symbol) => !watched.includes(typeOf(symbol))), [], "community and V1 coins still reach it");
    await act(async () => board.onTrade(cue({ coin_type: typeOf("BROOK"), actor: OTHER_ADDRESS })));
    assert.equal(board.state.pops.size, 1, "the row still shows its trade");
    assert.equal(board.state.latestTrade, null, "but the ticker waits for a coin worth noticing");
  } finally {
    await act(async () => root.unmount());
  }
});

test("a late wallet update leaves newer trades in the live header", async () => {
  forgetOwnTrades();
  const home = await mountLive(MINE);
  try {
    for (const n of [50, 52, 51, 53, 54, 55, 56, 57, 58, 59, 60, 61]) {
      await home.trade(cue({ cursor: `${n}:1:0:0` }));
    }
    await home.trade(cue({ cursor: "60:1:0:0", actor: OTHER_ADDRESS }));
    await home.trade(cue({ cursor: "58:1:0:0", actor: MINE_ADDRESS }));
    assert.equal(home.latest?.id, "61:1:0:0");
    await home.trade(cue({ cursor: "62:1:0:0", side: "sell" }));
    assert.equal(home.latest?.side, "sell", "the live header still sees sells");
  } finally {
    await home.close();
  }
});

test("a late wallet retracts a sibling fill in the live header", async () => {
  forgetOwnTrades();
  const home = await mountLive(MINE);
  try {
    await home.trade(cue({ cursor: "50:2:0:0" }));
    await home.trade(cue({ cursor: "51:1:0:0" }));
    await home.trade(cue({ cursor: "51:1:1:0" }));
    assert.equal(home.latest?.id, "51:1:1:0");
    await home.trade(cue({ cursor: "51:1:0:0", actor: MINE_ADDRESS }));
    assert.equal(home.latest, null);
  } finally {
    await home.close();
  }
});
