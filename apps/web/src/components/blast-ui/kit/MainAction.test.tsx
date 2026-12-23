import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { MainAction, type MainActionProps } from "./MainAction.tsx";

async function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const ran: string[] = [];
  /** Browser events on the button, in one go. A click from a finger or mouse counts clicks in `detail`; one from a key or a screen reader has 0. */
  const send = async (...events: [type: "pointerdown" | "keydown" | "keyup" | "click", init?: PointerEventInit & KeyboardEventInit & { at?: number }][]) => {
    const sent = events.map(([type, { at = 0, ...init } = {}]) => {
      const Event = type.startsWith("key") ? window.KeyboardEvent : window.PointerEvent;
      const event = new Event(type, { bubbles: true, cancelable: true, isPrimary: true, ...init });
      Object.defineProperty(event, "timeStamp", { value: at });
      return event;
    });
    await act(async () => { for (const event of sent) host.querySelector("button")!.dispatchEvent(event); });
    return sent;
  };
  return {
    ran,
    send,
    draw: (props: Partial<MainActionProps>) => act(async () => root.render(<MainAction onPress={() => ran.push("trade")} verb="Buy PIP" {...props} />)),
    press: (at = 0) => send(["pointerdown", { at, detail: 1 }], ["click", { at, detail: 1 }]),
    /** The end of a press on a key: its timers run too. */
    release: async (key: "Enter" | " ") => {
      await send(["keyup", { key }], ...(key === " " ? [["click", {}] as ["click", object]] : []));
      await act(async () => t.mock.timers.tick(1));
    },
    button: () => host.querySelector("button")!,
    said: () => host.querySelector('[role="status"]')!.textContent,
    close: () => act(async () => root.unmount()),
  };
}

test("a blocked main button says why and never trades; a press goes to the missing field, and with nowhere to go it is off", async (t) => {
  const view = await mount(t);
  await view.draw({ block: { reason: "Enter an amount", goTo: () => view.ran.push("field") } });
  assert.deepEqual([view.button().textContent, view.said()], ["Enter an amount", "Enter an amount"]);
  assert.equal(view.button().getAttribute("aria-disabled"), null, "a press leads somewhere, so it is not announced as off");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
  await view.draw({ block: { reason: "This coin isn’t trading right now", tone: "wrong" } });
  assert.equal(view.button().getAttribute("aria-disabled"), "true");
  assert.equal(view.button().disabled, false, "the reason stays in reach of the keyboard");
  assert.equal(view.said(), "This coin isn’t trading right now");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
  await view.close();
});

test("a fix solves it without trading, and the second tap of a double tap does not trade either", async (t) => {
  const view = await mount(t);
  await view.draw({ block: { reason: "Use $5 minimum", fix: () => view.ran.push("fix") } });
  assert.equal(view.button().getAttribute("aria-disabled"), null);
  await view.press(1_000);
  await view.draw({ block: null });
  await view.press(1_200);
  assert.deepEqual(view.ran, ["fix"]);
  await view.send(["pointerdown", { at: 1_400, detail: 1 }], ["click", { at: 1_600, detail: 1 }]);
  assert.deepEqual(view.ran, ["fix"], "it began too soon, however late it ends");
  await view.press(1_700);
  assert.deepEqual(view.ran, ["fix", "trade"]);
  await view.close();
});

const SHIFT = [["keydown", { key: "Shift" }], ["keyup", { key: "Shift" }]] as const;

test("a press that starts while the button is off or says something else never trades, even when it ends on a ready button", async (t) => {
  const view = await mount(t);
  const states: Partial<MainActionProps>[] = [
    { waiting: true }, { working: "Buying…" }, { done: "Bought" }, { block: { reason: "Not enough SUI", tone: "wrong", goTo: () => view.ran.push("field") } },
    { verb: "Sign in" }, { verb: "Retry" }, { block: { reason: "Use $5 minimum", fix: () => view.ran.push("fix") } },
  ];
  for (const state of states) {
    await view.draw(state);
    await view.send(["pointerdown", { detail: 1 }]);
    await view.draw({});
    await view.send(...SHIFT, ["click", { detail: 1 }]);
    assert.deepEqual(view.ran, [], `finger or mouse, ${JSON.stringify(state)}`);

    await view.draw(state);
    await view.send(["keydown", { key: " " }]);
    await view.draw({});
    await view.send(...SHIFT);
    await view.release(" ");
    assert.deepEqual(view.ran, [], `Space, ${JSON.stringify(state)}`);
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["trade"], "the next press counts");
  }
  await view.close();
});

test("two presses at once that began on a waiting button never trade", async (t) => {
  const view = await mount(t);
  await view.draw({ waiting: true });
  await view.send(["pointerdown", { detail: 1 }], ["keydown", { key: " " }]);
  await view.draw({});
  await view.release(" ");
  await view.send(["pointerdown", { detail: 1, isPrimary: false }], ["click", { detail: 1 }]);
  await view.draw({ waiting: true });
  await view.send(["keydown", { key: "Enter" }], ["keydown", { key: " " }]);
  await view.release("Enter");
  await view.draw({});
  await view.release(" ");
  assert.deepEqual(view.ran, []);
  await view.close();
});

test("a held Enter presses once", async (t) => {
  const view = await mount(t);
  await view.draw({});
  const [first] = await view.send(["keydown", { key: "Enter" }], ["click"]);
  const [again] = await view.send(["keydown", { key: "Enter", repeat: true }]);
  assert.deepEqual([first!.defaultPrevented, again!.defaultPrevented, view.ran], [false, true, ["trade"]], "the browser turns each repeat into a click");
  await view.close();
});

test("no ordinary press is lost: a screen reader's click, and a figure that moves under the finger", async (t) => {
  const view = await mount(t);
  await view.draw({ waiting: true });
  await view.send(["keydown", { key: "Enter" }], ["click"], ...SHIFT);
  await view.release("Enter");
  await view.draw({});
  await view.send(["click"]);
  assert.deepEqual(view.ran.splice(0), ["trade"], "a click with no press of its own");
  await view.draw({ verb: "Buy 47,604 PIP" });
  await view.send(["pointerdown", { detail: 1 }]);
  await view.draw({ verb: "Buy 47,599.5 PIP" });
  await view.send(["click", { detail: 1 }]);
  assert.deepEqual(view.ran, ["trade"]);
  await view.close();
});

test("waiting keeps the verb; working and done say so; none of them trades", async (t) => {
  const view = await mount(t);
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
