import assert from "node:assert/strict";
import test from "node:test";

import type { ReactNode } from "react";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { amountPicks, parsePresetPrefs, PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, presetPrefsCookieLine, type AmountPick, type QuickPercents } from "../../preset-prefs.ts";

Object.assign(globalThis, { InputEvent: installTestDom().window.InputEvent });
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PresetPrefsProvider } = await import("../../use-preset-prefs.tsx");
const { AmountPresets } = await import("./AmountPresets.tsx");
const { Keypad } = await import("../../kit/Keypad.tsx");
const { KeypadContext } = await import("../../kit/keypad-field.ts");

const shareOf = (pick: AmountPick) => (pick === "max" ? 1_000 : Number(pick) * 10);
/** A trade form whose amount follows the picks, over a balance of 1,000. */
function Form({ onPick = () => undefined, disabled }: Readonly<{ onPick?: (pick: AmountPick | null) => void; disabled?: boolean }>) {
  const [amount, setAmount] = useState(0);
  return <><output>{amount}</output><AmountPresets disabled={disabled} selected={(percents) => amountPicks(percents).find((pick) => shareOf(pick) === amount) ?? null}
    onPick={(pick) => { onPick(pick); setAmount(pick === null ? 0 : shareOf(pick)); }} /></>;
}

/** A trade form's line on a page: what it reads, what was picked, and what the browser keeps. */
async function page(t: test.TestContext, line: (onPick: (pick: AmountPick | null) => void) => ReactNode) {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  document.cookie = `${PRESET_PREFS_COOKIE}=; Max-Age=0; Path=/`;
  const picked: (AmountPick | null)[] = [];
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
    amount: () => mount.querySelector("output")!.textContent,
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
  const form = await page(t, (onPick) => <><Form onPick={onPick} /><AmountPresets aria-label="Another form" onPick={() => undefined} /></>);
  assert.equal(form.words(), "25% 50% 75% Max Edit 25% 50% 75% Max Edit");
  await form.press("Edit");
  assert.deepEqual(form.values(), ["25", "50", "75"]);
  assert.equal(document.activeElement?.getAttribute("aria-label"), "First percent", "ready to type over");
  await form.type("First", "33");
  assert.deepEqual([form.picked, form.amount()], [["33"], "330"]);
  assert.deepEqual(form.kept(), [25, 50, 75], "nothing is kept while typing");
  await form.press("Done");
  assert.equal(form.words(), "33% 50% 75% Max Edit 33% 50% 75% Max Edit");
  assert.equal(form.pressed(), "33%");
  assert.deepEqual(form.kept(), [33, 50, 75]);
  await form.press("33%");
  await form.press("Max");
  assert.deepEqual(form.picked, ["33", "33", "max"]);
});

// Astra, 2026-12-30: the pad left the decimal mark out, so 1.5 read as 15 and filled ten times the amount.
test("on a phone's own number pad, 1.5 stays 1.5 and leaves no amount", async (t) => {
  const form = await page(t, (onPick) => <KeypadContext value><div data-ticket><Form onPick={onPick} /><Keypad form={() => document.querySelector("[data-ticket]")} /></div></KeypadContext>);
  const tap = async (key: string) => act(async () => [...form.mount.querySelectorAll<HTMLButtonElement>("[data-keypad-keys] button")].find((one) => one.textContent === key)!.click());
  await act(async () => form.mount.querySelector<HTMLButtonElement>('[aria-label="Edit percents"]')!.click());
  await tap("1");
  assert.deepEqual(form.picked.splice(0), ["1"]);
  await tap(".");
  await tap("5");
  assert.equal(form.field("First").value, "1.5");
  assert.deepEqual([form.picked, form.amount(), form.red()], [[null, null], "0", ["First percent"]]);
  assert.match(form.mount.querySelector('[role="alert"]')!.textContent!, /Use a whole number, 1 to 100/);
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

// Safari's blur names nothing for a pressed button; the press on the page still closes the line.
test("a press on the page is Done where the blur names nothing", async (t) => {
  const form = await page(t, (onPick) => <><AmountPresets onPick={onPick} /><button type="button">Buy</button><p>Elsewhere</p></>);
  await form.press("Edit");
  await form.type("First", "33");
  await act(async () => form.field("Second").click());
  await act(async () => form.field("First").blur());
  assert.deepEqual(form.values(), ["33", "50", "75"], "a blur to nowhere, a phone's keyboard closing, leaves it open");
  await form.focus(form.button("Buy"));
  assert.equal(form.words(), "33% 50% 75% Max Edit Buy", "the focus on another control closes it");
  await form.press("Edit");
  await form.type("Second", "60");
  await act(async () => form.mount.querySelector("p")!.click());
  assert.equal(form.words(), "33% 60% 75% Max Edit Buy");
  assert.deepEqual(form.kept(), [33, 60, 75]);
});

test("a letter never lands; a fraction or a sign stays as typed, so it never trades as another number", async (t) => {
  const form = await page(t, (onPick) => <Form onPick={onPick} />);
  await form.press("Edit");
  await form.type("First", "33");
  for (const text of ["33x", "1e1", " 5", "x"]) {
    await form.type("First", text);
    assert.deepEqual([form.values()[0], form.red(), form.amount()], ["33", [], "330"], `"${text}"`);
  }
  for (const text of ["1.", "1.5", "1,5", "-", "-1", "-100"]) {
    await form.type("First", text);
    assert.deepEqual([form.values()[0], form.red(), form.amount()], [text, ["First percent"], "0"], `"${text}"`);
  }
  await form.press("Done");
  assert.deepEqual(form.kept(), [25, 50, 75]);
});

// Astra, 2026-12-31: typing 150 left the 15% it passed through ready to trade.
test("zero or past 100 leaves no amount, turns red and says what can be typed; an emptied place waits quietly", async (t) => {
  const form = await page(t, (onPick) => <Form onPick={onPick} />);
  const said = () => form.mount.querySelector('[role="alert"]')?.textContent ?? null;
  await form.press("Edit");
  await form.type("Second", "60");
  for (const text of ["0", "00", "101", "150", "999"]) {
    await form.type("First", "15");
    assert.equal(form.amount(), "150");
    await form.type("First", text);
    assert.deepEqual([form.values()[0], form.red(), said(), form.amount()], [text, ["First percent"], "Use a whole number, 1 to 100", "0"], `"${text}"`);
    assert.equal(form.field("First").getAttribute("aria-describedby"), form.mount.querySelector('[role="alert"]')!.id);
  }
  await form.type("First", "");
  assert.deepEqual([form.red(), said(), form.field("First").placeholder, form.amount()], [[], null, "25", "0"]);
  await form.type("Third", "0");
  await form.press("Done");
  assert.deepEqual([form.words(), said(), form.kept()], ["25% 60% 75% Max Edit", null, [25, 60, 75]], "the empty and the red place keep what they had, the good one its own");
});

test("100 is Max: it fills the whole balance, is not red, and is never a pick of your own", async (t) => {
  const form = await page(t, (onPick) => <Form onPick={onPick} />);
  await form.press("Edit");
  await form.type("First", "100");
  assert.deepEqual([form.picked, form.amount(), form.red()], [["max"], "1000", []]);
  await form.press("Done");
  assert.deepEqual([form.words(), form.pressed()], ["25% 50% 75% Max Edit", "Max"]);
});

test("a percent that is already there fills the amount and is kept once; the other places keep theirs", async (t) => {
  const form = await page(t, (onPick) => <Form onPick={onPick} />);
  await form.press("Edit");
  await form.type("Third", "80");
  await form.type("First", "50");
  assert.deepEqual([form.amount(), form.red()], ["500", []]);
  await form.press("Done");
  assert.deepEqual([form.words(), form.pressed(), form.kept()], ["25% 50% 80% Max Edit", "50%", [25, 50, 80]]);
  await form.press("Edit");
  await form.type("First", "80");
  await form.type("Third", "25");
  await form.press("Done");
  assert.deepEqual(form.kept(), [80, 50, 25], "two that trade places both stay");
  await form.press("Edit");
  for (const place of ["First", "Second"]) await form.type(place, "33");
  await form.press("Done");
  assert.deepEqual(form.kept(), [33, 50, 25], "a new one typed twice stays in the first place");
  await form.press("Edit");
  await form.type("Second", "33");
  await form.type("Third", "50");
  await form.press("Done");
  assert.deepEqual(form.kept(), [33, 50, 25], "one that goes back takes its percent again");
});

test("only a place that was typed in is kept over what another tab saved meanwhile", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets onPick={onPick} />);
  await form.press("Edit");
  await form.type("Third", "90");
  document.cookie = presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, slippageBps: 300, percents: [10, 20, 30] }, false);
  await form.press("Done");
  assert.deepEqual([form.words(), form.kept()], ["10% 20% 90% Max Edit", [10, 20, 90]]);
});

test("a percent that is no news here still counts when another tab let go of it", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets onPick={onPick} />);
  await form.press("Edit");
  await form.type("First", "50");
  document.cookie = presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, percents: [10, 20, 30] }, false);
  await form.press("Done");
  assert.deepEqual([form.words(), form.kept()], ["50% 20% 30% Max Edit", [50, 20, 30]]);
  await form.press("Edit");
  for (const text of ["5", "50"]) await form.type("First", text);
  document.cookie = presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, percents: [10, 20, 30] }, false);
  await form.press("Done");
  assert.deepEqual([form.words(), form.kept()], ["50% 20% 30% Max Edit", [50, 20, 30]], "typed again, it is what the trader wants");
});

test("a line that only holds its place, or waits for the wallet, takes no press and keeps nothing", async (t) => {
  const form = await page(t, () => <AmountPresets />);
  const off = () => [...form.mount.querySelectorAll<HTMLElement>("button, input")].every((control) => control.matches(":disabled"));
  assert.equal(off(), true);
  await form.show(<Form />);
  assert.equal(off(), false);
  await form.press("Edit");
  await form.type("First", "33");
  await form.show(<Form disabled />);
  assert.equal(off(), true);
  await form.press("Done");
  await act(async () => document.body.click());
  assert.deepEqual([form.values(), form.kept()], [["33", "50", "75"], [25, 50, 75]]);
  await form.show(<Form />);
  await form.press("Done");
  assert.deepEqual(form.kept(), [33, 50, 75], "then it goes on where it was");
});

test("a pick with nothing behind it is off; the others are not", async (t) => {
  const form = await page(t, (onPick) => <AmountPresets off={(pick) => pick === "25"} onPick={onPick} />);
  await form.press("25%");
  await form.press("50%");
  assert.deepEqual(form.picked, ["50"]);
  await form.press("Edit");
  await form.type("Third", "25");
  assert.deepEqual(form.picked, ["50", null], "typed, it is off too");
});
