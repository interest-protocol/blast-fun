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
document.body.innerHTML = ["a", "b"].map((id) => `<button id="${id}" data-quick-buy="" aria-label="Quick buy of ${id}">Buy</button>`).join("") + "<p id=\"blank\"></p>";
for (const button of document.querySelectorAll("button")) button.addEventListener("click", () => { if (!pressedForOldPreset()) bought.push(button.id); });
const on = (id: string) => document.getElementById(id)!;
/** What browsers say of the pointer that clicked: its number and kind, on an iPhone always the mouse's, or nothing. */
const BROWSERS = {
  "says which": (pointerId: number) => ({ pointerId, pointerType: "touch" }),
  iPhone: () => ({ pointerId: 1, pointerType: "mouse" }),
  "says nothing": () => ({}),
};
type Browser = keyof typeof BROWSERS;
let browser: Browser = "says which";
const point = (type: string, id: string, pointerId: number) => on(id).dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pointerId }));
const down = (id = "a", pointer = 1) => point("pointerdown", id, pointer);
const up = (id = "a", pointer = 1) => point("pointerup", id, pointer);
const click = (pointerId = 1, id = "a") =>
  on(id).dispatchEvent(Object.assign(new window.MouseEvent("click", { bubbles: true, detail: 1 }), BROWSERS[browser](pointerId)));
const tap = (id = "a", pointer = 1) => { down(id, pointer); up(id, pointer); };
/** The same button gets another coin. */
const coin = (name: string) => on("a").setAttribute("aria-label", `Quick buy of ${name}`);
const type = (kind: "keydown" | "keyup", key: string, repeat = false) => on("a").dispatchEvent(new window.KeyboardEvent(kind, { key, bubbles: true, repeat }));
/** A click no pointer made: a key's, in the turn of the key, or an assistive tool's. */
const plain = () => on("a").click();
const wait = (ms: number) => { now += ms; };

const OWN: readonly Change[] = ["unchanged", "changed back"];
const UNKNOWN: readonly Browser[] = ["iPhone", "says nothing"];

/** Every kind of click: `steps` makes it, with `change` where the amount can change. It buys after the changes in `buys`, `times` times, else `otherwise` times, and `replaced` times when another tab did it. */
const ROWS: readonly Readonly<{
  press: string; buys: readonly Change[]; times?: number; otherwise?: number; replaced?: number; browsers?: readonly Browser[]; steps: (change: () => void) => void;
}>[] = [
  // The trader saw it: pressed on this button.
  { press: "seen, held", buys: OWN, steps: (change) => { down(); change(); up(); click(); } },
  { press: "seen, held for long", buys: OWN, steps: (change) => { down(); change(); wait(9_000); up(); click(); } },
  { press: "seen, its click late", buys: OWN, steps: (change) => { tap(); change(); wait(9_000); click(); } },
  { press: "seen, its click late, after another press", buys: OWN, steps: (change) => { tap(); change(); tap("b", 2); click(1); } },
  { press: "seen, after a tap beside it", buys: OWN, steps: (change) => { tap("blank", 1); down("a", 2); change(); up("a", 2); click(2); } },
  { press: "seen, before a tap beside it", buys: OWN, steps: (change) => { tap("a", 1); change(); tap("blank", 2); click(1); } },
  { press: "seen, Enter", buys: ["unchanged", "changed", "changed back"], steps: (change) => { change(); type("keydown", "Enter"); plain(); } },
  { press: "seen, Enter held", buys: OWN, steps: (change) => { type("keydown", "Enter"); change(); type("keydown", "Enter", true); plain(); } },
  { press: "seen, space bar", buys: OWN, steps: (change) => { type("keydown", " "); change(); type("keyup", " "); plain(); } },
  // A press after the change buys at once when it was the trader's own, and a second later when it was another tab's.
  { press: "seen, after the change", buys: ["unchanged", "changed", "changed back"], steps: (change) => { change(); wait(999); tap(); click(); } },
  { press: "seen, a second after the change", buys: ALL, steps: (change) => { change(); wait(1_000); tap(); click(); } },
  { press: "seen, right after the tap that made the change", buys: ["unchanged", "changed", "changed back"], steps: (change) => { tap("b", 1); click(1, "b"); bought = []; change(); wait(100); tap("a", 2); click(2); } },
  // An old press that never got its click holds up nothing.
  { press: "seen, a second after a tap that got no click", buys: ALL, steps: (change) => { tap("blank", 1); change(); wait(1_000); tap("a", 2); click(2); } },
  // Another button, another coin, another pointer.
  { press: "seen, on another button", buys: [], steps: (change) => { down("b"); change(); up(); click(); } },
  { press: "seen, on another coin's button with the same name", buys: [], steps: (change) => { on("b").setAttribute("aria-label", "Quick buy of a"); down("b"); change(); up(); click(); on("b").setAttribute("aria-label", "Quick buy of b"); } },
  { press: "seen, the button became another coin's", buys: [], steps: (change) => { down(); change(); coin("c"); up(); click(); coin("a"); } },
  { press: "a canceled one", buys: [], steps: (change) => { down(); change(); point("pointercancel", "a", 1); click(); } },
  { press: "a click doesn't take another pointer's release", buys: [], browsers: ["says which"], steps: (change) => { change(); wait(1_000); tap("a", 2); click(1); } },
  { press: "an old press and a new one, each its own", buys: OWN, times: 2, otherwise: 1, replaced: 0, browsers: ["says which"], steps: (change) => { tap("a", 1); change(); wait(999); tap("a", 2); click(2); click(1); } },
  // The same pointer again before the click of its first press.
  { press: "an old press and a new one of the same pointer", buys: OWN, times: 2, steps: (change) => { tap("a", 1); change(); tap("a", 1); click(1); click(1); } },
  { press: "the same, the button became another coin's", buys: [], steps: (change) => { tap("a", 1); change(); coin("c"); tap("a", 1); click(1); click(1); coin("a"); } },
  // Nobody can say which press a click is of: none buys while one of them is old, whichever comes first.
  { press: "an old press and a new one", buys: OWN, times: 2, browsers: UNKNOWN, steps: (change) => { tap("a", 1); change(); tap("a", 2); click(); click(); } },
  { press: "an old press and a new one, the button became another coin's", buys: [], browsers: UNKNOWN, steps: (change) => { tap("a", 1); change(); coin("c"); tap("a", 2); click(); click(); coin("a"); } },
  { press: "an old press let go after a new one, then a third", buys: OWN, times: 2, browsers: UNKNOWN, steps: (change) => { down("a", 1); change(); tap("a", 2); wait(900); up("a", 1); click(); wait(200); tap("a", 3); click(); } },
  { press: "two old presses, one click, and a new one", buys: OWN, times: 2, browsers: UNKNOWN, steps: (change) => { tap("a", 1); wait(500); tap("a", 2); change(); click(); wait(600); tap("a", 3); click(); } },
  { press: "two presses, a click, and a new one before the other click", buys: OWN, times: 3, otherwise: 1, browsers: UNKNOWN, steps: (change) => { tap("a", 1); wait(800); tap("a", 2); wait(10); click(); change(); wait(200); tap("a", 3); wait(10); click(); click(); } },
  { press: "the same with the other coin", buys: [], otherwise: 1, browsers: UNKNOWN, steps: (change) => { tap("a", 1); wait(800); tap("a", 2); wait(10); click(); change(); coin("c"); wait(200); tap("a", 3); wait(10); click(); click(); coin("a"); } },
  { press: "one begun too early and a new one", buys: [], browsers: UNKNOWN, steps: (change) => { change(); wait(1_000); up("a", 1); tap("a", 2); click(); click(); } },
  { press: "a new press a second after such clicks", buys: ALL, browsers: UNKNOWN, steps: (change) => { tap("b", 1); change(); tap("b", 2); click(1, "b"); click(1, "b"); wait(1_000); bought = []; tap("a", 3); click(); } },
  // A tap every 300 ms after an old one that got no click: from 1,000 ms on they buy. After another tab's change the taps of the first second are old too.
  { press: "quick taps after an old one that got no click", buys: OWN, times: 10, otherwise: 7, replaced: 4, browsers: UNKNOWN, steps: (change) => { tap("blank", 9); change(); for (let count = 1; count <= 10; count += 1) { wait(300); tap("a", count); click(); } } },
  // Begun before the page watched: never, however often.
  { press: "begun too early", buys: [], steps: (change) => { change(); wait(1_000); up(); click(); wait(1_000); up("a", 2); click(2); wait(1_000); up("a", 3); click(3); } },
  { press: "begun too early, space bar", buys: [], steps: (change) => { change(); wait(1_000); type("keyup", " "); plain(); wait(1_000); type("keyup", " "); plain(); } },
  { press: "begun too early, Enter", buys: [], steps: (change) => { change(); wait(1_000); type("keydown", "Enter", true); plain(); wait(1_000); type("keydown", "Enter", true); plain(); } },
  // An assistive tool that clicks as a pointer does, with no press: told once, then it buys.
  { press: "none, once", buys: [], steps: (change) => { change(); wait(1_000); click(); } },
  { press: "none, again too soon", buys: [], steps: (change) => { click(); change(); wait(999); click(); } },
  { press: "none, again a second later", buys: ["unchanged"], steps: (change) => { click(); change(); wait(1_000); click(); } },
  { press: "none, a third time after the change", buys: ALL, steps: (change) => { click(); change(); wait(500); click(); wait(1_000); click(); } },
  { press: "none, again on another button", buys: [], steps: (change) => { click(1, "b"); change(); wait(1_000); click(); } },
  // An assistive tool without a pointer: there was no press, so it buys what the button shows once that could be read.
  { press: "none, by a tool", buys: ["unchanged", "changed", "changed back"], steps: (change) => { change(); wait(999); plain(); } },
  { press: "none, by a tool, a second later", buys: ALL, steps: (change) => { change(); wait(1_000); plain(); } },
];

test("every kind of click buys only an amount its trader saw", async (t) => {
  t.mock.method(performance, "now", () => now);
  t.after(() => { browser = "says which"; });
  for (const { press, buys, times = 1, otherwise = 0, replaced = otherwise, browsers = Object.keys(BROWSERS) as Browser[], steps } of ROWS) for (browser of browsers) for (const change of ALL) {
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
