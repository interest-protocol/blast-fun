import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { OrderRowView } from "./OrdersCard.tsx";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { OrdersCard } = await import("./OrdersCard.tsx");

const row = (id: number): OrderRowView => ({ id: String(id), side: "buy", verb: "Limit buy", title: "at $10K", status: "6d left", amount: "1 SUI", facts: [], refund: "1 SUI", name: "limit buy" });

test("a long list of orders shows three, and the rest on a press", async (t) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const show = (count: number) => act(async () => root.render(<OrdersCard rows={Array.from({ length: count }, (_, id) => row(id))} onCancel={async () => undefined} onNew={() => undefined} />));
  const all = () => [...container.querySelectorAll("button")].find((button) => /Show all|Show less/.test(button.textContent ?? ""));
  await show(3);
  assert.equal(all(), undefined, "three orders need no button");
  await show(12);
  assert.equal(container.querySelectorAll("li").length, 3);
  assert.equal(all()?.textContent, "Show all 12");
  await act(async () => all()!.click());
  assert.equal(container.querySelectorAll("li").length, 12);
});
