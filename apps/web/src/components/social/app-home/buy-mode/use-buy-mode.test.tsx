import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { forgetTrades } from "../../../../../test/fixtures/social/forget-trades.ts";

const { document, window } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BuyModeFace } = await import("#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx");
const { MOST_BUYS, SETTLE_MS } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts");
const { setDevicePref } = await import("#web/components/blast-ui/device-prefs.ts");
const { useKitPopoverTrigger } = await import("#web/components/blast-ui/kit/KitPopover.tsx");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider, usePresetPrefs } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { useRankHold } = await import("#web/components/blast-ui/blocks/home/use-rank-hold.ts");
const { RELOAD_MS, blastModeSwitch, turnOffBlastMode, useKeptBlastMode } = await import("#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts");
const { DesktopHeader } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx");
const { HeaderExtrasProvider, usePublishHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { showTrade } = await import("#web/components/blast-feel/trade-show.ts");
const { HomeBlastBar } = await import("./HomeBlastBar.tsx");
const { pressTrade, tradeRounds } = await import("../../trade/trade-rounds.ts");
const { useBuyMode } = await import("./use-buy-mode.ts");
const { useAmountDraft } = await import("./use-amount-draft.ts");
const { SENT_MS } = await import("./buy-mode-press.ts");

type Mode = ReturnType<typeof useBuyMode>;
type Test = Pick<import("node:test").TestContext, "after" | "mock">;
type Draw = Readonly<{ place?: boolean; ready?: boolean; guest?: boolean; wallet?: string; coins?: readonly string[]; held?: boolean | null }>;

/** The list under the mode, as Home draws it: held in place by the mouse. */
function List({ coins, wallet, held, side }: Readonly<{ coins: readonly string[]; wallet: string; held: boolean | null; side: { steps: string[]; covered: number; blocked?: string; send: (step: number) => void } }>) {
  const { rows, inactive, controls } = useRankHold(coins, (key) => key, "list");
  return <ol {...controls}>{rows.map((key) => <li data-list-row={key} inert={inactive.has(key)} key={key}>
    <button data-copy={key} type="button">Copy</button>
    <BuyModeFace coin={{ key, coinType: key, symbol: key.toUpperCase(), held, readAt: 1, href: `/coin/${key}`, wallet, terms: "", setting: { buy: side.steps[0]!, sell: "" }, buy: side, sell: { ...side, steps: ["Sell 25%"], blocked: "You hold no CAT" } }} />
  </li>)}</ol>;
}

async function open(t: Test) {
  const sent: number[] = [];
  const said: string[] = [];
  let mode!: Mode;
  const keep = (now: Mode) => { mode = now; };
  const bought: string[] = [];
  function Page({ place = true, ready = true, guest = false, wallet = "0xme", coins = ["cat"], held = null }: Draw) {
    const [quick] = usePresetPrefs();
    const presetTrigger = useKitPopoverTrigger();
    const says = `Buy ${quick.amount} ${quick.pay.toUpperCase()}`;
    useKeptBlastMode(guest);
    const now = useBuyMode({ place, ready, wallet: wallet || undefined, guest, onSignIn: () => said.push("sign in") });
    const { blank, ...typing } = useAmountDraft(now.on);
    const side = { steps: [says], covered: 1, blocked: blank ? "Type an amount first" : undefined, send: (step: number) => { sent.push(step); bought.push(says); } };
    useLayoutEffect(() => keep(now));
    return <>
      {now.on && <HomeBlastBar {...typing} aim={now.aim} balances={{ sui: "4200000000", usdc: "2360000" }} news={now.news} onExit={now.leave} presetTrigger={presetTrigger} wallet={wallet} />}
      <BuyModeFaces value={now.register}><List coins={coins} held={held} side={side} wallet={wallet} /></BuyModeFaces>
    </>;
  }
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    turnOffBlastMode();
    forgetTrades();
    window.sessionStorage.clear();
  });
  const draw = (props: Draw = {}) => act(async () => root.render(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><Page {...props} /></PresetPrefsProvider>));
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
    bought, draw, load, mouse, notes, page, said, sent,
    bar: () => page.querySelector("[aria-label='Blast mode']"),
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
  const { bar, face, mouse, notes, on, page, quiet, row, sent, status, toggle } = await open(t);
  assert.equal(face(), null);
  assert.equal(await toggle(), "Blast mode on");
  assert.ok(face());
  const copy = page.querySelector("[data-copy]")!;
  // Whoever pressed B by accident and clicks to open a coin: the bar is up and that click trades nothing.
  assert.match(bar()?.textContent ?? "", /^Blast mode.*Left click.*Buy.*Right click.*Sell 25%.*Exit/);
  assert.equal(page.querySelector<HTMLInputElement>("[aria-label='SUI per click']")?.value, "2");
  await act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  assert.deepEqual(sent, []);
  assert.deepEqual(notes, ["Click again · CAT"]);
  now += SETTLE_MS;
  await quiet();
  await act(async () => mouse(row("cat"), "pointerdown", 1));
  assert.equal(face()?.textContent, "CBuy2", "the coin it buys and the amount, with the pay coin's mark between them");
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

test("the bar holds the Quick Buy setting itself: a click spends what it shows, and an amount that is none buys nothing", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { bar, bought, mouse, notes, page, quiet, row, seen, toggle } = await open(t);
  await toggle();
  now += SETTLE_MS;
  const field = () => bar()!.querySelector("input")!;
  const type = (text: string) => act(async () => { setInputValue(field(), text); field().dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event); });
  const press = (name: string) => act(async () => bar()!.querySelector<HTMLElement>(`[aria-label^="${name}"]`)!.click());
  const click = async () => {
    await seen();
    await act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
    now += SENT_MS;
    await quiet();
  };
  await click();
  await type("0.75");
  await click();
  await press("More");
  assert.equal(field().value, "1");
  await click();
  await press("Pay with USDC");
  const usdc = field().value;
  await click();
  assert.deepEqual(bought, ["Buy 2 SUI", "Buy 0.75 SUI", "Buy 1 SUI", `Buy ${usdc} USDC`]);
  assert.match(page.querySelector('[data-balance="SUI"]')!.textContent, /4\.2/);
  assert.match(page.querySelector('[data-balance="USDC"]')!.textContent, /2\.36/);
  for (const none of ["", "0", ".", "abc"]) {
    await type(none);
    await click();
    assert.equal(notes.at(-1), "Type an amount first · CAT", JSON.stringify(none));
  }
  assert.equal(bought.length, 4);
  // Leaving the field shows the setting as it is, and a click spends that.
  await act(async () => field().dispatchEvent(new window.Event("focusout", { bubbles: true }) as unknown as Event));
  assert.equal(field().value, usdc);
  await press("Pay with SUI");
  assert.equal(field().value, "1", "each coin keeps its own amount");
  await click();
  assert.equal(bought.at(-1), "Buy 1 SUI");
});

test("a click before the new amount was painted buys neither amount", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { bar, bought, mouse, notes, quiet, row, seen, toggle } = await open(t);
  await toggle();
  now += SETTLE_MS;
  await seen();
  const click = () => act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  // The frames of this page wait until they are let go.
  const frames: (() => void)[] = [];
  const { requestAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (run) => frames.push(() => run(now));
  t.after(() => { globalThis.requestAnimationFrame = requestAnimationFrame; });
  const paint = () => act(async () => { for (const run of frames.splice(0)) run(); });
  const field = bar()!.querySelector("input")!;
  await act(async () => { setInputValue(field, "0.75"); field.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event); });
  await click();
  await paint();
  await click();
  assert.deepEqual([bought, notes.at(-1)], [[], "Click again · CAT"]);
  globalThis.requestAnimationFrame = requestAnimationFrame;
  await paint();
  await seen();
  now += SENT_MS;
  await quiet();
  await click();
  assert.deepEqual(bought, ["Buy 0.75 SUI"]);
});

test("the amount field keeps its keys until a coin is traded, and Escape leaves the field before the mode", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { bar, bought, mouse, on, quiet, row, seen, toggle } = await open(t);
  await toggle();
  now += SETTLE_MS;
  const field = () => bar()!.querySelector("input")!;
  const typeAndClick = async (text: string) => {
    await act(async () => {
      field().focus();
      setInputValue(field(), text);
      field().dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event);
    });
    await seen();
    await act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
    now += SENT_MS;
    await quiet();
    return document.activeElement === field();
  };
  assert.equal(await typeAndClick(""), true, "nothing was bought: the amount can still be typed");
  assert.equal(await typeAndClick("0.75"), false);
  assert.deepEqual(bought, ["Buy 0.75 SUI"]);
  const escape = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event); });
  await act(async () => field().focus());
  await escape();
  assert.deepEqual([on(), document.activeElement === field()], [true, false]);
  await escape();
  assert.equal(on(), false);
});

test("Escape first takes out the buys that have not left, and the next one leaves the mode", async (t) => {
  const { on, toggle } = await open(t);
  await toggle();
  const ends: string[] = [];
  const shown = { side: "buy", coin: "cat", symbol: "CAT", wallet: "0xme", amount: "2 SUI" } as const;
  await act(async () => { for (let count = 0; count < 2; count += 1) pressTrade({ shown, kit: { batch: async () => ({ refused: "never sent" }) } as never, isCurrentViewer: () => true, price: () => new Promise(() => {}), turn: () => {}, ended: ({ kind }) => { ends.push(kind); } }); });
  const escape = () => act(async () => { document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event); });
  await escape();
  assert.deepEqual([on(), ends], [true, ["cancelled", "cancelled"]]);
  await escape();
  assert.equal(on(), false);
});

test("an empty amount goes with the bar: the mode starts again on the setting itself", async (t) => {
  const { bar, bought, mouse, quiet, row, seen, toggle } = await open(t);
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const field = () => bar()!.querySelector("input")!;
  await toggle();
  await act(async () => {
    setInputValue(field(), "");
    field().dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event);
  });
  assert.ok(bar()!.querySelector("[data-blank]"), "it says the field holds no amount");
  await toggle();
  await toggle();
  assert.notEqual(field().value, "");
  now += SETTLE_MS;
  await seen();
  await act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  await quiet();
  assert.deepEqual(bought, [`Buy ${field().value} SUI`]);
});

test("the bar says there is none to sell only on a coin the wallet is known not to hold", async (t) => {
  const { bar, draw, mouse, row, toggle } = await open(t);
  await toggle();
  const none = async (held: boolean | null) => {
    await draw({ held });
    await act(async () => mouse(row("cat"), "pointerover"));
    return bar()!.querySelector("[data-sell]")!.hasAttribute("data-none");
  };
  assert.deepEqual([await none(true), await none(null), await none(false)], [false, false, true]);
  await act(async () => mouse(document.body, "pointerover"));
  assert.equal(bar()!.querySelector("[data-sell]")!.hasAttribute("data-none"), false, "off the coins it says what a right click does");
});

test("the bar shows each coin's trade on its way, the last two and how many more", async (t) => {
  const { bar, toggle } = await open(t);
  await toggle();
  const ends: ReturnType<typeof showTrade>[] = [];
  const shown = () => [...bar()!.querySelectorAll("[data-end]")].map((trade) => `${trade.textContent} ${trade.getAttribute("data-end")}`);
  for (const symbol of ["CAT", "DOG", "FOX", "OWL"]) await act(async () => { ends.push(showTrade({ side: "buy", coin: symbol, symbol, wallet: "0xme", amount: "2 SUI" })); });
  assert.deepEqual(shown(), ["F wait", "O wait"]);
  assert.match(bar()!.textContent, /\+2/);
  await act(async () => { ends[0]!("confirmed"); ends[2]!("unknown", "Couldn’t check the buy"); ends[3]!("failed", "Price moved"); });
  assert.deepEqual(shown(), ["F unknown", "O failed"]);
  const marked = [...bar()!.querySelectorAll("[data-end]")].map((trade) => trade.querySelector("svg") !== null);
  assert.deepEqual(marked, [false, true], "a cross only for the one that failed");
});

/** Blast mode with these quick buys, none of which has its price yet. */
async function gather(t: Test, symbols: readonly string[]) {
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  const { bar, status, toggle } = await open(t);
  await toggle();
  const ended: string[] = [];
  const priceless = new Map<string, () => void>();
  t.after(() => act(async () => priceless.forEach((fail) => fail())));
  for (const symbol of symbols) await act(async () => pressTrade({
    shown: { side: "buy", coin: symbol, symbol, wallet: "0xme", amount: "2 SUI" }, kit: { batch: async () => ({ refused: "no wallet here" }) },
    isCurrentViewer: () => true, turn: () => {}, ended: ({ kind }) => ended.push(`${symbol} ${kind}`),
    price: () => new Promise<never>((_, refuse) => { priceless.set(symbol, () => refuse(new Error("no price"))); }),
  }));
  const waiting = () => [...bar()!.querySelectorAll<HTMLElement>('[aria-label^="Take "]')];
  return {
    ended, status, waiting,
    /** Its price does not come, so it leaves by itself. */
    fail: (symbol: string) => act(async () => priceless.get(symbol)!()),
    click: (at: number, detail = 1) => act(async () => { waiting()[at]!.dispatchEvent(testEvent("click", { detail, timeStamp: now })); }),
    settle: () => { now += SETTLE_MS; },
  };
}

test("a quick buy that still waits is taken out on the bar: one click takes one, also a double click, and the keyboard goes on to the next", async (t) => {
  const { click, ended, settle, status, waiting } = await gather(t, ["CAT", "DOG", "FOX", "OWL"]);
  assert.deepEqual([waiting().map((button) => button.getAttribute("aria-label")), status()], [["Take CAT out", "Take DOG out", "Take FOX out", "Take OWL out"], "4 buys · CAT, DOG, FOX, OWL"]);
  settle();
  await click(1);
  settle();
  await click(1, 2);
  assert.deepEqual([ended, status()], [["DOG cancelled"], "3 buys · CAT, FOX, OWL"]);
  await act(async () => waiting()[1]!.focus());
  await click(1, 0);
  assert.deepEqual([ended, document.activeElement?.getAttribute("aria-label")], [["DOG cancelled", "FOX cancelled"], "Take OWL out"]);
  settle();
  await click(0);
  assert.equal(waiting().length, 0, "a coin alone looks as it always did");
});

test("a click right after the waiting coins moved by themselves takes none out: another one may stand under the mouse", async (t) => {
  const { click, ended, fail, settle } = await gather(t, ["CAT", "DOG", "OWL", "FOX"]);
  settle();
  await fail("FOX");
  await click(0);
  assert.deepEqual(ended, ["FOX failed"], "CAT moved to where DOG stood");
  settle();
  const out = { id: -1, phase: "done", asks: false, walletName: null, coins: [{ id: -2, state: "bought", side: "buy", coin: "ANT", symbol: "ANT", amount: "2 SUI" }] } as const;
  const show = (round: typeof out | null) => act(async () => tradeRounds.setState((all) => new Map(all).set("0xme", { ...all.get("0xme")!, out: round }), true));
  await show(out);
  settle();
  await show(null);
  await click(0);
  assert.deepEqual(ended, ["FOX failed"], "the one before them went, and their words came");
  settle();
  await click(0);
  assert.deepEqual(ended, ["FOX failed", "CAT cancelled"]);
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

test("a click buys again while the buys before it are on their way, a sale waits for them, and Settings can prevent the second buy", async (t) => {
  t.after(() => setDevicePref("oneBuy", false));
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { mouse, notes, row, seen, sent, status, toggle } = await open(t);
  const cat = { side: "buy", coin: "cat", symbol: "CAT", wallet: "0xme", amount: "2 SUI" } as const;
  await toggle();
  now += SETTLE_MS;
  await seen();
  const click = (buttons = 1, button = 0) => act(async () => { mouse(row("cat"), "pointerdown", buttons, button); mouse(row("cat"), "pointerup", 0, button); });
  /** The note went, and the coin says again what is on its way. */
  const noteGone = async () => {
    await waitFor(() => /^(Still b|B)uying/.test(status() ?? ""), "the note to go");
    await seen();
  };
  const ends: ReturnType<typeof showTrade>[] = [];
  // In one go, with no pause for the coin to settle: as fast as a hand clicks.
  for (let count = 0; count < MOST_BUYS; count += 1) {
    await click();
    await act(async () => { ends.push(showTrade(cat)); });
  }
  assert.equal(sent.length, MOST_BUYS);
  assert.equal(status(), `Buying ${MOST_BUYS} × 2 SUI · CAT`);
  assert.equal(row("cat").getAttribute("data-buy-mode-coin"), "", "and that is the most");
  await click();
  assert.deepEqual([sent.length, notes.at(-1)], [MOST_BUYS, `${MOST_BUYS} buys on their way, wait for one · CAT`]);
  await noteGone();
  await act(async () => { for (const end of ends.slice(1)) end("confirmed"); });
  await click(2, 2);
  assert.equal(notes.at(-1), "Sell it after the buy · CAT");
  await noteGone();
  assert.equal(row("cat").getAttribute("data-buy-mode-coin"), "buys");

  await act(async () => setDevicePref("oneBuy", true));
  assert.equal(row("cat").getAttribute("data-buy-mode-coin"), "");
  now += SETTLE_MS;
  await click();
  assert.deepEqual([sent.length, notes.at(-1)], [MOST_BUYS, "Already buying, one click is enough · CAT"]);
  await noteGone();
  await act(async () => { ends[0]!("confirmed"); });
  assert.equal(status(), `Bought ${MOST_BUYS} × 2 SUI · CAT`);
  await click();
  assert.deepEqual([sent.length, notes.at(-1)], [MOST_BUYS, "Click again · CAT"], "what stood in the way just went, so it settles first");
  await waitFor(() => status()?.startsWith("Click again") === false, "the note to go");
  await seen();
  now += SETTLE_MS;
  await click();
  assert.equal(sent.length, MOST_BUYS + 1, "the next buy goes once the last one is done");
});

test("a trade shows on its coin from the click to the answer, and while it is a sale a click buys nothing", async (t) => {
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
  const is = () => face()?.getAttribute("data-is");
  assert.deepEqual([is(), face()?.textContent], ["wait", ""], "the light runs behind the coin's own figures");
  assert.equal(status(), "Buying 2 SUI · CAT");
  assert.equal(page.querySelector("[data-copy]")!.hasAttribute("inert"), false);
  now += SETTLE_MS;
  const click = () => act(async () => { mouse(row("cat"), "pointerdown", 1); mouse(row("cat"), "pointerup"); });
  await act(async () => { end = showTrade({ ...cat, side: "sell", amount: "25%" }); });
  await click();
  assert.deepEqual(sent, []);
  assert.equal(status(), "Buy it after the sale · CAT");
  await act(async () => { end("confirmed"); });
  await waitFor(() => is() === "done", "the answer in the place of the note");
  assert.equal(status(), "Sold 25% · CAT");
  await act(async () => { end = showTrade(cat); end("failed", "Price moved, nothing bought"); });
  assert.deepEqual([is(), face()?.textContent], ["failed", "CPrice moved, nothing bought"]);
  await seen();
  now += SETTLE_MS;
  await click();
  assert.deepEqual(sent, [], "a click on the reason only takes it away");
  assert.equal(face()?.textContent, "");
  await click();
  assert.deepEqual(sent, [], "and one made before the eye saw it go");
  await quiet();
  await act(async () => { end = showTrade(cat); end("unknown", "Couldn’t check the buy"); });
  assert.deepEqual([is(), face()?.textContent], ["note", "CCouldn’t check the buy"], "nobody saw it done or fail, so it says neither");
  // The reason goes by itself, right under the mouse.
  await act(async () => forgetTrades());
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
