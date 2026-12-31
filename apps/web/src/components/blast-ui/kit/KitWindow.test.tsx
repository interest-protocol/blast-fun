import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";
import type { ReactNode } from "react";

import { installTestDom, pageHeld, pageHolds, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
let phone = false;
const watching = new Set<() => void>();
const query = (media: string) => ({
  media,
  get matches() { return media.includes("max-width: 760px") && phone; },
  addEventListener: (_: string, listener: () => void) => { watching.add(listener); },
  removeEventListener: (_: string, listener: () => void) => { watching.delete(listener); },
});
Object.assign(window, { matchMedia: query });
Object.assign(globalThis, { matchMedia: query });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { KitWindow, KitWindowPopup } = await import("./KitWindow.tsx");
const { Sheet } = await import("../Sheet.tsx");
const { isTopSheet } = await import("../sheet-layers.ts");

const turn = (to: "phone" | "desktop") => act(async () => {
  phone = to === "phone";
  for (const listener of watching) listener();
});

async function open(t: test.TestContext, on: "phone" | "desktop", props: Partial<Parameters<typeof KitWindowPopup>[0]> = {}) {
  phone = on === "phone";
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  await act(async () => root.render(
    <KitWindow defaultOpen><KitWindowPopup title="Swap" {...props}><input aria-label="Amount" /></KitWindowPopup></KitWindow>,
  ));
  const popup = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  return {
    popup,
    /** The head from left to right, as it is read. */
    head: () => [...popup().querySelector(".k-head")!.querySelectorAll("button, h2")].map(part => part.getAttribute("aria-label") ?? part.textContent),
  };
}

test("a window is a sheet with its handle on a phone and a dialog on a desktop", async (t) => {
  const page = await open(t, "phone", { sub: "$0.004" });
  assert.ok(page.popup().matches(".k-sheet:not(.k-dialog)"));
  assert.ok(page.popup().querySelector(".k-grab"));
  assert.deepEqual(page.head(), ["Close", "Swap"]);
  assert.match(page.popup().textContent!, /\$0\.004/);
  await turn("desktop");
  assert.ok(page.popup().matches(".k-dialog:not(.k-sheet)"));
  assert.equal(page.popup().querySelector(".k-grab"), null);
  assert.deepEqual(page.head(), ["Swap", "Close"]);
  assert.match(page.popup().textContent!, /\$0\.004/);
});

test("turning the phone keeps the field, what was typed and the focus", async (t) => {
  const page = await open(t, "phone");
  const field = page.popup().querySelector("input")!;
  field.focus();
  field.value = "12.5";
  await turn("desktop");
  assert.equal(page.popup().querySelector("input"), field);
  assert.deepEqual([field.value, document.activeElement === field], ["12.5", true]);
});

for (const on of ["phone", "desktop"] as const) {
  test(`a step inside the window goes back one step and still closes, on a ${on}`, async (t) => {
    let back = 0;
    const page = await open(t, on, { onBack: () => { back += 1; } });
    assert.deepEqual(page.head(), ["Back", "Swap", "Close"]);
    await act(async () => page.popup().querySelector<HTMLButtonElement>('[aria-label="Back"]')!.click());
    assert.equal(back, 1);
    assert.ok(page.popup(), "the window stays open");
  });
}

/** A window over whatever the page has open already, in a tree of its own, as a message opens one. */
async function openOver(t: test.TestContext, under: (close: () => void) => ReactNode, onTop = true) {
  let lower = under;
  phone = true;
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const closed: string[] = [];
  const show = (open: boolean) => act(async () => root.render(<>
    {lower(() => { closed.push("under"); })}
    <KitWindow open={open} onOpenChange={(next) => { if (!next) { closed.push("over"); void show(false); } }}><KitWindowPopup onTop={onTop} title="Your thesis"><input /></KitWindowPopup></KitWindow>
  </>));
  await show(false);
  const below = document.querySelector<HTMLElement>('[role="dialog"]');
  await act(async () => below?.querySelector("input")?.focus());
  await show(true);
  const over = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
  return {
    below, over, closed, lower: (next: typeof under) => { lower = next; return show(true); }, leave: () => act(async () => root.unmount()), viewport: over.parentElement!, backdrop: [...document.querySelectorAll<HTMLElement>(".k-scrim.fixed")].at(-1)!,
    escape: (from: Element = document.activeElement!) => act(async () => { from.dispatchEvent(testEvent("keydown", { key: "Escape" })); }),
    height: (element: HTMLElement) => Number(getComputedStyle(element).zIndex),
    gone: () => waitFor(() => !over.isConnected, "the window to close"),
  };
}

function trade(open: boolean) {
  return function tradeSheet(close: () => void) {
    return <Sheet labelledBy="trade" onRequestClose={close} open={open}><h2 id="trade">Trade</h2></Sheet>;
  };
}

test("over an open trade sheet a window stands on top and closes alone", async (t) => {
  const { below, viewport, backdrop, closed, height, escape, gone } = await openOver(t, trade(true));
  assert.ok(height(viewport) > height(below!.parentElement!));
  assert.equal(height(backdrop), height(viewport));
  assert.ok(below!.hasAttribute("inert"));
  await escape();
  await gone();
  assert.deepEqual(closed, ["over"], "the sheet under it stays open");
  assert.ok(!below!.hasAttribute("inert"), "and answers again");
  assert.ok(pageHeld(), "with the page behind it still held");
});

test("the page is held until the window over a trade sheet is gone too, and then free", async (t) => {
  const { below, lower, escape, gone } = await openOver(t, trade(true));
  await lower(trade(false));
  await waitFor(() => !below!.isConnected, "the sheet under it to close first");
  assert.ok(pageHolds().window, "by the window itself");
  await escape();
  await gone();
  // Base UI lets the page go on a timer of its own.
  await waitFor(() => !pageHeld(), "the page to be free");

  const other = await openOver(t, trade(true));
  await other.leave();
  await waitFor(() => !pageHeld(), "the page to be free when it changes with both open");
});

test("a sheet over a window holds the page by itself when the window closes first", async (t) => {
  phone = true;
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const show = (swap: boolean, over: boolean) => act(async () => root.render(<>
    <KitWindow open={swap}><KitWindowPopup title="Swap"><input /></KitWindowPopup></KitWindow>
    {trade(over)(() => {})}
  </>));
  await show(true, false);
  await show(true, true);
  await waitFor(() => pageHolds().window && pageHolds().sheet, "both to hold the page");
  await show(false, true);
  await waitFor(() => !pageHolds().window, "the window to let go");
  assert.ok(pageHolds().sheet);
});

for (const from of ["typed in its field", "with the focus on the page"]) test(`over an open Swap a window dims it, and an Escape ${from} closes it alone`, async (t) => {
  const { below, over, viewport, backdrop, closed, height, escape, gone } = await openOver(t, (close) => <KitWindow open onOpenChange={close}><KitWindowPopup title="Swap"><input /></KitWindowPopup></KitWindow>);
  const swap = below!.parentElement!.style.zIndex;
  assert.equal(swap, "", "Swap keeps the kit's own place");
  assert.ok(height(viewport) >= 80 && height(backdrop) >= 80);
  // On the page: on a newer message, or gone with a field that went busy.
  const field = over.querySelector("input")!;
  await act(async () => field.focus());
  await escape(from === "typed in its field" ? field : document.body);
  await gone();
  assert.deepEqual(closed, ["over"], "Swap stays open");
  await waitFor(() => document.activeElement === below!.querySelector("input"), "the focus to be back in Swap");
});

test("any other window keeps its own place and is no part of the sheets' stack", async (t) => {
  const { below, viewport, backdrop, over, escape, gone } = await openOver(t, () => null, false);
  assert.ok(below === null);
  assert.deepEqual([viewport.style.zIndex, backdrop.style.zIndex, isTopSheet(over)], ["", "", false]);
  await escape();
  await gone();
});

test("no screen builds its own pair of a sheet and a dialog", () => {
  const src = new URL("../../../", import.meta.url).pathname;
  const files = globSync("**/*.tsx", { cwd: src, exclude: ["**/*.test.tsx"] }).filter(path => !path.endsWith("kit/KitWindow.tsx"));
  assert.ok(files.length > 500, "the scan reaches the app");
  assert.deepEqual(files.filter(path => {
    const source = readFileSync(src + path, "utf8");
    return /\bKitSheet(Popup|Header)\b/.test(source) && /\bKitDialog(Popup|Header)\b/.test(source);
  }), []);
});

/** On 2026-12-23 a phone on its side with the keyboard open left Search 0 px of results and Swap's coin picker 5 px. */
test("a window that holds its list still scrolls as one when the keyboard leaves no room for the list", () => {
  const short = (path: string, selector: string, prop: string) => {
    let found: string | undefined;
    postcss.parse(readFileSync(new URL(path, import.meta.url), "utf8")).walkAtRules("container", (room) => {
      if (room.params !== "(height < 24rem)") return;
      room.walkRules((rule) => { if (rule.selector.includes(selector)) rule.walkDecls(prop, ({ value }) => { found = value; }); });
    });
    return found;
  };
  assert.match(readFileSync(new URL("./KitSheet.module.css", import.meta.url), "utf8"), /\.viewport \{[^}]*container-type: size;/, "the room is measured above the keyboard");
  assert.equal(short("../blocks/home/desktop/DesktopSearch.module.css", ".searchDialog", "overflow-y"), "auto");
  assert.equal(short("../blocks/home/desktop/DesktopSearch.module.css", ".searchField", "position"), "sticky");
  assert.equal(short("../blocks/home/search/SearchPanel.module.css", ".results", "overflow"), "visible");
  assert.equal(short("../blocks/home/search/SearchPanel.module.css", ".results", "flex"), "none", "the results keep their own height");
  assert.equal(short("../blocks/home/swap/SwapDialog.module.css", ".dialog.picking", "overflow-y"), "auto");
  assert.equal(short("../blocks/home/swap/SwapDialog.module.css", ".pickList", "overflow"), "visible");
  assert.equal(short("../blocks/home/swap/SwapDialog.module.css", ".pickList", "flex"), "none", "the coins keep their own height");
});
