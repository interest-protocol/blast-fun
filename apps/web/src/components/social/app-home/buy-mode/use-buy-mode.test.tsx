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
const { useBuyMode } = await import("./use-buy-mode.ts");
const { SENT_MS, SETTLE_MS } = await import("./buy-mode-press.ts");

type Mode = ReturnType<typeof useBuyMode>;
type Test = { after: (run: () => unknown) => void };
type Draw = Readonly<{ ready?: boolean; guest?: boolean; wallet?: string; coins?: readonly string[] }>;

/** The list under the mode, as Home draws it: held in place by the mouse. */
function List({ coins, side }: Readonly<{ coins: readonly string[]; side: { steps: string[]; covered: number; send: (step: number) => void } }>) {
  const { rows, inactive, controls } = useRankHold(coins, (key) => key, "list");
  return <ol {...controls}>{rows.map((key) => <li data-list-row={key} inert={inactive.has(key)} key={key}>
    <button data-copy={key} type="button">Copy</button>
    <BuyModeFace coin={{ key, symbol: key.toUpperCase(), href: `/coin/${key}`, terms: "", buy: side, sell: { ...side, blocked: "You hold no CAT" } }} />
  </li>)}</ol>;
}

async function open(t: Test) {
  const sent: number[] = [];
  const said: string[] = [];
  let mode!: Mode;
  const keep = (now: Mode) => { mode = now; };
  const side = { steps: ["Buy 2 SUI"], covered: 1, send: (step: number) => { sent.push(step); } };
  function Page({ ready = true, guest = false, wallet = "0xme", coins = ["cat"] }: Draw) {
    const now = useBuyMode({ place: true, ready, wallet: wallet || undefined, guest, onSignIn: () => said.push("sign in") });
    useLayoutEffect(() => keep(now));
    return <>
      <BuyModeBar amount="2" coin="SUI" news={now.news} on={now.on} onExit={now.leave} />
      <BuyModeFaces value={now.register}><List coins={coins} side={side} /></BuyModeFaces>
    </>;
  }
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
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
  return {
    draw, mouse, notes, page, said, sent,
    on: () => mode.on,
    row: (key: string) => page.querySelector(`[data-list-row="${key}"]`)!,
    order: () => [...page.querySelectorAll("[data-list-row]")].map((row) => row.getAttribute("data-list-row") + (row.hasAttribute("inert") ? " gone" : "")),
    face: () => page.querySelector("[data-buy-mode-face]"),
    status: () => page.querySelector("[role=status]")?.textContent,
    /** The words are gone, and a frame without them was on screen. */
    quiet: async () => {
      await waitFor(() => page.querySelector("[role=status]")?.textContent === "", "the words to clear");
      await act(() => new Promise<void>((seen) => { window.requestAnimationFrame(() => window.requestAnimationFrame(() => seen())); }));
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

test("signing out, a wallet not known, another tab and a hidden page turn it off, and it stays off after", async (t) => {
  const { draw, on, toggle } = await open(t);
  for (const lost of [{ ready: false }, { wallet: "" }]) {
    await toggle();
    assert.equal(on(), true);
    await draw(lost);
    assert.equal(on(), false);
    assert.equal(await toggle(), null);
    await draw();
    assert.equal(on(), false);
  }
  await toggle();
  t.mock.getter(document, "hidden", () => true);
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange") as unknown as Event));
  assert.equal(on(), false);
});

test("signed out it asks to sign in, and where it has no place the key does nothing", async (t) => {
  const { draw, on, said, toggle } = await open(t);
  await draw({ ready: false, guest: true });
  assert.equal(await toggle(), "Sign in");
  assert.deepEqual(said, ["sign in"]);
  await draw({ ready: false });
  assert.equal(await toggle(), null);
  assert.equal(on(), false);
});
