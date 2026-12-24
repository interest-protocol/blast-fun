import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BuyModeBar, BuyModeFace } = await import("#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { useRankHold } = await import("#web/components/blast-ui/blocks/home/use-rank-hold.ts");
const { RELOAD_MS, blastModeSwitch, turnOffBlastMode, useKeptBlastMode } = await import("#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts");
const { DesktopHeader } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx");
const { HeaderExtrasProvider, usePublishHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { ownTrades, showTrade } = await import("#web/components/blast-feel/trade-show.ts");
const { useBuyMode } = await import("./use-buy-mode.ts");
const { SENT_MS, SETTLE_MS } = await import("./buy-mode-press.ts");

type Mode = ReturnType<typeof useBuyMode>;
type Test = Pick<import("node:test").TestContext, "after" | "mock">;
type Draw = Readonly<{ place?: boolean; ready?: boolean; guest?: boolean; wallet?: string; coins?: readonly string[] }>;

/** The list under the mode, as Home draws it: held in place by the mouse. */
function List({ coins, wallet, side }: Readonly<{ coins: readonly string[]; wallet: string; side: { steps: string[]; covered: number; send: (step: number) => void } }>) {
  const { rows, inactive, controls } = useRankHold(coins, (key) => key, "list");
  return <ol {...controls}>{rows.map((key) => <li data-list-row={key} inert={inactive.has(key)} key={key}>
    <button data-copy={key} type="button">Copy</button>
    <BuyModeFace coin={{ key, coinType: key, symbol: key.toUpperCase(), href: `/coin/${key}`, wallet, terms: "", buy: side, sell: { ...side, blocked: "You hold no CAT" } }} />
  </li>)}</ol>;
}

async function open(t: Test) {
  const sent: number[] = [];
  const said: string[] = [];
  let mode!: Mode;
  const keep = (now: Mode) => { mode = now; };
  const side = { steps: ["Buy 2 SUI"], covered: 1, send: (step: number) => { sent.push(step); } };
  function Page({ place = true, ready = true, guest = false, wallet = "0xme", coins = ["cat"] }: Draw) {
    useKeptBlastMode(guest);
    const now = useBuyMode({ place, ready, wallet: wallet || undefined, guest, onSignIn: () => said.push("sign in") });
    useLayoutEffect(() => keep(now));
    return <>
      <BuyModeBar amount="2" coin="SUI" news={now.news} on={now.on} onExit={now.leave} wallet={wallet} />
      <BuyModeFaces value={now.register}><List coins={coins} side={side} wallet={wallet} /></BuyModeFaces>
    </>;
  }
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    turnOffBlastMode();
    ownTrades.setState(new Map(), true);
    window.sessionStorage.clear();
  });
  const draw = (props: Draw = {}) => act(async () => root.render(<Page {...props} />));
  await draw();
  /** Every note, kept: on screen each one goes by itself after a moment. */
  const notes: string[] = [];
  mode.news.subscribe((news) => { if (news && "note" in news.view) notes.push(`${news.view.note} · ${news.symbol}`); });
  const mouse = (at: Element, type: string, buttons = 0, button = 0) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: "mouse", clientX: 5, clientY: 5, button, buttons });
    // The clock of the test, as the browser stamps an event with the clock of the page.
    Object.defineProperty(event, "timeStamp", { value: performance.now() });
    at.dispatchEvent(event as unknown as Event);
  };
  /** A frame with the latest words was on screen. */
  const seen = () => act(() => new Promise<void>((done) => { window.requestAnimationFrame(() => window.requestAnimationFrame(() => done())); }));
  /** Leaves the page and opens it again, with only what the tab stored. */
  const load = async (type: "reload" | "navigate") => {
    t.mock.method(performance, "getEntriesByType", () => [{ type }]);
    await act(async () => { window.dispatchEvent(new window.Event("pagehide")); });
    await act(async () => root.render(null));
    await draw();
  };
  return {
    draw, load, mouse, notes, page, said, sent,
    on: () => mode.on,
    row: (key: string) => page.querySelector(`[data-list-row="${key}"]`)!,
    order: () => [...page.querySelectorAll("[data-list-row]")].map((row) => row.getAttribute("data-list-row") + (row.hasAttribute("inert") ? " gone" : "")),
    face: () => page.querySelector("[data-buy-mode-face]"),
    status: () => page.querySelector("[role=status]")?.textContent,
    seen,
    /** The words are gone, and a frame without them was on screen. */
    quiet: async () => {
      await waitFor(() => page.querySelector("[role=status]")?.textContent === "", "the words to clear");
      await seen();
    },
    toggle: async () => { let words: string | null = ""; await act(async () => { words = mode.toggle(); }); return words; },
  };
}

test("the key turns the mode on and off, and a coin takes a press only while it is on", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { face, mouse, notes, on, page, quiet, row, sent, status, toggle } = await open(t);
  assert.equal(face(), null);
  assert.equal(await toggle(), "Blast mode on");
  assert.ok(face());
  const copy = page.querySelector("[data-copy]")!;
  // Whoever pressed T by accident and clicks to open a coin: the bar is up and that click trades nothing.
  assert.match(page.querySelector("[aria-label='Blast mode']")?.textContent ?? "", /Blast mode.*Click buys 2 SUI/);
  await act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  assert.deepEqual(sent, []);
  assert.deepEqual(notes, ["Click again · CAT"]);
  now += SETTLE_MS;
  await quiet();
  await act(async () => mouse(row("cat"), "pointerdown", 1));
  assert.equal(face()?.textContent, "Buy 2 SUICAT", "the amount and the coin it buys");
  assert.equal(status(), "Buy 2 SUI · CAT", "said aloud too, and in full where a corner of the coin is covered");
  assert.ok(copy.hasAttribute("inert"), "nothing under the words takes a key");
  await act(async () => mouse(row("cat"), "pointerup"));
  assert.deepEqual(sent, [0]);
  now += SENT_MS;
  await quiet();
  assert.equal(copy.hasAttribute("inert"), false);
  await act(async () => mouse(row("cat"), "pointerdown", 2, 2));
  assert.equal(notes.at(-1), "You hold no CAT · CAT");
  assert.equal(status(), "You hold no CAT", "the bar names the coin once");
  assert.equal(await toggle(), "Blast mode off");
  assert.equal(on(), false);
  assert.equal(face(), null);
  assert.equal(copy.hasAttribute("inert"), false);
  assert.equal(row("cat").getAttributeNames().includes("data-buy-mode-coin"), false);
});

test("the frame and the bar hold to the window, so the mode shows at every scroll position", () => {
  const css = readFileSync(new URL("../../../blast-ui/blocks/home/desktop/BuyMode.module.css", import.meta.url), "utf8");
  for (const part of ["frame", "place"]) assert.match(css, new RegExp(`^\\.${part} \\{\\s+position: fixed;`, "m"), part);
});

test("no coin moves while the mouse is over the list: a new order, a new coin and one that left all wait", async (t) => {
  const { draw, mouse, order, page, row, toggle } = await open(t);
  await draw({ coins: ["cat", "dog", "fox"] });
  await toggle();
  await act(async () => mouse(row("dog"), "pointerover"));
  await draw({ coins: ["frog", "fox", "cat"] });
  assert.deepEqual(order(), ["cat", "dog gone", "fox", "frog"]);
  // From one coin to the next, over the gap between them.
  const list = page.querySelector("ol")!;
  await act(async () => { mouse(list, "pointerover"); mouse(list, "pointermove"); mouse(row("fox"), "pointerover"); });
  assert.deepEqual(order(), ["cat", "dog gone", "fox", "frog"]);
  await act(async () => {
    const out = new window.Event("pointerout", { bubbles: true });
    Object.assign(out, { pointerType: "mouse", relatedTarget: document.body });
    row("fox").dispatchEvent(out as unknown as Event);
  });
  assert.deepEqual(order(), ["frog", "fox", "cat"]);
});

test("the list stops in the order on screen, and a coin that came keeps its place", async (t) => {
  const { draw, mouse, order, row, toggle } = await open(t);
  await draw({ coins: ["cat", "dog", "fox"] });
  await act(async () => mouse(row("cat"), "pointerover"));
  await draw({ coins: ["cat", "frog", "dog"] });
  assert.deepEqual(order(), ["cat", "frog", "dog"], "before the mode, one place is held");
  await toggle();
  assert.deepEqual(order(), ["cat", "frog", "dog"], "a coin that had left does not come back");
  await draw({ coins: ["cat", "owl", "frog", "dog"] });
  await draw({ coins: ["ant", "frog", "owl", "cat", "dog"] });
  assert.deepEqual(order(), ["cat", "frog", "dog", "owl", "ant"]);
  await toggle();
  await toggle();
  assert.deepEqual(order().length, 5);
});

test("the page itself says the mode is on, for the toasts in a browser without :has()", async (t) => {
  const { toggle } = await open(t);
  const marked = () => document.documentElement.hasAttribute("data-buy-mode");
  await toggle();
  assert.equal(marked(), true);
  await toggle();
  assert.equal(marked(), false);
  const css = readFileSync(new URL("../../../blast-ui/Toasts.module.css", import.meta.url), "utf8");
  assert.match(css, /^\s+:global\(html\[data-buy-mode\]\) ol\.toasts\S+ \{ --dock-clear: 7\.75rem; \}/m);
});

test("the mode stays on until the trader turns it off: on another page, in another tab, and while the wallet is not known", async (t) => {
  const { draw, face, on, toggle } = await open(t);
  await toggle();
  await draw({ place: false });
  assert.equal(on(), false, "where the clicks do not trade, no coin listens");
  assert.equal(face(), null);
  assert.equal(blastModeSwitch.getState().on, true);
  await draw();
  assert.equal(on(), true, "and Home still has it on");
  const hidden = t.mock.getter(document, "hidden", () => true);
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange") as unknown as Event));
  hidden.mock.restore();
  for (const waiting of [{ ready: false }, { wallet: "" }, {}]) {
    await draw(waiting);
    assert.equal(on(), true);
  }
  assert.equal(await toggle(), "Blast mode off");
  await draw({ place: false });
  await draw();
  assert.equal(on(), false);
});

test("a page whose clicks do not trade shows that the mode is still on, and a press there ends it", async (t) => {
  const { toggle } = await open(t);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(async () => root.unmount()));
  const buyMode = { on: true, toggle: () => undefined };
  function Coins() {
    usePublishHeaderExtras({ buy: null, buyMode });
    return null;
  }
  const draw = (page: "Home" | "coin") => act(async () => root.render(<HeaderExtrasProvider><DesktopHeader account={null} buy={null} />{page === "Home" && <Coins />}</HeaderExtrasProvider>));
  const sign = () => document.querySelector<HTMLButtonElement>('button[aria-label="Turn off Blast mode"]');
  await draw("coin");
  assert.equal(sign(), null, "off, there is nothing to say");
  await toggle();
  assert.equal(sign()?.textContent, "Blast mode");
  await draw("Home");
  assert.equal(sign(), null, "Home has the bar and the frame");
  await draw("coin");
  await act(async () => sign()!.click());
  assert.equal(blastModeSwitch.getState().on, false);
  assert.equal(sign(), null);
});

test("only a reload keeps the mode: every other new page starts without it, and so does a guest", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { draw, load, on, toggle } = await open(t);
  await load("reload");
  assert.equal(on(), false, "nothing was on");
  await toggle();
  await load("reload");
  assert.equal(on(), true);
  await load("navigate");
  assert.equal(on(), false, "a link or a bookmark finds what the page left behind");
  await load("reload");
  assert.equal(on(), false, "and takes it away");
  await toggle();
  await act(async () => { window.dispatchEvent(new window.Event("pagehide")); });
  assert.equal(on(), false, "Back can bring the page as it was");
  t.mock.timers.setTime(1_000_000 + RELOAD_MS);
  await load("reload");
  assert.equal(on(), false, "a reload that late is a new visit");
  await toggle();
  await draw({ guest: true });
  await draw();
  assert.equal(on(), false);
});

test("the mode never passes to another wallet, and a reload while a trade is on its way ends it", async (t) => {
  const { draw, load, on, toggle } = await open(t);
  await draw({ wallet: "" });
  await toggle();
  await draw();
  assert.equal(on(), true, "turned on before the wallet was known");
  await draw({ wallet: "0xother" });
  assert.equal(on(), false);
  await draw();
  assert.equal(on(), false);
  await toggle();
  await act(async () => { showTrade({ side: "buy", coin: "cat", symbol: "CAT", wallet: "0xme", amount: "2 SUI" }); });
  await load("reload");
  assert.equal(on(), false, "no coin would know of the trade");
});

test("a trade shows on its coin from the click to the answer, and a second click meanwhile buys nothing", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { face, mouse, page, quiet, row, seen, sent, status, toggle } = await open(t);
  const cat = { side: "buy", coin: "cat", symbol: "CAT", wallet: "0xme", amount: "2 SUI" } as const;
  await toggle();
  now += SETTLE_MS;
  let end!: ReturnType<typeof showTrade>;
  await act(async () => { showTrade({ ...cat, wallet: "0xother" }); });
  assert.equal(status(), "", "another wallet's trade");
  await act(async () => { end = showTrade(cat); });
  assert.equal(face()?.textContent, "Buying 2 SUICAT");
  assert.equal(status(), "Buying 2 SUI · CAT");
  const light = () => page.querySelectorAll("[data-side=buy] > i").length;
  assert.ok(light(), "and something moves");
  now += SETTLE_MS;
  const click = () => act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  await click();
  assert.deepEqual(sent, []);
  assert.equal(status(), "Already buying, one click is enough · CAT");
  await act(async () => { end("confirmed"); });
  await waitFor(() => face()?.textContent === "Bought 2 SUICAT", "the answer in the place of the note");
  assert.equal(light(), 0);
  await act(async () => { end = showTrade(cat); end("failed", "Price moved, nothing bought"); });
  assert.equal(face()?.textContent, "Price moved, nothing boughtCAT");
  await seen();
  now += SETTLE_MS;
  await click();
  assert.deepEqual(sent, [], "a click on the reason only takes it away");
  assert.equal(face()?.textContent, "");
  await click();
  assert.deepEqual(sent, [], "and one made before the eye saw it go");
  await quiet();
  await act(async () => { end = showTrade(cat); end("unknown", "Couldn’t check the buy"); });
  assert.equal(face()?.textContent, "Couldn’t check the buyCAT", "nobody saw it done, so it does not say Bought");
  // The reason goes by itself, right under the mouse.
  await act(async () => ownTrades.setState(new Map(), true));
  await click();
  assert.deepEqual(sent, []);
  now += SETTLE_MS;
  await quiet();
  await click();
  assert.deepEqual(sent, [0]);
});

test("signed out it asks to sign in, and where it has no place the key does nothing", async (t) => {
  const { draw, on, said, toggle } = await open(t);
  await draw({ ready: false, guest: true });
  assert.equal(await toggle(), "Sign in");
  assert.deepEqual(said, ["sign in"]);
  await draw({ place: false });
  assert.equal(await toggle(), null);
  assert.equal(on(), false);
});
