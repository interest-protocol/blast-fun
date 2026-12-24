import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent } from "../../../../../../test/fixtures/social/test-dom.ts";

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
  const frames = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  const down = async (key: string, repeat: boolean) => {
    await act(async () => { document.activeElement!.dispatchEvent(testEvent("keydown", { key, repeat })); });
    await frames();
  };
  for (const key of ["Enter", " "]) {
    await act(async () => { page.querySelector("button")!.click(); });
    await frames();
    assert.match(document.activeElement!.textContent ?? "", /25%/, "the first row has the focus");
    await down(key, true);
    assert.deepEqual(sold, [], `held ${key}`);
    await down(key, false);
    assert.deepEqual(sold.splice(0), [25], `pressed again: ${key}`);
  }
});
