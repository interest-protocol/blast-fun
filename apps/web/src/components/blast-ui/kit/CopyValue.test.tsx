import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CopyValue } = await import("./CopyValue.tsx");
const { ToastRoute } = await import("../Toasts.tsx");

test("one press copies the exact value and the toast repeats it; no box opens", async (t) => {
  const copied: string[] = [];
  const toasts: [string, string | undefined][] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  await act(async () => root.render(
    <ToastRoute show={(title, options) => toasts.push([title, options?.sub])}>
      <CopyValue label="balance" value="5,880,540.407141753 QSUI">5,880,540</CopyValue>
    </ToastRoute>,
  ));
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy full balance: 5,880,540.407141753 QSUI"]')!;
  assert.equal(button.textContent, "5,880,540");
  await act(async () => button.click());
  assert.deepEqual(copied, ["5,880,540.407141753 QSUI"]);
  assert.deepEqual(toasts, [["Copied balance", "5,880,540.407141753 QSUI"]]);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(button.hasAttribute("aria-haspopup"), false);
});

test("the toast carries the note and the exact copy; a blocked clipboard says so", async (t) => {
  const copied: string[] = [];
  const toasts: [string, string | undefined, string | undefined][] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let blocked = false;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { if (blocked) throw new Error("denied"); copied.push(value); } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  await act(async () => root.render(
    <ToastRoute show={(title, options) => toasts.push([title, options?.sub, options?.tone])}>
      <CopyValue label="SUI amount" value="0.5 SUI" copyValue="500000000" description="Trade fee · 0.003 SUI">0.5</CopyValue>
    </ToastRoute>,
  ));
  const button = container.querySelector<HTMLButtonElement>("button[data-copy-value]")!;
  assert.equal(button.getAttribute("aria-label"), "Copy full SUI amount: 0.5 SUI. Trade fee · 0.003 SUI");
  await act(async () => button.click());
  assert.deepEqual(copied, ["500000000"]);
  assert.deepEqual(toasts.at(-1), ["Copied SUI amount", "0.5 SUI · Trade fee · 0.003 SUI", undefined]);
  blocked = true;
  await act(async () => button.click());
  assert.deepEqual(toasts.at(-1), ["Couldn’t copy. Select the text instead.", undefined, "error"]);
});
