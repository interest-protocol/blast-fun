import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
const { fillField, pasteHint, pastedText, pasteSupport, readClipboard, resetPasteSupportForTest } = await import("./paste-text.ts");

function setNavigator(name: "clipboard" | "permissions", value: unknown) {
  Object.defineProperty(window.navigator, name, { value, configurable: true });
}

test.afterEach(() => {
  setNavigator("clipboard", undefined);
  setNavigator("permissions", undefined);
  resetPasteSupportForTest();
});

test("a paste keeps one trimmed line, and blank text is nothing to paste", () => {
  assert.equal(pastedText("  0xabc\n"), "0xabc");
  assert.equal(pastedText("0x5c3e\r\n9e1a"), "0x5c3e9e1a");
  assert.equal(pastedText(" \n\t "), null);
  assert.equal(pastedText(""), null);
});

test("the hint names the platform's own paste", () => {
  assert.equal(pasteHint(true, true), "Hold the field to paste");
  assert.equal(pasteHint(false, true), "Press ⌘V to paste");
  assert.equal(pasteHint(false, false), "Press Ctrl+V to paste");
});

test("a read tells text from an empty clipboard and from a refusal", async () => {
  setNavigator("clipboard", { readText: async () => " 0xabc " });
  assert.deepEqual(await readClipboard(), { kind: "text", text: "0xabc" });
  setNavigator("clipboard", { readText: async () => "   " });
  assert.deepEqual(await readClipboard(), { kind: "empty" });
  setNavigator("clipboard", { readText: () => Promise.reject(new window.DOMException("Read permission denied.", "NotAllowedError")) });
  assert.deepEqual(await readClipboard(), { kind: "refused" });
  setNavigator("clipboard", undefined);
  assert.deepEqual(await readClipboard(), { kind: "refused" });
});

test("a fill sets the value as a paste would: cut to maxLength, then one bubbling input event", () => {
  const input = window.document.createElement("input");
  window.document.body.append(input);
  const seen: string[] = [];
  window.document.body.addEventListener("input", (event) => seen.push((event.target as HTMLInputElement).value));
  input.maxLength = 6;
  fillField(input, "0xabcdef");
  assert.equal(input.value, "0xabcd");
  assert.deepEqual(seen, ["0xabcd"]);
  input.remove();
});

test("the chip is supported only where readText exists, and hides once Chrome's permission is denied", async () => {
  assert.equal(pasteSupport.serverSnapshot(), false);
  assert.equal(pasteSupport.snapshot(), false, "no clipboard API: no chip");
  setNavigator("clipboard", { readText: async () => "" });
  assert.equal(pasteSupport.snapshot(), true);

  const status = Object.assign(new window.EventTarget(), { state: "prompt" as PermissionState });
  let asked = "";
  setNavigator("permissions", { query: async ({ name }: { name: string }) => { asked = name; return status; } });
  let changes = 0;
  const stop = pasteSupport.subscribe(() => changes++);
  assert.equal(pasteSupport.snapshot(), false, "no chip until the permission answers, so a remembered refusal never flashes it");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(asked, "clipboard-read");
  assert.equal(pasteSupport.snapshot(), true);
  status.state = "denied";
  status.dispatchEvent(new window.Event("change"));
  assert.equal(pasteSupport.snapshot(), false);
  assert.ok(changes >= 2, "subscribers hear the first state and the change");
  stop();
});

test("a browser without the clipboard-read permission (Safari, Firefox) keeps the chip", async () => {
  setNavigator("clipboard", { readText: async () => "" });
  setNavigator("permissions", { query: () => Promise.reject(new TypeError("'clipboard-read' is not a valid permission name")) });
  const stop = pasteSupport.subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pasteSupport.snapshot(), true);
  stop();
});
