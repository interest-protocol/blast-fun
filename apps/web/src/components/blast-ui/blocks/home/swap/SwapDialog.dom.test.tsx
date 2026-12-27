import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SwapDialog } = await import("./SwapDialog.tsx");
const { BUY_VIEW, EMPTY_VIEW, SWAP_VIEWS } = await import("./example-swap.tsx");

const none = () => undefined;

/** The Swap window with its own slippage, off while the figure is not one it can use. */
function Swap({ initial, set }: Readonly<{ initial: string; set: string[] }>) {
  const [slippage, setSlippage] = useState(initial);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const invalid = !(Number(slippage) >= 0.01 && Number(slippage) <= 5);
  return <SwapDialog onAmount={none} onBack={none} onChoose={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={none}
    onSlippage={(text) => { set.push(text); setSlippage(text); }} onDetailsOpen={setDetailsOpen} open view={{ ...BUY_VIEW, detailsOpen, slippage: { value: slippage, invalid, readOnly: false }, action: invalid ? SWAP_VIEWS.invalidSlippage.action : BUY_VIEW.action }} />;
}

async function swap(t: test.TestContext, initial: string) {
  const mount = document.createElement("div");
  mount.dataset.blastUi = "";
  document.body.appendChild(mount);
  const set: string[] = [];
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  await act(async () => root.render(<Swap initial={initial} set={set} />));
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Max slippage"]');
  return {
    field, set,
    own: () => document.querySelector('button[aria-label^="Edit max slippage"]')?.textContent ?? null,
    group: () => document.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Max slippage"]')!,
    step: (words: string) => act(async () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((step) => step.textContent === words)!.click()),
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
  await page.type(".");
  assert.equal(page.field()!.value, ".", "the start of .5 is not a number yet");
  await page.type("9");
  await page.enter();
  assert.equal(page.field()!.value, "9", "a figure it cannot use stays to be fixed");
  await page.type("3.25");
  await page.enter();
  assert.deepEqual([page.steps(), page.chosen(), page.own()], [["0.5%", "1%", "2%"], null, "3.25%"]);
  assert.equal(page.group().querySelector(".k-thumb"), null, "no step looks chosen");
});

test("a press on the step that is already on keeps it as the trader's own", async (t) => {
  const page = await swap(t, "0.5");
  await page.press("Details");
  await act(async () => page.group().click());
  assert.deepEqual(page.set, [], "between two steps is no choice");
  await page.step("0.5%");
  assert.equal(page.set.at(-1), "0.5");
  await page.step("2%");
  assert.equal(page.set.at(-1), "2");
  assert.equal(page.chosen(), "2%");
});

test("while the trading code loads, the coin to get can still be chosen and nothing else", async (t) => {
  const mount = document.createElement("div");
  mount.dataset.blastUi = "";
  document.body.appendChild(mount);
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  await act(async () => root.render(<SwapDialog onAmount={none} onBack={none} onChoose={none} onDetailsOpen={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={none}
    onSlippage={none} open view={{ ...EMPTY_VIEW, locked: true, slippage: { ...EMPTY_VIEW.slippage, readOnly: true } }} />));
  const inputs = document.querySelector("[data-transaction-form] fieldset")!;
  const on = [...inputs.querySelectorAll("button")].filter((button) => !button.matches(":disabled") && button.getAttribute("aria-disabled") !== "true").map((button) => button.textContent);
  assert.equal(on.at(-1), "Select coin");
  assert.equal(on.length, 1 + EMPTY_VIEW.get.quickPicks.length);
  assert.equal(inputs.querySelector("input")!.readOnly, true);
});

test("a row of the coin list picks its coin, and its copy copies the whole address and picks nothing", async (t) => {
  const mount = document.createElement("div");
  mount.dataset.blastUi = "";
  document.body.appendChild(mount);
  const root = createRoot(mount);
  const chosen: string[][] = [], copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const type = "0xc0de0000000000000000000000000000000000000000000000000000000000ff::usdc::USDC";
  const picker = { side: "get", query: "usdc", chips: [], empty: false, groups: [{ id: "results", title: "Results", rows: [
    { coin: { key: type, symbol: "USDC", name: "USD Coin", logo: "https://img.test/usdc.png", warning: "This is not the USDC listed on Blast" }, top: "$4.1K", sub: "+3%", dir: "up", label: "USDC, USD Coin, market cap $4.1K, +3%, unverified", current: false },
  ] }] } as const;
  await act(async () => root.render(<SwapDialog onAmount={none} onBack={none} onChoose={(...choice) => { chosen.push(choice); }} onDetailsOpen={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={none}
    onSlippage={none} open view={{ ...EMPTY_VIEW, title: "Select coin", picker }} />));
  const list = document.querySelector('[aria-label="Coin list"]')!;
  assert.equal(list.textContent, "USDCUnverified · USD Coin$4.1K+3%");
  assert.equal(list.querySelector("img")?.getAttribute("loading"), "lazy", "a long list fetches the pictures near the eye, not all of them");
  await act(async () => list.querySelector<HTMLButtonElement>('button[aria-label="Copy USDC address 0xc0de…00ff::USDC"]')!.click());
  assert.deepEqual([copied, chosen], [[type], []]);
  await act(async () => list.querySelector<HTMLButtonElement>('button[aria-label^="USDC, USD Coin"]')!.click());
  assert.deepEqual(chosen, [[type, "get"]]);
});

test("a form of its own that takes the amount's place opens at its top", async (t) => {
  const mount = document.createElement("div");
  mount.dataset.blastUi = "";
  document.body.appendChild(mount);
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const focused = t.mock.method(window.HTMLElement.prototype, "focus");
  const render = (view: Parameters<typeof SwapDialog>[0]["view"]) => act(async () => root.render(<SwapDialog form={<button type="button">Buy ALON</button>} onAmount={none} onBack={none} onChoose={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={none}
    onSlippage={none} onDetailsOpen={none} open view={view} />));
  await render(SWAP_VIEWS.pickGet);
  focused.mock.resetCalls();
  await render(BUY_VIEW);
  const form = focused.mock.calls.find(({ this: element }) => (element as HTMLElement).tabIndex === -1 && (element as HTMLElement).textContent === "Buy ALON");
  assert.deepEqual(form?.arguments, [{ preventScroll: true }]);
});

test("Enter takes a coin from the search, but not while a word is composed", async (t) => {
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  let taken = 0;
  await act(async () => root.render(<SwapDialog onAmount={none} onBack={none} onChoose={none} onDetailsOpen={none} onFlip={none} onOpenChange={none} onPick={none} onPreset={none} onPress={none} onQuery={none} onQueryEnter={() => { taken += 1; }}
    onSlippage={none} open view={SWAP_VIEWS.search} />));
  const enter = (init: KeyboardEventInit) => act(async () => { document.querySelector('input[aria-label="Search coins"]')!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); });
  await enter({ isComposing: true });
  await enter({ keyCode: 229 });
  assert.equal(taken, 0);
  await enter({});
  assert.equal(taken, 1);
});
