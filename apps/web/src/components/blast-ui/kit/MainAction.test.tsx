import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { MainAction, type MainActionProps } from "./MainAction.tsx";

async function mount() {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const ran: string[] = [];
  return {
    ran,
    draw: (props: Partial<MainActionProps>) => act(async () => root.render(<MainAction onPress={() => ran.push("trade")} verb="Buy PIP" {...props} />)),
    press: (at = 0) => act(async () => {
      const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
      Object.defineProperty(click, "timeStamp", { value: at });
      host.querySelector("button")!.dispatchEvent(click);
    }),
    button: () => host.querySelector("button")!,
    said: () => host.querySelector('[role="status"]')!.textContent,
    close: () => act(async () => root.unmount()),
  };
}

test("a blocked main button says why, never trades, and a press goes to the missing field", async () => {
  const view = await mount();
  await view.draw({ block: { reason: "Enter an amount", goTo: () => view.ran.push("field") } });
  assert.equal(view.button().textContent, "Enter an amount");
  assert.equal(view.button().getAttribute("aria-disabled"), "true");
  assert.equal(view.button().disabled, false, "the reason stays in reach of the keyboard");
  assert.equal(view.said(), "", "an empty form is not an error to read out");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
  await view.draw({ block: { reason: "Not enough SUI", tone: "wrong" } });
  assert.equal(view.said(), "Not enough SUI");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
  await view.close();
});

test("a fix solves it without trading, and the second tap of a double tap does not trade either", async () => {
  const view = await mount();
  await view.draw({ block: { reason: "Use $5 minimum", fix: () => view.ran.push("fix") } });
  assert.equal(view.button().getAttribute("aria-disabled"), null);
  await view.press(1_000);
  await view.draw({ block: null });
  await view.press(1_200);
  assert.deepEqual(view.ran, ["fix"]);
  await view.press(1_600);
  assert.deepEqual(view.ran, ["fix", "trade"]);
  await view.close();
});

test("waiting keeps the verb; working and done say so; none of them trades", async () => {
  const view = await mount();
  await view.draw({ waiting: true });
  assert.equal(view.button().textContent, "Buy PIP");
  await view.press();
  await view.draw({ working: "Buying PIP…", block: { reason: "Not enough SUI" } });
  assert.deepEqual([view.button().textContent, view.said()], ["Buying PIP…", "Buying PIP…"], "a trade under way outranks a stale reason");
  assert.equal(view.button().getAttribute("aria-busy"), "true");
  await view.press();
  await view.draw({ done: "Bought" });
  assert.deepEqual([view.button().textContent, view.said()], ["Bought", "Bought"]);
  await view.press();
  assert.deepEqual(view.ran, []);
  await view.draw({});
  await view.press();
  assert.deepEqual(view.ran, ["trade"]);
  await view.close();
});
