import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

const { window, document } = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopSearch } = await import("./DesktopSearch.tsx");

test("Desktop search keeps a whole coin type, which runs past 64 characters", async (t) => {
  const coinType = `0x${"ab".repeat(32)}::long_module_name::LONG_COIN`;
  assert.ok(coinType.length > 64);
  const seen: string[] = [];
  function Search() {
    const [query, setQuery] = useState("");
    return <DesktopSearch hotkey="/" onOpenChange={() => {}} onQueryChange={(next) => { seen.push(next); setQuery(next); }} open query={query} />;
  }
  // Popups portal into the Blast UI root, as in the app shell.
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Search />));

  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search coins, people and theses"]');
  assert.ok(input);
  assert.ok(document.activeElement === input, "ready to type before the opening animation ends");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, coinType);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(seen.at(-1), coinType);
  assert.equal(input.value, coinType);
});
