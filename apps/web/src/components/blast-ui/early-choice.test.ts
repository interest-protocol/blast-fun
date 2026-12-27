import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";

import { EARLY_CHOICE_SCRIPT, takeEarlyChoice, takeEarlyKey } from "./early-choice.ts";

/** A page as the server sent it, with the inline script run and nothing listening yet. */
function page(t: TestContext) {
  const { window } = new JSDOM('<button role="tab" aria-selected="true">Launches</button><button role="tab" aria-selected="false" id="trending"><span>Trending</span></button><button role="radio" aria-checked="false" id="grid">Grid</button><button id="more" data-early-press>More</button><button id="buy">Buy</button>', { runScripts: "outside-only", url: "https://blast.test/" });
  window.eval(EARLY_CHOICE_SCRIPT);
  const before = globalThis.window;
  Object.assign(globalThis, { window });
  t.after(() => void Object.assign(globalThis, { window: before }));
  const at = (id: string) => window.document.getElementById(id)!;
  const taken: string[] = [];
  /** React runs the page: every choice gets its handler, then its ref. */
  const start = async () => {
    for (const choice of window.document.querySelectorAll<HTMLElement>('[role="tab"],[role="radio"],[data-early-press]')) {
      choice.addEventListener("click", () => taken.push(choice.id));
      takeEarlyChoice(choice);
    }
    await wait(5);
    return taken;
  };
  return { window, at, start };
}

test("a tab pressed before the page runs opens once it does, and only once", async (t) => {
  const { at, start } = page(t);
  at("trending").firstElementChild!.dispatchEvent(new (at("trending").ownerDocument.defaultView!.MouseEvent)("click", { bubbles: true }));
  assert.deepEqual(await start(), ["trending"]);
  assert.deepEqual(await start(), ["trending"], "a control that mounts again takes nothing");
});

test("a press the running page heard is not pressed again when the control's ref attaches again", async (t) => {
  const { at, start } = page(t);
  await start();
  at("trending").click();
  assert.deepEqual(await start(), ["trending"]);
});

test("the last press counts, and any other press or a key lets it go", async (t) => {
  const { at, start } = page(t);
  at("trending").click();
  at("grid").click();
  assert.deepEqual(await start(), ["grid"]);
});

test("a menu bar button pressed before the page runs is pressed once it does", async (t) => {
  const { at, start } = page(t);
  at("more").click();
  assert.deepEqual(await start(), ["more"]);
});

test("a press that itself makes the page run is heard once, so the menu it opened stays open", async (t) => {
  const { window, at, start } = page(t);
  let started: Promise<string[]> | undefined;
  window.document.addEventListener("click", () => { started ??= start(); }, { capture: true });
  at("more").click();
  assert.deepEqual(await started, ["more"]);
});

test("the last key waits for its shortcut once, and a press after it lets it go", (t) => {
  const { window } = page(t);
  const press = (key: string) => window.dispatchEvent(new window.KeyboardEvent("keydown", { key }));
  press("a");
  press("/");
  assert.equal(takeEarlyKey()?.key, "/");
  assert.equal(takeEarlyKey(), null);
  press("/");
  window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "/", repeat: true }));
  assert.equal(takeEarlyKey()?.repeat, false, "held down, it is still the first press");
  press("/");
  window.document.getElementById("grid")!.click();
  assert.equal(takeEarlyKey(), null, "a press without a pointer moves on too");
  press("/");
  window.dispatchEvent(new window.Event("pointerdown"));
  assert.equal(takeEarlyKey(), null);
});

for (const [what, then] of [
  ["a press on Buy", ({ at }: ReturnType<typeof page>) => at("buy").click()],
  ["a key", ({ window }: ReturnType<typeof page>) => window.dispatchEvent(new window.Event("keydown"))],
  ["a touch that starts a scroll", ({ window }: ReturnType<typeof page>) => window.dispatchEvent(new window.Event("pointerdown"))],
  ["a page that already answered", ({ at }: ReturnType<typeof page>) => at("trending").setAttribute("aria-selected", "true")],
] as const) test(`${what} after it means it is not pressed again`, async (t) => {
  const early = page(t);
  early.at("trending").click();
  then(early);
  assert.deepEqual(await early.start(), []);
});

for (const [what, then] of [
  ["sixteen seconds", ({ window }: ReturnType<typeof page>) => void Object.assign(window, { blastEarlyAt: performance.now() - 16_000 })],
  ["another browser tab", ({ window }: ReturnType<typeof page>) => window.document.dispatchEvent(new window.Event("visibilitychange"))],
  ["another page", ({ window }: ReturnType<typeof page>) => window.history.pushState(null, "", "/leaderboard")],
] as const) test(`${what} later, neither an early press nor an early key counts`, async (t) => {
  const early = page(t);
  early.at("more").click();
  then(early);
  assert.deepEqual(await early.start(), []);
  const { window } = page(t);
  window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "/" }));
  then({ ...early, window });
  assert.equal(takeEarlyKey(), null);
});

test("a button that is drawn anew as the page starts gets the press of the one it replaces, and no other does", async (t) => {
  const { window, at } = page(t);
  const taken: string[] = [];
  const draw = (name: string) => {
    const button = window.document.createElement("button");
    button.dataset.earlyPress = "";
    button.textContent = name;
    button.addEventListener("click", () => taken.push(name));
    window.document.body.append(button);
    takeEarlyChoice(button);
  };
  const first = at("more");
  first.click();
  takeEarlyChoice(first);
  first.remove();
  draw("Search");
  await wait(5);
  draw("More");
  await wait(5);
  assert.deepEqual(taken, ["More"]);
});
