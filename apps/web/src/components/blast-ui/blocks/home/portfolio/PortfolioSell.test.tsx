import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PortfolioSell } = await import("./PortfolioSell.tsx");

/** The menu opens on Enter and gives its first row, 25%, the focus while that key is still down. */
test("the key that opened Sell sells nothing until it is let go and pressed again", async (t) => {
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-blast-ui", "");
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const sold: number[] = [];
  await act(async () => root.render(<PortfolioSell name="NOVA" onSell={(pct) => sold.push(pct)} />));
  const trigger = page.querySelector("button")!;
  const down = (key: string, repeat: boolean) => act(async () => { document.activeElement!.dispatchEvent(testEvent("keydown", { key, repeat })); });
  for (const key of ["Enter", " "]) {
    await act(async () => trigger.click());
    await waitFor(() => /25%/.test(document.activeElement?.textContent ?? ""), "the first row has the focus");
    await down(key, true);
    assert.deepEqual(sold, [], `held ${key}`);
    await down(key, false);
    assert.deepEqual(sold.splice(0), [25], `pressed again: ${key}`);
    await waitFor(() => trigger.getAttribute("aria-expanded") === "false", "the menu closes");
  }
});
