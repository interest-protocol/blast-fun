import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { installTestDom, isOff } from "../../../../../test/fixtures/social/test-dom.ts";
import type { CoinFieldProblem } from "./coin-fields.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinLinksForm } = await import("./CoinLinksForm.tsx");
const { CoinEditForm } = await import("./CoinEditForm.tsx");

const FIELDS = [
  { key: "site", label: "Website", placeholder: "joey.fun", maxLength: 120, action: "Check the website link" },
  { key: "x_handle", label: "X", placeholder: "joey", pre: "@", maxLength: 15, action: "Check the X name" },
];

function mount(t: TestContext) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const button = () => container.querySelector<HTMLButtonElement>("button[type=submit]")!;
  return { container, button, render: (page: ReactNode) => act(async () => root.render(page)), press: () => act(async () => button().click()) };
}

test("Save links names the first field to fix and goes there, says when nothing changed, and saves once", async (t) => {
  const { container, button, render, press } = mount(t);
  let saves = 0;
  const form = (errors: Record<string, string>, changed: boolean, saving = false) => render(<CoinLinksForm fields={FIELDS} values={{ site: "", x_handle: "" }}
    errors={errors} saving={saving} changed={changed} message="" onChange={() => {}} onSave={() => { saves++; }} />);
  await form({ x_handle: "Up to 15 letters, digits or _" }, true);
  assert.equal(button().textContent, "Check the X name");
  await press();
  assert.equal(document.activeElement, container.querySelectorAll("input")[1]);
  await form({}, false);
  assert.equal(button().textContent, "No changes yet");
  assert.ok(isOff(button()));
  await press();
  assert.equal(saves, 0);
  await form({}, true);
  assert.equal(button().textContent, "Save links");
  await press();
  assert.equal(saves, 1);
  await form({}, true, true);
  assert.equal(button().textContent, "Saving links…");
  await press();
  assert.equal(saves, 1);
});

test("Save changes leads to the field that stops it, and a sent change is only checked", async (t) => {
  const { button, render, press } = mount(t);
  let saves = 0;
  const form = (problem: CoinFieldProblem | null, { changed = true, pending = false, status = "", name = "Joey", iconUrl = "", uploading = false } = {}) => render(<CoinEditForm
    draft={{ name, description: "", iconUrl }} setDraft={() => {}} symbol="JOEY" logo={{ preview: null, uploading, error: "", onPick: () => {} }} problem={problem} changed={changed}
    status={status} pending={pending} note="" onSave={() => { saves++; }} />);
  const wrong = () => button().querySelector("svg") !== null;
  await form({ field: "name", action: "Enter a coin name" }, { name: "" });
  assert.equal(button().textContent, "Enter a coin name");
  assert.equal(wrong(), false, "an empty field is not a mistake yet");
  await press();
  assert.match(document.activeElement!.id, /-name$/);
  await form({ field: "iconUrl", action: "Check the logo link" }, { iconUrl: "http://a" });
  assert.ok(wrong());
  await press();
  assert.match(document.activeElement!.id, /-logo$/);
  await form(null, { changed: false });
  assert.equal(button().textContent, "No changes yet");
  assert.ok(isOff(button()));
  assert.equal(saves, 0);
  await form(null, { changed: false, pending: true });
  assert.equal(button().textContent, "Check transaction status");
  await press();
  assert.equal(saves, 1);
  await form({ field: "iconUrl", action: "Add a logo" });
  await press();
  assert.match(document.activeElement!.id, /-upload$/, "a coin without a logo goes to the upload");
  await form(null, { uploading: true });
  await press();
  assert.equal(button().textContent, "Uploading logo…");
  assert.equal(saves, 1, "a logo on its way can't be saved yet");
  await form(null, { status: "Approve in your wallet" });
  assert.equal(button().textContent, "Approve in your wallet…");
  assert.ok(isOff(button()));
});
