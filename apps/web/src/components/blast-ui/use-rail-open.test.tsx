import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createPortal } = await import("react-dom");
const { RAIL_HOVER_INTENT_MS, useRailOpen } = await import("./use-rail-open.ts");

function Rail({ menu = false }: Readonly<{ menu?: boolean }>) {
  return (
    <>
      <nav {...useRailOpen()}>
        <a href="#home">Home</a>
        <button type="button">Swap</button>
        {/* A menu's popup renders outside the rail but bubbles its keys through React. */}
        <button aria-expanded={menu} aria-haspopup="menu" type="button">More</button>
        {createPortal(<button id="menu-row" type="button">Docs</button>, document.body)}
      </nav>
      <button type="button">Page</button>
    </>
  );
}

/** React builds pointerenter and pointerleave from the `pointerout` of the element the pointer leaves. */
function move(from: Element, to: Element, pointerType = "mouse") {
  const event = new window.MouseEvent("pointerout", { bubbles: true, relatedTarget: to });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  from.dispatchEvent(event);
}


test("a resting mouse opens the rail after the intent delay, a sweep does not, and leaving closes it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;

  await act(async () => move(page, nav));
  await act(async () => move(nav, page));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, undefined, "a sweep across the edge does not flash it open");

  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS - 1));
  assert.equal(nav.dataset.open, undefined, "not before the delay");
  await act(async () => t.mock.timers.tick(1));
  assert.equal(nav.dataset.open, "true");

  await act(async () => move(nav, page));
  assert.equal(nav.dataset.open, undefined);

  await act(async () => move(page, nav, "touch"));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, undefined, "a touch never opens it");
});

test("Escape closes the open rail", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;
  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, "true");
  await act(async () => nav.querySelector("a")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  assert.equal(nav.dataset.open, undefined);
});

test("keyboard focus opens it; focus a mouse press handed to a dialog does not; Escape in a portaled menu leaves it alone", async (t) => {
  // jsdom has no focus-visible heuristics: keyboard focus is what this test says it is.
  let keyboard = true;
  const matches = window.Element.prototype.matches;
  t.mock.method(window.Element.prototype, "matches", function (this: Element, selector: string) {
    return selector === ":focus-visible" ? keyboard && document.activeElement === this : matches.call(this, selector);
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const swap = nav.querySelector("button")!;
  const page = container.querySelector("nav + button") as HTMLButtonElement;

  await act(async () => nav.querySelector("a")!.focus());
  assert.equal(nav.dataset.open, "true", "Tab into the rail opens it");
  await act(async () => root.render(<Rail menu />));
  await act(async () => document.getElementById("menu-row")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await act(async () => root.render(<Rail />));
  assert.equal(nav.dataset.open, "true", "Escape in the menu is the menu's");
  await act(async () => page.focus());
  assert.equal(nav.dataset.open, undefined, "focus leaving closes it");

  // A mouse presses Swap, its dialog takes focus, then Escape hands focus back with the last input a key.
  await act(async () => swap.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true })));
  await act(async () => swap.focus());
  await act(async () => page.focus());
  await act(async () => swap.focus());
  assert.equal(nav.dataset.open, undefined, "focus returning from a dialog does not open the rail");
  keyboard = false;
});

test("a rail that vanished under the mouse closes on the next pointer elsewhere", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;
  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  assert.equal(nav.dataset.open, "true");
  const over = new window.MouseEvent("pointerover", { bubbles: true });
  Object.defineProperty(over, "pointerType", { value: "mouse" });
  await act(async () => page.dispatchEvent(over));
  assert.equal(nav.dataset.open, undefined);
});

test("a pointer over the open More menu's portaled popup keeps the hover, so closing the menu over the rail leaves it open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button")!;
  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  await act(async () => root.render(<Rail menu />));
  const over = new window.MouseEvent("pointerover", { bubbles: true });
  Object.defineProperty(over, "pointerType", { value: "mouse" });
  await act(async () => document.getElementById("menu-row")!.dispatchEvent(over));
  await act(async () => root.render(<Rail />));
  assert.equal(nav.dataset.open, "true");
});

test("an open More menu holds the rail open without CSS :has(), and Escape from the page closes a hover-opened rail", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Rail menu />));
  const nav = container.querySelector("nav")!;
  const page = container.querySelector("nav + button") as HTMLButtonElement;
  assert.equal(nav.dataset.open, "true", "the menu alone keeps it open");
  await act(async () => root.render(<Rail />));
  assert.equal(nav.dataset.open, undefined);

  await act(async () => move(page, nav));
  await act(async () => t.mock.timers.tick(RAIL_HOVER_INTENT_MS));
  page.focus();
  await act(async () => page.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  assert.equal(nav.dataset.open, undefined, "Escape with focus on the page closes it");
});
