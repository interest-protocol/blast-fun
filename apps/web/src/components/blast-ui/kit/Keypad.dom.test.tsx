import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
Object.assign(globalThis, { InputEvent: window.InputEvent });
const { act, useEffect, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { KeypadExample } = await import("./Keypad.example.client.tsx");
const { FieldBox, FieldBoxInput } = await import("./Field.tsx");
const { Keypad } = await import("./Keypad.tsx");
const { KeypadContext } = await import("./keypad-field.ts");
const { decimalFieldProps } = await import("#web/lib/decimal-input.ts");

/** An order's form: an amount of 50 and a market cap of 900 over one pad. */
function TwoFields() {
  const root = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState(["50", "900"]);
  return <KeypadContext value>
    <div ref={root}>
      {values.map((value, at) => <FieldBox key={at} surface="toolbar"><FieldBoxInput aria-label={`Field ${at}`} inputMode="decimal" value={value}
        {...decimalFieldProps((next) => setValues((now) => now.map((one, index) => index === at ? next : one)))} /></FieldBox>)}
      <Keypad form={() => root.current} />
    </div>
  </KeypadContext>;
}

/** The pad under a field that starts at 50, and the ways to press a key. */
async function pad(t: import("node:test").TestContext, disabled = false, still?: () => boolean, form = <KeypadExample disabled={disabled} still={still} />) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(form));
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const field = container.querySelector("input")!;
  const key = (name: string) => [...container.querySelectorAll<HTMLButtonElement>("[data-keypad-keys] button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent) === name)!;
  const point = (name: string, type: string, at: Partial<PointerEventInit> = {}) => act(async () => {
    key(name).dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: (at.pointerId ?? 1) === 1, clientX: 20, clientY: 20, ...at }));
  });
  const click = (name: string, detail = 0) => act(async () => { key(name).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail })); });
  /** A finger's whole press, with the click a browser sends after it. */
  const tap = async (...names: string[]) => {
    for (const name of names) { await point(name, "pointerdown"); await point(name, "pointerup"); await click(name, 1); }
  };
  const values = () => [...container.querySelectorAll("input")].map((one) => one.value);
  const focus = (at: number) => act(async () => container.querySelectorAll("input")[at]!.focus());
  return { field, key, point, click, tap, values, focus };
}

test("each key types once, through the field's own rules, and the phone's keyboard stays down", async (t) => {
  const { field, tap } = await pad(t);
  assert.equal(field.inputMode, "none");
  await tap("1", "Decimal point", "5", "Decimal point", "0");
  assert.equal(field.value, "501.50", "one decimal mark");
  await tap("Delete", "Delete", "Delete");
  assert.equal(field.value, "501");
  assert.notEqual(document.activeElement, field, "a key never takes the focus");
});

test("an empty amount takes a decimal mark as 0., and a leading 0 gives way", async (t) => {
  const { field, tap } = await pad(t);
  await tap("Delete", "Delete", "Decimal point", "2");
  assert.equal(field.value, "0.2");
  await tap("Delete", "Delete", "7");
  assert.equal(field.value, "7");
});

test("a field in use is typed at its caret", async (t) => {
  const { field, tap } = await pad(t);
  await act(async () => { field.focus(); field.setSelectionRange(1, 1); });
  await tap("3");
  assert.equal(field.value, "530");
  await act(async () => field.setSelectionRange(0, 3));
  await tap("8");
  assert.equal(field.value, "8", "what is picked is written over");
});

test("two thumbs down at once both count, and a finger that slides pulls the sheet instead", async (t) => {
  const { field, point, tap } = await pad(t);
  await point("1", "pointerdown", { pointerId: 1 });
  await point("2", "pointerdown", { pointerId: 2 });
  await point("1", "pointerup", { pointerId: 1 });
  await point("2", "pointerup", { pointerId: 2 });
  assert.equal(field.value, "5012");
  await point("3", "pointerdown");
  await point("3", "pointermove", { clientY: 60 });
  await point("3", "pointerup", { clientY: 60 });
  assert.equal(field.value, "5012");
  await tap("3");
  assert.equal(field.value, "50123");
});

// Astra, 2026-12-30: keys typed as they lifted, so 1 then 2 pressed over each other came out as 21.
test("keys pressed over each other type in the order they went down, once each", async (t) => {
  const { field, point, click } = await pad(t);
  await point("1", "pointerdown", { pointerId: 1 });
  await point("2", "pointerdown", { pointerId: 2 });
  assert.equal(field.value, "501", "the next key ends the one before it");
  await point("2", "pointerup", { pointerId: 2 });
  await point("1", "pointerup", { pointerId: 1 });
  await click("1", 1);
  assert.equal(field.value, "5012");
  await point("Delete", "pointerdown", { pointerId: 1 });
  await point("7", "pointerdown", { pointerId: 2 });
  await point("7", "pointerup", { pointerId: 2 });
  assert.equal(field.value, "5017");
});

// Astra, 2026-12-31: press 1, lose its release, press 2, and the field said 12.
for (const [name, pointerId] of [["a mouse", 1], ["a new touch", 7]] as const) {
  test(`a key whose release was never seen is dropped when ${name} presses the next one`, async (t) => {
    const { field, point } = await pad(t);
    await point("1", "pointerdown");
    await point("2", "pointerdown", { pointerId, isPrimary: true });
    assert.equal(field.value, "50", "the lost key types nothing");
    await point("2", "pointerup", { pointerId, isPrimary: true });
    await point("1", "pointerup");
    assert.equal(field.value, "502");
  });
}

test("a lost Delete never clears the amount after the next key", async (t) => {
  const { field, point } = await pad(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await point("Delete", "pointerdown");
  await point("2", "pointerdown", { pointerId: 7, isPrimary: true });
  await point("2", "pointerup", { pointerId: 7, isPrimary: true });
  await act(async () => t.mock.timers.tick(500));
  assert.equal(field.value, "502");
});

test("a mouse that lets go beside its key types nothing, then or later", async (t) => {
  const { field, key, point } = await pad(t);
  await point("1", "pointerdown");
  // React reads a leave from the pointer going out to another element.
  await act(async () => { key("1").dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true, pointerId: 1, relatedTarget: document.body })); });
  await point("1", "pointerup");
  assert.equal(field.value, "50");
});

test("a keyboard and a screen reader press keys by a click", async (t) => {
  const { field, click } = await pad(t);
  await click("4");
  await click("4");
  assert.equal(field.value, "5044");
});

test("Delete held clears the amount once", async (t) => {
  const { field, point, click } = await pad(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await point("Delete", "pointerdown");
  await act(async () => t.mock.timers.tick(500));
  assert.equal(field.value, "");
  await point("Delete", "pointerup");
  await click("Delete", 1);
  assert.equal(field.value, "");
});

test("no key types while the wallet is asked", async (t) => {
  const { field, tap, click } = await pad(t, true);
  await tap("4", "Delete");
  await click("4");
  assert.equal(field.value, "50");
});

test("a key that goes down while nothing may be typed does nothing, even when it lifts later", async (t) => {
  let still = true;
  const { field, point, click, tap } = await pad(t, false, () => still);
  await point("4", "pointerdown");
  still = false;
  await point("4", "pointerup");
  await click("4", 1);
  assert.equal(field.value, "50");
  await tap("4");
  assert.equal(field.value, "504");
});

// Astra, 2026-12-31: a key chose its field as it lifted, so 1 pressed in one field could land in another.
test("a key types in the field that was in use when it went down, or nowhere", async (t) => {
  const { point, click, tap, values, focus } = await pad(t, false, undefined, <TwoFields />);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await focus(0);
  await point("1", "pointerdown");
  await focus(1);
  await point("1", "pointerup");
  await click("1", 1);
  assert.deepEqual(values(), ["50", "900"]);
  await tap("1");
  assert.deepEqual(values(), ["50", "9001"], "the next key goes where the trader is now");
  await point("Delete", "pointerdown");
  await focus(0);
  await act(async () => t.mock.timers.tick(500));
  await point("Delete", "pointerup");
  assert.deepEqual(values(), ["50", "9001"], "a held Delete clears neither");
});

// Astra, 2026-12-31: Buy and Sell share the amount's field, so a digit held over the switch landed on the other side.
test("a key still down when the form turns to another payment types nothing, by its lift, its click or the next finger", async (t) => {
  let turn!: (types: string) => void;
  function Sides() {
    const root = useRef<HTMLDivElement>(null);
    const [value, setValue] = useState("50");
    const [types, setTypes] = useState("buy SUI");
    useEffect(() => { turn = setTypes; }, []);
    return <KeypadContext value><div ref={root}><FieldBoxInput aria-label="Amount" inputMode="decimal" value={value} {...decimalFieldProps(setValue)} /><Keypad form={() => root.current} types={types} /></div></KeypadContext>;
  }
  const { field, point, click, tap } = await pad(t, false, undefined, <Sides />);
  await point("7", "pointerdown");
  await act(async () => turn("sell PIP"));
  await point("7", "pointerup");
  await click("7", 1);
  assert.equal(field.value, "50");
  await point("8", "pointerdown");
  await act(async () => turn("buy USDC"));
  await tap("9");
  await point("8", "pointerup", { pointerId: 2 });
  assert.equal(field.value, "509");
});

test("a key pressed with a keyboard has the focus itself, and types in the field that had it last", async (t) => {
  const { key, click, values, focus } = await pad(t, false, undefined, <TwoFields />);
  await focus(1);
  await act(async () => key("7").focus());
  await click("7");
  await click("7");
  assert.deepEqual(values(), ["50", "90077"]);
});
