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
  /** One browser event on the button. Real clicks from a pointer count up `detail`; those from a key have 0. */
  const send = async (type: "pointerdown" | "keydown" | "click", { at = 0, ...init }: MouseEventInit & KeyboardEventInit & { at?: number } = {}) => {
    const event = type === "keydown" ? new window.KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }) : new window.MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    Object.defineProperty(event, "timeStamp", { value: at });
    await act(async () => { host.querySelector("button")!.dispatchEvent(event); });
    return event;
  };
  return {
    ran,
    send,
    draw: (props: Partial<Omit<MainActionProps, "type" | "onPress">>) => act(async () => root.render(<MainAction onPress={() => ran.push("trade")} verb="Buy PIP" {...props} />)),
    drawForm: (props: Partial<Omit<MainActionProps, "type" | "onPress">>) => act(async () => root.render(
      <form onSubmit={(event) => { event.preventDefault(); ran.push("submit"); }}><MainAction type="submit" verb="Save" {...props} /></form>,
    )),
    press: async (at = 0) => {
      await send("pointerdown", { at, detail: 1 });
      await send("click", { at, detail: 1 });
    },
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
  await view.send("pointerdown", { at: 1_400, detail: 1 });
  await view.send("click", { at: 1_600, detail: 1 });
  assert.deepEqual(view.ran, ["fix"], "it began too soon, however late it ends");
  await view.press(1_700);
  assert.deepEqual(view.ran, ["fix", "trade"]);
  await view.close();
});

test("a press that starts while the button is off never trades, even when it ends on a ready button", async () => {
  const view = await mount();
  const off: Partial<Pick<MainActionProps, "waiting" | "working" | "done" | "block">>[] = [
    { waiting: true }, { working: "Buying…" }, { done: "Bought" }, { block: { reason: "Not enough SUI", tone: "wrong", goTo: () => view.ran.push("field") } },
  ];
  for (const state of off) {
    for (const [start, init, detail] of [["pointerdown", { detail: 1 }, 1], ["keydown", { key: " " }, 0], ["keydown", { key: "Enter" }, 0]] as const) {
      await view.draw(state);
      await view.send(start, init);
      await view.draw({});
      await view.send("click", { detail });
      assert.deepEqual(view.ran, [], `${JSON.stringify(state)} ${start} ${JSON.stringify(init)}`);
      await view.press();
      assert.deepEqual(view.ran.splice(0), ["trade"], "the next press counts");
    }
  }
  await view.close();
});

test("a held Enter does not press again by itself", async () => {
  const view = await mount();
  await view.draw({});
  assert.equal((await view.send("keydown", { key: "Enter" })).defaultPrevented, false);
  assert.equal((await view.send("keydown", { key: "Enter", repeat: true })).defaultPrevented, true, "the browser turns each repeat into a click");
  await view.close();
});

test("a submit button sends its form once, and only while it is ready", async () => {
  const view = await mount();
  for (const state of [{ waiting: true }, { block: { reason: "Add a picture" } }, { block: { reason: "Use $5 minimum", fix: () => view.ran.push("fix") } }]) {
    await view.drawForm(state);
    await view.press();
  }
  assert.deepEqual(view.ran.splice(0), ["fix"]);
  await view.drawForm({});
  await view.press(1_000);
  assert.deepEqual(view.ran, ["submit"]);
  await view.close();
});

test("waiting keeps the verb; working and done say so; none of them trades", async () => {
  const view = await mount();
  await view.draw({ waiting: true });
  assert.deepEqual([view.button().textContent, view.button().getAttribute("aria-busy")], ["Buy PIP", "true"]);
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
