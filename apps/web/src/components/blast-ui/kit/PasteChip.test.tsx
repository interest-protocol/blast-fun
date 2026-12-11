import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window, document } = installTestDom();
const { act, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { EMPTY_CLIPBOARD, PasteChip } = await import("./PasteChip.tsx");

let clipboard: () => Promise<string> = async () => "";
Object.defineProperty(window.navigator, "clipboard", { value: { readText: () => clipboard() }, configurable: true });

const changes: string[] = [];

/** A controlled address field, as Withdraw holds its recipient. */
function Address({ disabled = false }: Readonly<{ disabled?: boolean }>) {
  const [to, setTo] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="k-field">
      <input aria-label="To address" onChange={(event) => { changes.push(event.currentTarget.value); setTo(event.currentTarget.value); }} readOnly={disabled} ref={input} value={to} />
      <PasteChip disabled={disabled} target={input} value={to} />
    </div>
  );
}

async function mount(t: test.TestContext, element: React.ReactNode) {
  changes.length = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(element));
  return {
    input: container.querySelector("input")!,
    chip: () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Paste") ?? null,
    status: () => container.querySelector('[role="status"]')?.textContent ?? null,
  };
}

test("an empty field shows Paste after the field; a tap fills it through onChange, keeps focus there and the chip goes", async (t) => {
  clipboard = async () => "  0x5c3e9e1a\n";
  const field = await mount(t, <Address />);
  const chip = field.chip();
  assert.ok(chip, "the chip shows while the field is empty");
  assert.equal(chip.type, "button");
  assert.ok(field.input.compareDocumentPosition(chip) & window.Node.DOCUMENT_POSITION_FOLLOWING, "the chip follows the field in the tab order");
  assert.equal(chip.tabIndex, 0);

  const press = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
  chip.dispatchEvent(press);
  assert.equal(press.defaultPrevented, true, "a pointer press leaves focus in the field");

  await act(async () => chip.click());
  assert.deepEqual(changes, ["0x5c3e9e1a"]);
  assert.equal(field.input.value, "0x5c3e9e1a");
  assert.equal(document.activeElement, field.input);
  assert.equal(field.chip(), null, "the chip is gone once the field has a value");
  assert.equal(field.status(), "Pasted");
});

test("a refused or empty read changes nothing and leaves the field focused for a normal paste", async (t) => {
  clipboard = () => Promise.reject(new window.DOMException("Read permission denied.", "NotAllowedError"));
  const field = await mount(t, <Address />);
  await act(async () => field.chip()!.click());
  assert.deepEqual(changes, []);
  assert.equal(document.activeElement, field.input);
  assert.ok(field.chip(), "the chip stays for another try");
  assert.equal(field.status(), "");

  clipboard = async () => " \n ";
  await act(async () => field.chip()!.click());
  assert.deepEqual(changes, []);
  // Said in the field's own live region too, which a modal sheet does not hide from VoiceOver.
  assert.equal(field.status(), EMPTY_CLIPBOARD);
  await act(async () => field.chip()!.click());
  assert.equal(field.status(), `${EMPTY_CLIPBOARD}\u00A0`, "a repeat differs, or VoiceOver skips it");

  // A second refusal in a row: this browser will not let the chip read, so say how to paste.
  clipboard = () => Promise.reject(new window.DOMException("Read permission denied.", "NotAllowedError"));
  await act(async () => field.chip()!.click());
  await act(async () => field.chip()!.click());
  assert.match(field.status() ?? "", /to paste$/);
  assert.deepEqual(changes, []);
});

test("text typed while the read waits (Chrome's prompt) is never replaced, and a second tap pastes nothing twice", async (t) => {
  let answer!: (text: string) => void;
  clipboard = () => new Promise((resolve) => { answer = resolve; });
  const field = await mount(t, <Address />);
  const chip = field.chip()!;
  await act(async () => { chip.click(); chip.click(); });
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setter.call(field.input, "0x12"); field.input.dispatchEvent(new window.Event("input", { bubbles: true })); });
  await act(async () => answer("0xfeed"));
  assert.deepEqual(changes, ["0x12"]);
  assert.equal(field.input.value, "0x12");
});

test("a field that cannot take text shows no chip", async (t) => {
  const field = await mount(t, <Address disabled />);
  assert.equal(field.chip(), null);
});

test("a browser that cannot read the clipboard shows no chip", async (t) => {
  const saved = Object.getOwnPropertyDescriptor(window.navigator, "clipboard")!;
  Object.defineProperty(window.navigator, "clipboard", { value: undefined, configurable: true });
  t.after(() => Object.defineProperty(window.navigator, "clipboard", saved));
  const field = await mount(t, <Address />);
  assert.equal(field.chip(), null);
  assert.equal(document.querySelector('[role="status"]'), null, "no live region where the chip cannot work");
});
