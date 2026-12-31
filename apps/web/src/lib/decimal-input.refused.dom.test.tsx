import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, pasteText, setInputValue, testEvent, waitFor } from "../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { decimalFieldProps } = await import("./decimal-input.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { groupedText } = await import("#web/components/social/trade/trade-ticket.ts");

async function field(t: TestContext, options?: Parameters<typeof decimalFieldProps>[1]) {
  function Field() {
    const [text, setText] = useState("");
    return <ToastProvider><input value={text} {...decimalFieldProps((next) => setText(groupedText(next)), options)} /></ToastProvider>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Field />));
  const input = container.querySelector("input")!;
  input.focus();
  /** An edit as the browser makes it: the text is there, then the page hears of it. */
  const edit = (value: string, init: Record<string, unknown>, caret = value.length) => act(async () => {
    setInputValue(input, value);
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(testEvent("input", init));
  });
  return {
    input, edit,
    set: (text: string) => edit(text, {}),
    paste: (text: string, start = 0, end = input.value.length) => act(async () => { input.setSelectionRange(start, end); pasteText(input, text); }),
    drop: (text: string) => act(async () => { input.dispatchEvent(testEvent("drop", { dataTransfer: { getData: () => text } })); }),
    said: () => [...document.querySelectorAll("[data-sonner-toast] b")].map((title) => title.parentElement!.textContent).join(" / "),
  };
}

// Astra, 2026-12-31: "1 SUI" pasted over 100 left the 100 ready to send. And 1,2 4 put right to 1,234 paid 1234, where it had been 1.234.
for (const [text, says] of [
  ["1,234", "1,234 can be read two waysThe field is now empty. Use 1234 or 1.234."],
  ["$1,500", "1,500 can be read two waysThe field is now empty. Use 1500 or 1.500."],
  ["1,2 4", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
  ["1 234,56", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
  ["1,2,3", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
  ["-5", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
  ["1 SUI", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
  ["1e-3", "That isn’t a plain numberThe field is now empty. Use one like 1234.56."],
] as const) test(`${text} never goes into an amount, however it comes, and the trader hears why`, async (t) => {
  const { input, set, paste, drop, edit, said } = await field(t);
  await paste(text);
  assert.equal(input.value, "");
  await waitFor(() => said() === says, "the reason");
  for (const [how, tries] of [
    ["pasted over all of it", () => paste(text)],
    ["pasted inside it", () => paste(text, 1, 1)],
    ["dropped on it", () => drop(text)],
    ["written by the keyboard's own suggestion", () => edit(text, { data: text, inputType: "insertReplacementText" })],
  ] as const) {
    await set("7500");
    assert.equal(input.value, "7,500");
    await tries();
    assert.equal(input.value, "", `the amount from before is not left to send: ${how}`);
  }
  assert.equal(said(), says, "said once, not once for each try");
});

test("what a key types stays in the field for the button to name, and a paste may put it right", async (t) => {
  const { input, edit, paste } = await field(t);
  await edit("1", { data: "1", inputType: "insertText" });
  await edit("1-", { data: "-", inputType: "insertText" });
  assert.equal(input.value, "1-");
  await paste("5");
  assert.equal(input.value, "5");
});

test("a paste that is on its way to a number, or has too many decimals, goes in as it is", async (t) => {
  const { input, paste } = await field(t);
  for (const [text, held] of [["2.", "2."], [",5", "0.5"], ["1.234.567,8", "1,234,567.8"], [" 12,50 ", "12.50"], ["1.1234567890123", "1.1234567890123"]] as const) {
    await paste(text);
    assert.equal(input.value, held);
  }
});

test("a market cap takes a money mark and a size, and a filter reads one comma as grouping", async (t) => {
  const cap = await field(t, { reads: (text) => /^\$?\d*\.?\d*[kmb]?$/i.test(text) });
  await cap.paste("$1.5M");
  assert.equal(cap.input.value, "$1.5M");
  await cap.paste("$1,500");
  assert.equal(cap.input.value, "");
  const filter = await field(t, { filter: true });
  await filter.paste("12,500");
  assert.equal(filter.input.value, "12,500");
});
