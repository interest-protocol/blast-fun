import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { OrderTicketExample } = await import("./OrderTicket.example.client.tsx");

type Story = Parameters<typeof OrderTicketExample>[0]["story"];

async function show(t: test.TestContext, story: Story) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<OrderTicketExample story={story} />));
  const button = () => container.querySelector<HTMLButtonElement>("button[data-trade]")!;
  return { container, button, press: () => act(async () => button().click()) };
}

test("the button itself says why the order cannot go, and a press leads to that field", async (t) => {
  const { container, button, press } = await show(t, "empty");
  assert.equal(button().textContent, "Enter an amount");
  assert.equal(container.querySelector(`p[id], [id$="-why"]`), null, "no line of small print beside it");
  await press();
  assert.equal(document.activeElement?.id, "story-order-amount");
});

test("one press fills in the $5 minimum, and only then is the order there to place", async (t) => {
  const { container, button, press } = await show(t, "problem");
  assert.equal(button().textContent, "Use 9.02\u00a0SUI ($5 minimum)");
  await press();
  assert.equal(container.querySelector<HTMLInputElement>("#story-order-amount")!.value, "9.02");
  assert.equal(button().textContent, "Place limit buy");
});

test("a reason about a closed option opens it and takes the trader there", async (t) => {
  const { container, button, press } = await show(t, "dca-recipient");
  const field = () => container.querySelector<HTMLInputElement>("#story-order-recipient")!;
  assert.equal(button().textContent, "Enter a full Sui wallet address");
  assert.ok(field().closest("[inert]"), "More options start closed");
  await press();
  assert.equal(document.activeElement, field());
});
