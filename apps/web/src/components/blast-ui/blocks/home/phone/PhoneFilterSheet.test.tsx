import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

// The sheet portals into the Blast UI root (`usePortalContainer`), as in the app.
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
const { PhoneFilterSheet } = await import("./PhoneFilterSheet.tsx");
const { LANE_FILTERS } = await import("./home-filters.ts");

const hold = LANE_FILTERS.new.groups.find((group) => group.key === "hold")!;

/** The sheet over the New lane's Holders row, its value held as the screen holds it. */
function Sheet({ start }: Readonly<{ start: string }>) {
  const [value, setValue] = useState(start);
  return <PhoneFilterSheet onOpenChange={() => undefined} onRow={(_key, next) => setValue(next)} open rows={[{ ...hold, value }]} tabs={[]} />;
}

function chips(): { label: string; checked: boolean }[] {
  return [...window.document.querySelectorAll('[role="radio"]')].map((radio) => ({
    label: radio.textContent ?? "",
    checked: radio.getAttribute("aria-checked") === "true",
  }));
}

test("a holders value set on the desktop is the checked chip, and stays while another is picked", async () => {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  await act(async () => root.render(<Sheet start="25" />));
  assert.deepEqual(chips().map((chip) => chip.label), ["Any", "10+", "25+", "50+", "100+"]);
  assert.deepEqual(chips().filter((chip) => chip.checked).map((chip) => chip.label), ["25+"]);
  // Picking 50+ keeps 25+ in its place, so nothing slides under the finger.
  const fifty = [...window.document.querySelectorAll('[role="radio"]')].find((radio) => radio.textContent === "50+")!;
  await act(async () => fifty.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
  assert.deepEqual(chips().map((chip) => chip.label), ["Any", "10+", "25+", "50+", "100+"]);
  assert.deepEqual(chips().filter((chip) => chip.checked).map((chip) => chip.label), ["50+"]);
  await act(async () => root.unmount());
});

test("what the rows show stands under the filters: a press leaves a part out, and one more does the same in every list", async () => {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  const asked: unknown[] = [];
  const sheet = (hidden: readonly ("graph" | "links" | "details")[], onAll?: () => void) => <PhoneFilterSheet onOpenChange={() => undefined} open tabs={[]}
    parts={{ column: "new", hidden, onHidden: (next) => asked.push(next), onAll }} />;
  await act(async () => root.render(sheet(["graph", "links"], () => asked.push("all"))));
  const button = (name: string) => [...window.document.querySelectorAll("button")].find((one) => one.textContent === name)!;
  assert.deepEqual(["Graph", "Market cap", "Age and holders", "Copy and links"].map((name) => button(name).getAttribute("aria-pressed")), ["false", "true", "true", "false"]);
  await act(async () => button("Graph").click());
  await act(async () => button("Age and holders").click());
  await act(async () => button("Use for all lists").click());
  assert.deepEqual(asked, [["links"], ["graph", "links", "details"], "all"]);
  await act(async () => root.render(sheet(["graph"])));
  assert.equal(button("Use for all lists").getAttribute("aria-disabled"), "true", "every list has it already");
  await act(async () => root.unmount());
});

test("a filter the rows do not go by says so in its name", async () => {
  const mount = window.document.querySelector("[data-blast-ui]")!.appendChild(window.document.createElement("div"));
  const root = createRoot(mount);
  await act(async () => root.render(<PhoneFilterSheet marketCap={{ bounds: { mcMin: "5000" }, onChange: () => undefined }} notApplied={new Set(["mc", "hold", "known"])}
    onOpenChange={() => undefined} open rows={[{ ...hold, value: "50" }, { ...LANE_FILTERS.new.groups[0]!, value: "60" }]} tabs={[]} verified={{ on: true, onChange: () => undefined }} />));
  assert.deepEqual([...window.document.querySelectorAll('[role="radiogroup"]')].map((group) => group.getAttribute("aria-label")), ["Holders min, not applied", "Launched within"]);
  const text = window.document.querySelector('[role="dialog"]')!.textContent!;
  for (const name of ["Market cap, not applied", "Verified, not applied"]) assert.ok(text.includes(name), name);
  await act(async () => root.unmount());
});
