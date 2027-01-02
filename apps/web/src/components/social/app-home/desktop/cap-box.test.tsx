import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

// The popover portals into the Blast UI root, as in the app.
const dom = new JSDOM("<!doctype html><html><body><div data-blast-ui></div></body></html>", { url: "https://blast.test", pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, {
  window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  Node: window.Node, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopLane, LaneFiltersPopover } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx");
const { NO_CHOICE } = await import("../app-home-model.ts");
const { laneFilterOf, nextLaneChoice, popoverNames } = await import("./desktop-home-model.ts");

type Choice = typeof NO_CHOICE;
const saved: { choice: Choice } = { choice: NO_CHOICE };

/** The New lane with its Filters open, its choice held as the desktop Home holds it. */
function Lane() {
  const [choice, setChoice] = useState<Choice>(NO_CHOICE);
  const choose = (next: Choice) => {
    saved.choice = next;
    setChoice(next);
  };
  return (
    <DesktopLane empty="No new launches" lane="new" filters={<LaneFiltersPopover filter={laneFilterOf("new", choice)} lane="new" open place="lane"
      onFilterChange={(next, changed) => choose(nextLaneChoice("new", choice, next, changed))} onOpenChange={() => undefined} />}>
      {null}
    </DesktopLane>
  );
}

const box = () => window.document.querySelector<HTMLInputElement>('input[aria-label="Market cap at least, dollars"]')!;

/** One keystroke's worth of text in the box (or a paste, by `inputType`), as the browser reports it to React. */
async function key(text: string, inputType = "insertText") {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(box(), text);
    box().dispatchEvent(new window.InputEvent("input", { bubbles: true, inputType }));
  });
}

/** The same, with the character the key put in, as a browser reports it on an InputEvent. */
async function keyed(text: string, data: string) {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(box(), text);
    box().dispatchEvent(new window.InputEvent("input", { bubbles: true, inputType: "insertText", data }));
  });
}

test("a market cap box takes typing digit by digit and shows the filter once left", async () => {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  await act(async () => root.render(<Lane />));
  await act(async () => box().focus());

  // 1, 10, 100, 1000, 10004: the box keeps each as typed, where the filter alone would show "1K" and lose the next digit.
  for (const text of ["1", "10", "100", "1000", "10004"]) {
    await key(text);
    assert.equal(box().value, text);
  }
  assert.equal(saved.choice.rows.mcMin, "10004");

  // A decimal survives its dot.
  for (const text of ["1", "1.", "1.5", "1.5M"]) {
    await key(text);
    assert.equal(box().value, text);
  }
  assert.equal(saved.choice.rows.mcMin, "1500000");

  // Text that cannot become a bound is refused: the box and the bound stay.
  await key("1.5MK");
  assert.equal(box().value, "1.5M");
  assert.equal(saved.choice.rows.mcMin, "1500000");

  // Leaving the box shows the saved filter in short.
  await key("1000");
  assert.equal(box().value, "1000");
  await act(async () => box().blur());
  assert.equal(box().value, "1K");

  // A keystroke past eight characters is refused: the K stays and so does the bound.
  await act(async () => box().focus());
  await key("1000001K");
  await key("10000012K");
  assert.equal(box().value, "1000001K");
  await key("10000000");
  await key("100000000");
  assert.equal(box().value, "10000000", "a ninth digit is refused, not rewritten as 100M");
  await key("1000001K");
  assert.equal(saved.choice.rows.mcMin, "1000001000");

  // A stripped keystroke mid-text keeps the caret where it was.
  await key("1000");
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setValue.call(box(), "1x000");
    box().setSelectionRange(2, 2);
    box().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await new Promise((resolve) => window.requestAnimationFrame(resolve));
  assert.equal(box().value, "1000");
  assert.equal(box().selectionStart, 1);

  // A paste that reads but is longer than the box becomes its short text.
  await key("$1,000,000.00", "insertFromPaste");
  assert.equal(box().value, "1M");
  assert.equal(saved.choice.rows.mcMin, "1000000");
  // An IME's commit is typing: past the box it is refused, not rewritten as a paste would be.
  await key("1000000000", "insertFromComposition");
  assert.equal(box().value, "1M");
  assert.equal(saved.choice.rows.mcMin, "1000000");

  // A comma keypad's decimal mark is the decimal mark: "1,5M" is 1.5M, never 15M (#1033).
  await key("1");
  await keyed("1,", ",");
  assert.equal(box().value, "1.");
  await keyed("1.5", "5");
  await keyed("1.5M", "M");
  assert.equal(box().value, "1.5M");
  assert.equal(saved.choice.rows.mcMin, "1500000");

  // Reset clears the box and the filter.
  const reset = [...window.document.querySelectorAll("button")].find((button) => button.textContent === "Reset")!;
  await act(async () => reset.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
  assert.equal(box().value, "");
  assert.deepEqual(saved.choice.rows, {});
  await act(async () => root.unmount());
});

test("a filter the rows do not go by says so in the popover", async () => {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  await act(async () => root.render(<LaneFiltersPopover filter={{ liquidity: 1_000, age: 60, verified: true }} lane="new" notApplied={popoverNames(new Set(["liq", "mc", "known"]))}
    onFilterChange={() => undefined} onOpenChange={() => undefined} open place="tabs" />));
  const names = [...window.document.querySelectorAll('.k-flabel, .flt-t')].map((label) => label.textContent).filter((name) => /Launched|Market|Liquidity|Verified/.test(name!));
  assert.deepEqual(names.sort(), ["Launched within", "Liquidity, not applied", "Market cap, not applied", "Verified, not applied"]);
  await act(async () => root.unmount());
});
