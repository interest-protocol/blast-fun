import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient } = await import("@tanstack/react-query");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { CoinHome } = await import("./CoinHome.tsx");
const { HOME_DEFAULT_FEED } = await import("./home-state.ts");
const { HOME_SECTIONS_DEFAULT } = await import("./home-sections.ts");

test("a phone's Customize Home stays open while every section is hidden and one comes back", async (t) => {
  t.mock.method(window, "matchMedia", (query: string) => ({ matches: query === "(max-width: 760px)", media: query, addEventListener() {}, removeEventListener() {} }));
  // Every read stays pending: only the menu is under test.
  t.mock.method(window, "fetch", () => new Promise<Response>(() => {}));
  const container = document.createElement("div"); container.dataset.blastUi = ""; document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient();
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  await act(async () => root.render(
    <QueryProvider client={client}>
      <CoinHome initial={null} initialRows={10} initialState={HOME_DEFAULT_FEED} nowMs={Date.now()} posts={null} sections={HOME_SECTIONS_DEFAULT} traders={null} trading />
    </QueryProvider>,
  ));
  const trigger = () => document.querySelectorAll<HTMLButtonElement>("button").values().find((button) => button.textContent === "Customize Home");
  await act(async () => trigger()!.click());
  const boxes = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="checkbox"], [role="dialog"] input[type="checkbox"]')];
  await waitFor(() => boxes().length === 3 || null, "the Sections menu");
  const menuOpen = () => document.querySelector('[role="dialog"]') !== null;
  for (let i = 0; i < 3; i += 1) {
    const ticked = boxes().find((box) => box.getAttribute("aria-checked") === "true" || (box as HTMLInputElement).checked === true)!;
    await act(async () => ticked.click());
    assert.ok(menuOpen(), `the menu stays open after hiding section ${i + 1}`);
  }
  assert.equal(document.querySelectorAll(`#${CSS.escape(trigger()!.id)}`).length, 1, "one Customize Home");
  await act(async () => boxes()[0]!.click());
  assert.ok(menuOpen(), "the menu stays open after a section comes back");
  assert.equal(document.activeElement?.closest('[role="dialog"]') !== null || document.activeElement === trigger(), true, "focus stays with the menu");
});
