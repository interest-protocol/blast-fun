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

/** The narrowest rail is 264px, which holds a name and a figure of 34 letters together. */
test("a row is one line: no name and figure are too long to stand side by side", async (t) => {
  for (const story of ["limit-buy", "limit-sell", "limit-swap", "dca", "dca-sell"] as const) {
    const { container } = await show(t, story);
    for (const row of container.querySelectorAll("dl > div")) assert.ok(row.textContent!.length <= 34, `${story}: ${row.textContent}`);
  }
});

test("a DCA to another wallet leads to its address, and then names it in full among the rows", async (t) => {
  const { container, button, press } = await show(t, "dca-recipient");
  const field = container.querySelector<HTMLInputElement>("#story-order-recipient")!;
  assert.equal(button().textContent, "Enter a full Sui wallet address");
  await press();
  assert.equal(document.activeElement, field);
  const wallet = `0x${"ab".repeat(32)}`;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, wallet);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(container.querySelector("dl > [data-wide] dd")!.textContent, wallet);
  assert.equal(button().textContent, "Start DCA");
});
