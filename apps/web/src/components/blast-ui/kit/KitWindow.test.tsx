import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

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

test("no screen builds its own pair of a sheet and a dialog", () => {
  const src = new URL("../../../", import.meta.url).pathname;
  const files = globSync("**/*.tsx", { cwd: src, exclude: ["**/*.test.tsx"] }).filter(path => !path.endsWith("kit/KitWindow.tsx"));
  assert.ok(files.length > 500, "the scan reaches the app");
  assert.deepEqual(files.filter(path => {
    const source = readFileSync(src + path, "utf8");
    return /\bKitSheet(Popup|Header)\b/.test(source) && /\bKitDialog(Popup|Header)\b/.test(source);
  }), []);
});
