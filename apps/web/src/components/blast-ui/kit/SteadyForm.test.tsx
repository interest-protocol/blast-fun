import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SteadyForm } = await import("./SteadyForm.tsx");

test("a window on its way out keeps the button it had and takes no second press", async (t) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  const draw = (active: boolean, label: string) => act(async () => root.render(<SteadyForm active={active}><button>{label}</button></SteadyForm>));
  await draw(true, "Buy allocation");
  await draw(true, "Buying…");
  assert.equal(container.textContent, "Buying…");
  await draw(false, "Not enough SUI");
  assert.equal(container.textContent, "Buying…", "the spent balance is not a refusal");
  assert.equal(container.firstElementChild!.hasAttribute("inert"), true);
  await draw(true, "Buy allocation");
  assert.equal(container.textContent, "Buy allocation", "opened again, it is live");
});
