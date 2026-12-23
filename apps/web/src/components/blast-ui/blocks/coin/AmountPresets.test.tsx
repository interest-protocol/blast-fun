import assert from "node:assert/strict";
import test from "node:test";

import type { ReactNode } from "react";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { parsePresetPrefs, PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, type AmountPick, type QuickPercents } from "../../preset-prefs.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PresetPrefsProvider } = await import("../../use-preset-prefs.tsx");
const { AmountPresets } = await import("./AmountPresets.tsx");

/** A trade form's line on a page: what it reads, what was picked, and what the browser keeps. */
async function page(t: test.TestContext, line: (onPick: (pick: AmountPick) => void) => ReactNode) {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  document.cookie = `${PRESET_PREFS_COOKIE}=; Max-Age=0; Path=/`;
  const picked: AmountPick[] = [];
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  const show = (next: ReactNode) => act(async () => root.render(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>{next}</PresetPrefsProvider>));
  await show(line((pick) => picked.push(pick)));
  const buttons = () => [...mount.querySelectorAll("button")];
  const field = (name: string) => mount.querySelector<HTMLInputElement>(`input[aria-label="${name} percent"]`)!;
  return {
    picked, show, field, mount,
    words: () => buttons().map((button) => button.textContent).join(" "),
    values: () => [...mount.querySelectorAll("input")].map((input) => input.value),
    red: () => [...mount.querySelectorAll('[aria-invalid="true"]')].map((input) => input.getAttribute("aria-label")),
    pressed: () => mount.querySelector('[aria-pressed="true"]')?.textContent ?? null,
    button: (word: string) => buttons().find((button) => button.textContent === word)!,
    press: (word: string) => act(async () => buttons().find((button) => button.textContent === word)!.click()),
    type: (name: string, text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(name), text);
      field(name).dispatchEvent(new window.Event("input", { bubbles: true }));
    }),
    enter: (name: string) => act(async () => { field(name).dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }),
    focus: (element: HTMLElement) => act(async () => element.focus()),
    kept: (): QuickPercents => parsePresetPrefs(document.cookie.split("; ").find((pair) => pair.startsWith(`${PRESET_PREFS_COOKIE}=`))?.slice(PRESET_PREFS_COOKIE.length + 1)).percents,
  };
}

test("a typed percent fills the amount at once, then stays as a pick on every trade form", async (t) => {
  const form = await page(t, (onPick) => <><AmountPresets onPick={onPick} selected={() => "33"} /><AmountPresets aria-label="Another form" onPick={() => undefined} /></>);
  assert.equal(form.words(), "25% 50% 75% Max Edit 25% 50% 75% Max Edit");
  await form.press("Edit");
  assert.deepEqual(form.values(), ["25", "50", "75"]);
  assert.equal(document.activeElement?.getAttribute("aria-label"), "First percent", "ready to type over");
  await form.type("First", "33");
  assert.deepEqual(form.picked, ["33"]);
  assert.deepEqual(form.kept(), [25, 50, 75], "nothing is kept while typing");
  await form.press("Done");
  assert.equal(form.words(), "33% 50% 75% Max Edit 33% 50% 75% Max Edit");
  assert.equal(form.pressed(), "33%");
  assert.deepEqual(form.kept(), [33, 50, 75]);
  await form.press("33%");
  await form.press("Max");
  assert.deepEqual(form.picked, ["33", "33", "max"]);
});

test("Enter and a press elsewhere keep the percents like Done; moving between the fields does not close them", async (t) => {
  const form = await page(t, (onPick) => <><AmountPresets onPick={onPick} /><button type="button">Buy</button></>);
  await form.press("Edit");
  await form.type("Second", "60");
  await form.focus(form.field("Third"));
  assert.deepEqual(form.values(), ["25", "60", "75"]);
  await form.enter("Third");
  assert.equal(form.words(), "25% 60% 75% Max Edit Buy");
  assert.equal(document.activeElement?.textContent, "Edit", "the keyboard stays on the line");
  await form.press("Edit");
  await form.type("Third", "80");
  await form.focus(form.button("Buy"));
  assert.equal(form.words(), "25% 60% 80% Max Edit Buy");
  assert.deepEqual(form.kept(), [25, 60, 80]);
});

test("an empty, zero or repeated percent is red, picks nothing, and is never kept", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets onPick={onPick} />);
  await form.press("Edit");
  await form.type("First", "");
  await form.type("Second", "0");
  assert.deepEqual(form.red(), ["First percent", "Second percent"]);
  assert.deepEqual(form.picked, []);
  await form.type("Third", "80");
  await form.press("Done");
  assert.equal(form.words(), "25% 50% 80% Max Edit", "the empty ones keep what they had");
  await form.press("Edit");
  await form.type("First", "50");
  assert.deepEqual(form.red(), ["First percent", "Second percent"]);
  await form.press("Done");
  assert.equal(form.words(), "25% 50% 80% Max Edit");
  assert.deepEqual(form.kept(), [25, 50, 80]);
});

test("what is typed is never read as another number: 100 is Max, a fraction is refused", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets onPick={onPick} />);
  await form.press("Edit");
  await form.type("First", "100");
  assert.deepEqual(form.picked, ["max"]);
  await form.type("First", "33.5");
  assert.deepEqual([form.values()[0], form.red()], ["33.5", ["First percent"]]);
  assert.deepEqual(form.picked, ["max"]);
  await form.press("Done");
  assert.equal(form.words(), "25% 50% 75% Max Edit", "neither can be a pick of your own");
});

test("a line that only holds its place, or waits for the wallet, takes no press", async (t) => {
  const form = await page(t, () => <AmountPresets />);
  const off = () => [...form.mount.querySelectorAll<HTMLElement>("button, input")].every((control) => control.matches(":disabled"));
  assert.equal(off(), true);
  await form.show(<AmountPresets onPick={() => undefined} />);
  assert.equal(off(), false);
  await form.press("Edit");
  await form.show(<AmountPresets disabled onPick={() => undefined} />);
  assert.deepEqual([...form.mount.querySelectorAll("input")].map((input) => input.disabled), [true, true, true]);
  await form.press("Done");
  assert.equal(form.words(), "25% 50% 75% Max Edit");
});

test("a pick with nothing behind it is off; the others are not", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets off={(pick) => pick === "25"} onPick={onPick} />);
  await form.press("25%");
  await form.press("50%");
  assert.deepEqual(form.picked, ["50"]);
  await form.press("Edit");
  await form.type("Third", "25");
  assert.deepEqual(form.picked, ["50"], "typed, it is off too");
});
