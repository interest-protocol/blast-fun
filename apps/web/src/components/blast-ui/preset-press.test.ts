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
const point = (type: string, id: string, pointerId: number) => on(id).dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pointerId }));
const down = (id = "a", pointer = 1) => point("pointerdown", id, pointer);
const up = (id = "a", pointer = 1) => point("pointerup", id, pointer);
/** `null`: the browser names no pointer. */
const click = (pointerId: number | null = 1, id = "a") =>
  on(id).dispatchEvent(Object.assign(new window.MouseEvent("click", { bubbles: true, detail: 1 }), pointerId === null ? {} : { pointerId }));
const type = (kind: "keydown" | "keyup", key: string, repeat = false) => on("a").dispatchEvent(new window.KeyboardEvent(kind, { key, bubbles: true, repeat }));
/** A click no pointer made: a key's, in the turn of the key, or an assistive tool's. */
const plain = () => on("a").click();
const wait = (ms: number) => { now += ms; };

/** Every kind of click: `steps` makes it, with `change` where the amount can change. It buys after the changes in `buys`, else nothing. */
const ROWS: readonly Readonly<{ press: string; buys: readonly Change[]; times?: number; steps: (change: () => void) => void }>[] = [
  // The trader saw it: pressed on this button.
  { press: "seen, held", buys: ["unchanged", "changed back"], steps: (change) => { down(); change(); up(); click(); } },
  { press: "seen, held for long", buys: ["unchanged", "changed back"], steps: (change) => { down(); change(); wait(9_000); up(); click(); } },
  { press: "seen, its click late", buys: ["unchanged", "changed back"], steps: (change) => { down(); up(); change(); wait(9_000); click(); } },
  { press: "seen, its click late, after another press", buys: ["unchanged", "changed back"], steps: (change) => { down(); up(); change(); down("b", 2); up("b", 2); click(1); } },
  { press: "seen, the click names no pointer", buys: ["unchanged", "changed back"], steps: (change) => { down(); change(); up(); click(null); } },
  { press: "seen, the click names no pointer, after a tap beside it", buys: ["unchanged", "changed back"], steps: (change) => { down("blank", 1); up("blank", 1); down("a", 2); change(); up("a", 2); click(null); } },
  { press: "seen, the click names no pointer, before a tap beside it", buys: ["unchanged", "changed back"], steps: (change) => { down("a", 1); up("a", 1); change(); down("blank", 2); up("blank", 2); click(null); } },
  { press: "seen, Enter", buys: ALL.filter((change) => !change.startsWith("replaced")), steps: (change) => { change(); type("keydown", "Enter"); plain(); } },
  { press: "seen, Enter held", buys: ["unchanged", "changed back"], steps: (change) => { type("keydown", "Enter"); change(); type("keydown", "Enter", true); plain(); } },
  { press: "seen, space bar", buys: ["unchanged", "changed back"], steps: (change) => { type("keydown", " "); change(); type("keyup", " "); plain(); } },
  // A press after the change buys at once when it was the trader's own, and a second later when it was another tab's.
  { press: "seen, after the change", buys: ["unchanged", "changed", "changed back"], steps: (change) => { change(); wait(999); down(); up(); click(); } },
  { press: "seen, a second after the change", buys: ALL, steps: (change) => { change(); wait(1_000); down(); up(); click(); } },
  // An old press that never got its click holds up nothing.
  { press: "seen, a second after a tap that got no click", buys: ALL, steps: (change) => { down("blank", 1); up("blank", 1); change(); wait(1_000); down("a", 2); up("a", 2); click(null); } },
  // Another button, another coin, another pointer.
  { press: "seen, on another button", buys: [], steps: (change) => { down("b"); change(); up(); click(); } },
  { press: "seen, on another coin's button with the same name", buys: [], steps: (change) => { on("b").setAttribute("aria-label", "Quick buy of a"); down("b"); change(); up(); click(); on("b").setAttribute("aria-label", "Quick buy of b"); } },
  { press: "seen, the button became another coin's", buys: [], steps: (change) => { down(); change(); on("a").setAttribute("aria-label", "Quick buy of c"); up(); click(); on("a").setAttribute("aria-label", "Quick buy of a"); } },
  { press: "a click doesn't take another pointer's release", buys: [], steps: (change) => { change(); wait(1_000); down("a", 2); up("a", 2); click(1); } },
  { press: "a click without a pointer, when an old press may be its own", buys: ["unchanged", "changed back"], steps: (change) => { down("a", 1); up("a", 1); change(); down("a", 2); up("a", 2); click(null); } },
  { press: "two clicks without a pointer, an old press's and a new one's, whichever comes first", buys: ["unchanged", "changed back"], times: 2, steps: (change) => { down("a", 1); up("a", 1); change(); down("a", 2); up("a", 2); click(null); click(null); } },
  { press: "seen, a second after two such clicks", buys: ALL, steps: (change) => { down("b", 1); up("b", 1); change(); down("b", 2); up("b", 2); click(null, "b"); click(null, "b"); wait(1_000); bought = []; down("a", 3); up("a", 3); click(null); } },
  { press: "a canceled one", buys: [], steps: (change) => { down(); change(); point("pointercancel", "a", 1); click(); } },
  // Begun before the page watched: never, however often.
  { press: "begun too early", buys: [], steps: (change) => { change(); wait(1_000); up(); click(); wait(1_000); up("a", 2); click(2); wait(1_000); up("a", 3); click(3); } },
  { press: "begun too early, the click names no pointer", buys: [], steps: (change) => { change(); wait(1_000); up(); click(null); wait(1_000); up("a", 2); click(null); } },
  { press: "begun too early, space bar", buys: [], steps: (change) => { change(); wait(1_000); type("keyup", " "); plain(); wait(1_000); type("keyup", " "); plain(); } },
  { press: "begun too early, Enter", buys: [], steps: (change) => { change(); wait(1_000); type("keydown", "Enter", true); plain(); wait(1_000); type("keydown", "Enter", true); plain(); } },
  // An assistive tool that clicks as a pointer does, with no press: told once, then it buys.
  { press: "none, once", buys: [], steps: (change) => { change(); wait(1_000); click(); } },
  { press: "none, again too soon", buys: [], steps: (change) => { click(); change(); wait(999); click(); } },
  { press: "none, again a second later", buys: ["unchanged"], steps: (change) => { click(); change(); wait(1_000); click(); } },
  { press: "none, again a second later, no pointer named", buys: ["unchanged"], steps: (change) => { click(null); change(); wait(1_000); click(null); } },
  { press: "none, a third time after the change", buys: ALL, steps: (change) => { click(); change(); wait(500); click(); wait(1_000); click(); } },
  { press: "none, again on another button", buys: [], steps: (change) => { click(1, "b"); change(); wait(1_000); click(); } },
  // An assistive tool without a pointer: there was no press, so it buys what the button shows once that could be read.
  { press: "none, by a tool", buys: ["unchanged", "changed", "changed back"], steps: (change) => { change(); wait(999); plain(); } },
  { press: "none, by a tool, a second later", buys: ALL, steps: (change) => { change(); wait(1_000); plain(); } },
];

test("every kind of click buys only an amount its trader saw", async (t) => {
  t.mock.method(performance, "now", () => now);
  for (const { press, buys, times = 1, steps } of ROWS) for (const change of ALL) {
    now += 100_000;
    presetSpends("old");
    const stop = watchPresses();
    bought = [];
    steps(CHANGES[change]);
    assert.deepEqual(bought, buys.includes(change) ? Array(times).fill("a") : [], `press: ${press}; amount: ${change}`);
    stop();
    // A key's click comes in the turn of its key.
    await new Promise((done) => setTimeout(done));
  }
});

test("each release allows one click, so two presses never buy three times", (t) => {
  t.mock.method(performance, "now", () => now);
  const stop = watchPresses();
  bought = [];
  for (const pointer of [1, 2]) { down("a", pointer); up("a", pointer); }
  for (let clicks = 0; clicks < 3; clicks += 1) click(null);
  assert.equal(bought.length, 2);
  stop();
});
