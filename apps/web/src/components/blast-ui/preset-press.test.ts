import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { pressedForOldPreset, presetReplaced, presetSpends, watchPresses } = await import("./preset-press.ts");

/** What happens to the ⚡ preset between a press and its click. The last two are another tab's doing. */
const CHANGES = {
  unchanged: () => {},
  changed: () => presetSpends("new"),
  "changed back": () => { presetSpends("new"); presetSpends("old"); },
  replaced: () => presetReplaced("new"),
  "replaced back": () => { presetReplaced("new"); presetReplaced("old"); },
};
type Change = keyof typeof CHANGES;
const ALL = Object.keys(CHANGES) as Change[];

let now = 0;
let bought: string[] = [];
document.body.innerHTML = ["a", "b"].map((id) => `<button id="${id}" data-quick-buy="" aria-label="Quick buy of ${id}">Buy</button>`).join("") + "<button id=\"pay\">Currency</button><a id=\"link\">Link</a><p id=\"blank\"></p>";
for (const button of document.querySelectorAll("[data-quick-buy]")) button.addEventListener("click", () => { if (!pressedForOldPreset()) bought.push(button.id); });
const on = (id: string) => document.getElementById(id)!;
/** What browsers say of the pointer that clicked: its number and kind, on an iPhone always the mouse's, or nothing. */
const BROWSERS = {
  "says which": (pointerId: number) => ({ pointerId, pointerType: "touch" }),
  iPhone: () => ({ pointerId: 1, pointerType: "mouse" }),
  "says nothing": () => ({}),
};
type Browser = keyof typeof BROWSERS;
let browser: Browser = "says which";
const point = (type: string, id: string, pointerId: number, button = 0) => on(id).dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pointerId, button }));
const down = (id = "a", pointer = 1) => point("pointerdown", id, pointer);
const up = (id = "a", pointer = 1) => point("pointerup", id, pointer);
const click = (pointerId = 1, id = "a") =>
  on(id).dispatchEvent(Object.assign(new window.MouseEvent("click", { bubbles: true, detail: 1 }), BROWSERS[browser](pointerId)));
const tap = (id = "a", pointer = 1) => { down(id, pointer); up(id, pointer); };
/** The same button gets another coin. */
const coin = (name: string) => on("a").setAttribute("aria-label", `Quick buy of ${name}`);
const type = (kind: "keydown" | "keyup", key: string, repeat = false, id = "a") => on(id).dispatchEvent(new window.KeyboardEvent(kind, { key, bubbles: true, repeat }));
/** A click no pointer made: a key's, in the turn of the key, or an assistive tool's. */
const plain = () => on("a").click();
const wait = (ms: number) => { now += ms; };

const NOT_TABS: readonly Change[] = ["unchanged", "changed", "changed back"];

/** Every kind of click: `steps` makes it, with `change` where the amount can change. It buys after the changes in `buys`, `times` times, else `otherwise` times, and `replaced` times when another tab did it. */
const ROWS: readonly Readonly<{
  press: string; buys: readonly Change[]; times?: number; otherwise?: number; replaced?: number; steps: (change: () => void) => void;
}>[] = [
  // A tap on this button, begun before the change.
  { press: "held", buys: ["unchanged"], steps: (change) => { down(); change(); up(); click(); } },
  { press: "held for long", buys: ["unchanged"], steps: (change) => { down(); change(); wait(9_000); up(); click(); } },
  { press: "its click late", buys: ["unchanged"], steps: (change) => { tap(); change(); wait(9_000); click(); } },
  { press: "its click late, after a tap on another", buys: ["unchanged"], steps: (change) => { tap(); change(); tap("b", 2); click(1); } },
  { press: "after a tap beside it", buys: ["unchanged"], steps: (change) => { tap("blank", 1); down("a", 2); change(); up("a", 2); click(2); } },
  { press: "before a tap beside it", buys: ["unchanged"], steps: (change) => { tap("a", 1); change(); tap("blank", 2); click(1); } },
  { press: "Enter", buys: NOT_TABS, steps: (change) => { change(); type("keydown", "Enter"); plain(); } },
  { press: "Enter held", buys: ["unchanged"], steps: (change) => { type("keydown", "Enter"); change(); type("keydown", "Enter", true); plain(); } },
  { press: "space bar", buys: ["unchanged"], steps: (change) => { type("keydown", " "); change(); type("keyup", " "); plain(); } },
  { press: "space bar, down on another button", buys: [], steps: (change) => { type("keydown", " ", false, "b"); change(); type("keyup", " "); plain(); } },
  // A press after the change buys at once when it was the trader's own, and a second later when it was another tab's.
  { press: "after the change", buys: NOT_TABS, steps: (change) => { change(); wait(999); tap(); click(); } },
  { press: "a second after the change", buys: ALL, steps: (change) => { change(); wait(1_000); tap(); click(); } },
  { press: "right after the tap that made the change", buys: NOT_TABS, steps: (change) => { tap("pay", 1); change(); click(1, "pay"); wait(100); tap("a", 2); click(2); } },
  { press: "right after a tap on another control that got no click", buys: NOT_TABS, steps: (change) => { tap("pay", 1); tap("blank", 1); change(); wait(100); tap("a", 2); click(2); } },
  { press: "right after a Buy and a change", buys: NOT_TABS, times: 2, otherwise: 1, steps: (change) => { tap("a", 1); click(1); change(); wait(100); tap("a", 2); click(2); } },
  { press: "right after a click that was refused", buys: NOT_TABS, times: 1, steps: (change) => { presetSpends("older"); down(); presetSpends("old"); up(); click(); change(); tap("a", 2); click(2); } },
  // Another button, another coin, no whole tap.
  { press: "begun on another button", buys: [], steps: (change) => { down("b"); change(); up(); click(); } },
  { press: "begun on another button, twice", buys: [], steps: (change) => { down("b"); up(); click(); change(); wait(1_000); down("b"); up(); click(); } },
  { press: "begun on another coin's button with the same name", buys: [], steps: (change) => { on("b").setAttribute("aria-label", "Quick buy of a"); down("b"); change(); up(); click(); on("b").setAttribute("aria-label", "Quick buy of b"); } },
  { press: "the button became another coin's", buys: [], steps: (change) => { down(); change(); coin("c"); up(); click(); coin("a"); } },
  { press: "its click on another coin that took its place", buys: [], steps: (change) => { tap("b"); change(); click(); wait(1_000); tap("b"); click(); } },
  { press: "two on links, their clicks here", buys: [], steps: (change) => { change(); for (const at of ["link", "blank"]) { tap(at); click(); wait(1_000); } } },
  { press: "two on links, their clicks here later", buys: [], steps: (change) => { tap("link"); tap("link", 2); change(); wait(9_000); click(); wait(1_000); click(2); } },
  { press: "on links, clicked there", buys: [], steps: (change) => { tap("link"); click(1, "link"); change(); wait(1_000); click(); } },
  { press: "let go beside it", buys: [], steps: (change) => { down(); change(); up("blank"); click(1, "blank"); } },
  { press: "a canceled one", buys: [], steps: (change) => { down(); change(); point("pointercancel", "a", 1); up(); click(); } },
  { press: "the mouse's right button", buys: [], steps: (change) => { change(); wait(1_000); point("pointerdown", "a", 1, 2); point("pointerup", "a", 1, 2); click(); } },
  // A drag that ends here costs the tap right after it nothing, and is no tap itself.
  { press: "right after a drag from another Buy", buys: NOT_TABS, steps: (change) => { down("b"); up(); change(); wait(100); tap("a", 2); click(2); } },
  { press: "right after a drag from a link", buys: NOT_TABS, steps: (change) => { down("link"); up(); click(1, "blank"); change(); wait(100); tap("a", 2); click(2); } },
  { press: "right after a drag from nothing, and its click too", buys: NOT_TABS, steps: (change) => { down("blank"); up(); change(); wait(100); tap("a", 2); click(2); click(1); } },
  // Several taps, clicks in any order: an older one costs one click, and there are never more buys than taps on what is shown.
  { press: "an old tap and a new one", buys: ["unchanged"], times: 2, otherwise: 1, replaced: 0, steps: (change) => { tap("a", 1); change(); wait(999); tap("a", 2); click(1); click(2); } },
  { press: "the same, clicks the other way round", buys: ["unchanged"], times: 2, otherwise: 1, replaced: 0, steps: (change) => { tap("a", 1); change(); wait(999); tap("a", 2); click(2); click(1); } },
  { press: "the same pointer twice", buys: ["unchanged"], times: 2, otherwise: 1, replaced: 0, steps: (change) => { tap("a", 1); change(); tap("a", 1); click(1); click(1); } },
  { press: "an old tap without a click, and a new one", buys: ["unchanged"], steps: (change) => { tap("a", 1); change(); tap("a", 2); click(2); } },
  { press: "an old tap on another coin, its click here", buys: ["unchanged"], steps: (change) => { tap("b", 1); change(); tap("a", 2); click(1); } },
  { press: "two coins, one click for the other", buys: ["unchanged"], steps: (change) => { tap("a", 1); tap("b", 2); change(); click(2); click(1); } },
  { press: "the button became another coin's between two taps", buys: ALL, replaced: 0, steps: (change) => { change(); wait(1_000); tap("a", 1); coin("c"); tap("a", 1); click(1); click(1); coin("a"); } },
  { press: "an old press let go after a new tap", buys: ["unchanged"], times: 2, otherwise: 1, replaced: 0, steps: (change) => { down("a", 1); change(); tap("a", 2); click(); wait(900); up("a", 1); click(); } },
  { press: "two old taps, their clicks late, after a tap elsewhere", buys: [], steps: (change) => { tap("a", 1); tap("a", 2); change(); wait(1_000); tap("blank", 3); click(1); wait(1_000); click(2); } },
  { press: "a click with no press before the tap's own", buys: ["unchanged"], steps: (change) => { tap("a", 2); change(); click(9); click(2); } },
  { press: "a click with no press on another control", buys: ["unchanged"], steps: (change) => { tap("a", 2); click(9, "pay"); change(); click(2); } },
  { press: "one begun too early and a new one", buys: ALL, steps: (change) => { change(); wait(1_000); up("a", 1); tap("a", 2); click(); click(); } },
  { press: "one begun too early and a new one, one click", buys: [], steps: (change) => { change(); wait(1_000); up("a", 1); tap("a", 2); click(); } },
  // The limit in the PR: the browser drops the new tap's click, and the old one's comes more than a second late. It buys once, what the tapped button shows.
  { press: "a click over a second late after a new tap", buys: ["unchanged"], otherwise: 1, steps: (change) => { tap("a", 1); change(); wait(1_000); tap("a", 2); click(1); } },
  // Quick taps on one amount all buy.
  { press: "ten quick taps after the change", buys: ALL, times: 10, steps: (change) => { change(); wait(1_000); for (let count = 1; count <= 10; count += 1) { tap("a", count); click(); wait(120); } } },
  { press: "ten quick taps, clicks one behind", buys: ALL, times: 10, steps: (change) => { change(); wait(1_000); tap(); for (let count = 1; count <= 9; count += 1) { wait(120); tap(); click(); } click(); } },
  // Begun before the page watched: never, however often.
  { press: "begun too early", buys: [], steps: (change) => { change(); wait(1_000); up(); click(); wait(1_000); up("a", 2); click(2); wait(1_000); up("a", 3); click(3); } },
  { press: "begun too early, space bar", buys: [], steps: (change) => { change(); wait(1_000); type("keyup", " "); plain(); wait(1_000); type("keyup", " "); plain(); } },
  { press: "begun too early, Enter", buys: [], steps: (change) => { change(); wait(1_000); type("keydown", "Enter", true); plain(); wait(1_000); type("keydown", "Enter", true); plain(); } },
  // An assistive tool that clicks as a pointer does, with no press: told once, then it buys.
  { press: "none, once", buys: [], steps: (change) => { change(); wait(1_000); click(); } },
  { press: "none, again too soon", buys: [], steps: (change) => { click(); change(); wait(999); click(); } },
  { press: "none, again a second later", buys: ["unchanged"], steps: (change) => { click(); change(); wait(1_000); click(); } },
  { press: "none, again a second later, after a tap that had its click", buys: ["unchanged"], steps: (change) => { tap("pay"); click(1, "pay"); click(); change(); wait(1_000); click(); } },
  { press: "none, again a second later, after a tap on a link", buys: ["unchanged"], steps: (change) => { tap("link"); click(1, "link"); click(); change(); wait(1_000); click(); } },
  { press: "none, again a second later, a minute after taps on nothing", buys: ["unchanged"], steps: (change) => { tap("blank"); tap("blank"); wait(60_000); click(); change(); wait(1_000); click(); } },
  { press: "none, after two taps on nothing and a minute, one more", buys: ["unchanged"], steps: (change) => { tap("blank"); tap("blank"); wait(60_000); tap("blank"); click(); wait(1_000); click(); change(); wait(1_000); click(); } },
  { press: "none, a third time after the change", buys: ALL, steps: (change) => { click(); change(); wait(500); click(); wait(1_000); click(); } },
  { press: "none, again on another button", buys: [], steps: (change) => { click(1, "b"); change(); wait(1_000); click(); } },
  // An assistive tool without a pointer: there was no press, so it buys what the button shows once that could be read.
  { press: "none, by a tool", buys: NOT_TABS, steps: (change) => { change(); wait(999); plain(); } },
  { press: "none, by a tool, a second later", buys: ALL, steps: (change) => { change(); wait(1_000); plain(); } },
  { press: "none, by a tool, and it uses up no tap", buys: NOT_TABS, times: 2, steps: (change) => { change(); tap(); plain(); click(); } },
];

test("every kind of click buys only an amount its trader saw", async (t) => {
  t.mock.method(performance, "now", () => now);
  t.after(() => { browser = "says which"; });
  for (const { press, buys, times = 1, otherwise = 0, replaced = otherwise, steps } of ROWS) for (browser of Object.keys(BROWSERS) as Browser[]) for (const change of ALL) {
    now += 100_000;
    presetSpends("old");
    const stop = watchPresses();
    bought = [];
    steps(CHANGES[change]);
    assert.deepEqual(bought, Array(buys.includes(change) ? times : change.startsWith("replaced") ? replaced : otherwise).fill("a"), `press: ${press}; amount: ${change}; browser: ${browser}`);
    stop();
    // A key's click comes in the turn of its key.
    await new Promise((done) => setTimeout(done));
  }
});

test("each release allows one click, so two presses never buy three times", (t) => {
  t.mock.method(performance, "now", () => now);
  t.after(() => { browser = "says which"; });
  for (browser of Object.keys(BROWSERS) as Browser[]) {
    now += 100_000;
    const stop = watchPresses();
    bought = [];
    for (const pointer of [1, 2]) tap("a", pointer);
    for (const pointer of [1, 2, 3]) click(pointer);
    assert.equal(bought.length, 2, browser);
    stop();
  }
});

/** Always the same random order. */
let seed = 7;
const pick = <Of,>(of: readonly Of[]) => of[(seed = seed * 48_271 % 2_147_483_647) % of.length]!;

/** Taps on Buy "a" and "b" since what they buy last changed, counted apart from the code under test. */
function tapCounter() {
  const began = new Map<number, string>();
  const taps: Record<string, number> = { a: 0, b: 0, pay: 0 };
  return {
    taps,
    down(id: string, pointer: number) { down(id, pointer); began.set(pointer, id); },
    up(id: string, pointer: number) {
      if (began.get(pointer) === id && id in taps) taps[id]! += 1;
      began.delete(pointer);
      up(id, pointer);
    },
    changed(id: string) {
      taps[id] = 0;
      for (const [pointer, on] of began) if (on === id) began.delete(pointer);
      bought = bought.filter((one) => one !== id);
    },
  };
}

/** One thing that happens. A release owes a click, which comes late, on another button, or never. */
function step(counter: ReturnType<typeof tapCounter>, clicks: number[], name: string): void {
  const [id, pointer] = [pick(["a", "a", "b", "pay", "link"]), pick([1, 2, 3])];
  const release = () => { counter.up(id, pointer); clicks.push(pointer); };
  pick([
    () => { counter.down(id, pointer); release(); },
    () => { counter.down(id, pointer); release(); },
    () => counter.down(id, pointer),
    release,
    () => { presetSpends(name); counter.changed("a"); counter.changed("b"); },
    () => { coin(name); counter.changed("a"); },
    () => wait(pick([10, 300, 1_000, 5_000])),
  ])();
}

test("in any order, a button never buys more often than it was tapped since its last change", (t) => {
  t.mock.method(performance, "now", () => now);
  t.after(() => { browser = "says which"; coin("a"); });
  let buys = 0;
  for (let round = 0; round < 3_000; round += 1) {
    now += 100_000;
    browser = pick(Object.keys(BROWSERS) as Browser[]);
    const stop = watchPresses();
    const counter = tapCounter();
    const clicks: number[] = [];
    bought = [];
    for (let count = 0; count < 20; count += 1) {
      step(counter, clicks, `${round} ${count}`);
      const before = bought.length;
      if (clicks.length > 0 && pick([true, false])) click(clicks.splice(clicks.indexOf(pick(clicks)), 1)[0], pick(["a", "a", "b", "pay", "link"]));
      buys += bought.length - before;
      for (const id of ["a", "b"]) assert.ok(bought.filter((one) => one === id).length <= counter.taps[id]!, `round ${round}, step ${count}: more buys than taps on ${id}`);
    }
    stop();
  }
  assert.ok(buys > 1_000, `and they do buy (${buys})`);
});
