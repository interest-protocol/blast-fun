import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SwapDialog } = await import("./SwapDialog.tsx");
const { BUY_VIEW, SWAP_VIEWS } = await import("./example-swap.tsx");

const none = () => undefined;

/** The Swap window with its own slippage, off while the figure is not one it can use. */
function Swap({ initial }: Readonly<{ initial: string }>) {
  const [slippage, setSlippage] = useState(initial);
  const invalid = !(Number(slippage) >= 0.01 && Number(slippage) <= 5);
  return <SwapDialog onAmount={none} onBack={none} onChoose={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={none}
    onSlippage={setSlippage} open view={{ ...BUY_VIEW, slippage: { value: slippage, invalid, readOnly: false }, action: invalid ? SWAP_VIEWS.invalidSlippage.action : BUY_VIEW.action }} />;
}

async function swap(t: test.TestContext, initial: string) {
  const mount = document.createElement("div");
  mount.dataset.blastUi = "";
  document.body.appendChild(mount);
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  await act(async () => root.render(<Swap initial={initial} />));
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Max slippage"]');
  return {
    field,
    press: (words: string) => act(async () => [...document.querySelectorAll("button")].find((button) => button.textContent === words)!.click()),
    edit: () => act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit max slippage"]')!.click()),
    type: (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), text);
      field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
    }),
    enter: () => act(async () => { field()!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }),
    steps: () => [...document.querySelectorAll('[role="radio"]')].map((step) => step.textContent),
    chosen: () => document.querySelector('[role="radio"][aria-checked="true"]')?.textContent ?? null,
  };
}

test("a slippage the swap cannot use: the button opens Details on its field", async (t) => {
  const page = await swap(t, "9");
  await page.press("Set slippage to 0.01–5%");
  assert.equal(document.activeElement, page.field());
  assert.equal(page.field()!.closest("[inert]"), null, "Details is open, so the field can be reached");
  assert.equal(page.field()!.getAttribute("aria-invalid"), "true");
});

test("Edit takes any slippage in range and gives the steps back", async (t) => {
  const page = await swap(t, "0.5");
  await page.press("Details");
  assert.deepEqual([page.steps(), page.chosen()], [["0.5%", "1%", "2%"], "0.5%"]);
  await page.edit();
  await page.type("9");
  await page.enter();
  assert.equal(page.field()!.value, "9", "a figure it cannot use stays to be fixed");
  await page.type("3.25");
  await page.enter();
  assert.deepEqual([page.steps(), page.chosen()], [["0.5%", "1%", "2%", "3.25%"], "3.25%"]);
});
