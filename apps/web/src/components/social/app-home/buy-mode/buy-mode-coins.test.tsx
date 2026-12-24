import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { buyModeSlots } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-slots.ts");
const { DesktopCoinCard, DesktopCoinGrid } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx");
const { DesktopCoinRow } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx");
const { DesktopTrending } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx");
const { NEW_LANE, QUICK_BUY_2_SUI } = await import("#web/components/blast-ui/blocks/home/desktop/example-coins.ts");
const { BOARD_TRENDING } = await import("#web/components/blast-ui/blocks/home/desktop/example-trending-data.ts");
const { SEEN_MS } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { faceIn } = await import("./buy-mode-press.ts");
const { ownTrades, showTrade, TRADE_COIN } = await import("#web/components/blast-feel/trade-show.ts");

type BuyModeCoin = import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts").BuyModeCoin;
type Handle = import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts").BuyModeFaceHandle;
type Register = import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts").BuyModeRegister;
type Router = import("next/dist/shared/lib/app-router-context.shared-runtime").AppRouterInstance;

const none = () => undefined;
const router = { push: none, replace: none, prefetch: none } as unknown as Router;
const href = "/coin/0xa::cat::CAT";
const side = { steps: [], covered: 0, send: none };
const buyMode: BuyModeCoin = { key: "CAT", coinType: "0xa::cat::CAT", symbol: "CAT", held: false, readAt: 1, href, wallet: "0xb", terms: "", setting: { buy: "", sell: "" }, buy: side, sell: side };
const quickSell = { held: true, onSell: none, slippagePct: 1, out: "SUI" } as const;
const coin = { ...NEW_LANE[4]!, href, verified: true, links: { x: "https://x.com/cat", web: "https://cat.fun" } };
const shared = { buyMode, coin, onQuickBuy: none, quickBuy: QUICK_BUY_2_SUI, quickSell };

const DRAWN = {
  row: <DesktopCoinRow {...shared} lane="new" />,
  card: <DesktopCoinGrid label="New"><DesktopCoinCard {...shared} /></DesktopCoinGrid>,
  "table row": <DesktopTrending label="Trending" liquidity onQuickBuy={none} onSort={none} other="1h" rows={[{ ...BOARD_TRENDING[0]!, coin, quickBuy: QUICK_BUY_2_SUI, quickSell, buyMode }]} sort={null} timeframe="24h" />,
};

const UNTRADED = { ...coin, activity: { volume: { window: "24h", text: null, label: "No trades yet" }, firstBuy: true } };

async function draw(t: { after: (run: () => unknown) => void }, drawn: import("react").ReactNode, register: Register | null): Promise<HTMLElement> {
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<AppRouterContext value={router}><BuyModeFaces value={register}>{drawn}</BuyModeFaces></AppRouterContext>));
  return page;
}

test("on every real coin, its page link and its figures trade, and each other control keeps its job", async (t) => {
  for (const [name, drawn] of Object.entries(DRAWN)) {
    const faces = new Map<Element, Handle>();
    await draw(t, drawn, (element, face) => { faces.set(element, face); return none; });
    const [coinRoot] = faces.keys();
    assert.ok(coinRoot, name);
    assert.ok(faceIn(faces, coinRoot), name);
    const own = [...coinRoot.querySelectorAll(`a[href="${href}"]`)];
    assert.ok(own.length > 0, `${name}: the link that opens the coin`);
    for (const link of own) assert.ok(faceIn(faces, link), `${name}: ${link.outerHTML}`);
    const others = [...coinRoot.querySelectorAll("a, button")].filter((control) => !own.includes(control));
    assert.ok(others.length >= (name === "table row" ? 1 : 2), `${name}: Copy and the links`);
    for (const control of others) assert.equal(faceIn(faces, control), null, `${name}: ${control.outerHTML}`);
  }
});

test("every real coin is gray only while the wallet does not hold it, and tells its trade on its picture and under its name", async (t) => {
  document.documentElement.setAttribute("data-blast-ui", "");
  t.after(() => act(async () => {
    ownTrades.setState(new Map(), true);
    document.documentElement.removeAttribute("data-blast-ui");
  }));
  const lookOf = (held: boolean | null) => {
    const mode = { ...buyMode, held };
    return {
      row: <DesktopCoinRow {...shared} buyMode={mode} lane="new" />,
      card: <DesktopCoinGrid label="New"><DesktopCoinCard {...shared} buyMode={mode} /></DesktopCoinGrid>,
      "table row": <DesktopTrending label="Trending" liquidity onQuickBuy={none} onSort={none} other="1h" rows={[{ ...BOARD_TRENDING[0]!, coin, quickBuy: QUICK_BUY_2_SUI, quickSell, buyMode: mode }]} sort={null} timeframe="24h" />,
    };
  };
  for (const held of [true, null]) for (const [name, drawn] of Object.entries(lookOf(held))) {
    assert.equal((await draw(t, drawn, () => none)).querySelector("[data-held]"), null, `${name}: ${held}`);
  }
  for (const [name, drawn] of Object.entries(lookOf(false))) {
    ownTrades.setState(new Map(), true);
    const page = await draw(t, drawn, () => none);
    const root = page.querySelector("[data-buy-mode-coin]")!;
    const parts = () => Object.values(buyModeSlots).map((slot) => root.querySelectorAll(`.${slot}`).length);
    assert.equal(root.getAttribute("data-held"), "no", name);
    assert.equal(root.getAttribute(TRADE_COIN), buyMode.coinType, `${name}: the money of its trades finds it`);
    assert.deepEqual(parts(), [1, 1, 1], `${name}: one picture, one name, one block of lines`);
    const told = () => root.querySelector(`.${buyModeSlots.lines}`)!.lastElementChild!.textContent;
    let end!: ReturnType<typeof showTrade>;
    await act(async () => { end = showTrade({ side: "buy", coin: buyMode.coinType, symbol: "CAT", wallet: buyMode.wallet, amount: "2 SUI" }); });
    assert.equal(told(), "Buying2", `${name}: the coin's mark stands between them`);
    assert.equal(root.getAttribute("data-own-trade"), "wait", name);
    assert.equal(root.querySelectorAll("[data-buy-mode-face] rect").length, 4, `${name}: the light runs round the coin's edge`);
    assert.equal(root.querySelectorAll(`.${buyModeSlots.picture} [data-side]`).length, 0, `${name}: and nothing runs round its picture`);
    await act(async () => end("confirmed"));
    assert.equal(told(), "Bought2", name);
    assert.equal(root.getAttribute("data-held"), null, `${name}: bought, and the wallet not read again yet`);
    await act(async () => { showTrade({ side: "sell", coin: buyMode.coinType, symbol: "CAT", wallet: buyMode.wallet, amount: "100%", into: "SUI" })("confirmed"); });
    assert.equal(told(), "Sold 100%", name);
    assert.equal(root.getAttribute("data-held"), "no", `${name}: sold to the last one`);
    await act(async () => { showTrade({ side: "sell", coin: buyMode.coinType, symbol: "CAT", wallet: buyMode.wallet, amount: "25%", into: "USDC" })("confirmed", undefined, "1.2 USDC"); });
    assert.equal(told(), "Sold for1.2", `${name}: with the payout coin's mark between them`);
    await act(async () => setShellPref("amountsHidden", true));
    assert.equal(told(), "Sold 25%", `${name}: what it brought in goes with the hidden amounts`);
    await act(async () => setShellPref("amountsHidden", false));
  }
});

test("a coin just bought keeps its colour until a read of the wallet that has seen the buy, and from there the read decides", async (t) => {
  const start = Date.now();
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  let face!: Handle;
  const register: Register = (_, handle) => { face = handle; return none; };
  const read = async (held: boolean, readAt: number) => {
    await act(async () => root.render(<AppRouterContext value={router}><BuyModeFaces value={register}>
      <DesktopCoinRow {...shared} buyMode={{ ...buyMode, wallet: "0xc", held, readAt, sell: { ...side, blocked: held ? undefined : "You hold no CAT" } }} lane="new" />
    </BuyModeFaces></AppRouterContext>));
    return [face.coin().held, face.coin().sell.blocked];
  };
  const trade = (side: "buy" | "sell", amount: string) => act(async () => { showTrade({ side, coin: buyMode.coinType, symbol: "CAT", wallet: "0xc", amount })("confirmed"); });
  assert.deepEqual(await read(false, start), [false, "You hold no CAT"]);
  await trade("buy", "2 SUI");
  assert.deepEqual(await read(false, start + 1), [true, "Reading your balance"], "however long that read stays the last one");
  assert.deepEqual(await read(true, start + 2), [true, undefined]);
  assert.deepEqual(await read(false, Date.now() + SEEN_MS + 1), [false, "You hold no CAT"], "sold or sent away somewhere else");
  await trade("sell", "100%");
  assert.deepEqual(await read(false, start + 2), [false, "You hold no CAT"]);
});

test("a coin nobody traded has no First buy button of its own in the mode: the whole coin is the button", async (t) => {
  const drawnIn = (mode: typeof buyMode | undefined) => {
    const all = { ...shared, coin: UNTRADED, buyMode: mode };
    return {
      row: <DesktopCoinRow {...all} lane="new" />,
      card: <DesktopCoinGrid label="New"><DesktopCoinCard {...all} /></DesktopCoinGrid>,
      "table row": <DesktopTrending label="Trending" liquidity onQuickBuy={none} onSort={none} other="1h" rows={[{ ...BOARD_TRENDING[0]!, coin: UNTRADED, quickBuy: QUICK_BUY_2_SUI, quickSell, buyMode: mode }]} sort={null} timeframe="24h" />,
    };
  };
  for (const [mode, buttons] of [[undefined, 1], [buyMode, 0]] as const) {
    for (const [name, drawn] of Object.entries(drawnIn(mode))) {
      const page = await draw(t, drawn, mode ? () => none : null);
      assert.equal(page.querySelectorAll('button[aria-label^="First buy"]').length, buttons, name);
      assert.equal(/<svg[^>]*><path[^>]*><\/path><\/svg>First buy/.test(page.innerHTML), Boolean(buttons), `${name}: the bolt means a button that buys`);
    }
  }
});

test("a held coin's Sell is back the moment the mode ends, with the mouse still on the card", async (t) => {
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const card = (mode: typeof buyMode | undefined) => act(async () => root.render(<AppRouterContext value={router}><BuyModeFaces value={mode ? () => none : null}>
    <DesktopCoinGrid label="New"><DesktopCoinCard {...shared} buyMode={mode} pinned /></DesktopCoinGrid>
  </BuyModeFaces></AppRouterContext>));
  const sells = () => page.querySelectorAll('button[aria-label*="Sell"]').length;
  await card(buyMode);
  assert.equal(sells(), 0);
  await card(undefined);
  assert.ok(sells() > 0);
});

test("a coin's place counts the scroll of every list around it, so only a real move is one", async (t) => {
  const faces = new Map<Element, Handle>();
  const page = await draw(t, DRAWN.row, (element, face) => { faces.set(element, face); return none; });
  const [[root, face]] = [...faces] as [[Element, Handle]];
  let top = 500;
  root.getBoundingClientRect = () => ({ left: 0, top }) as DOMRect;
  const before = face.box().top;
  page.scrollTop = 120;
  top -= 120;
  assert.equal(face.box().top, before);
  top += 72;
  assert.equal(face.box().top, before + 72);
});

test("the hover card stays shut in Buy mode, where it would hide the coin beside it", async (t) => {
  for (const on of [false, true]) {
    const page = await draw(t, <DesktopCoinRow {...shared} buyMode={on ? buyMode : undefined} lane="new" />, on ? () => none : null);
    const enter = new window.Event("pointerover", { bubbles: true });
    Object.assign(enter, { pointerType: "mouse" });
    await act(async () => page.querySelector(".k-qb")!.dispatchEvent(enter as unknown as Event));
    assert.equal(page.querySelector(`a[href="${href}"]`)!.hasAttribute("aria-describedby"), !on, String(on));
  }
});
