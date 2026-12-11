import assert from "node:assert/strict";
import test from "node:test";
import type { ClipboardEvent, DragEvent, FormEvent } from "react";

import { decimalFieldProps, decimalText, dropDecimal, pasteDecimal } from "./decimal-input.ts";

const field = (value: string, start = value.length, end = start) => ({ value, selectionStart: start, selectionEnd: end }) as HTMLInputElement;

const typed = (value: string, data: string | null, caret = value.length, replacement?: string) =>
  decimalText({ currentTarget: field(value, caret), nativeEvent: { data, dataTransfer: replacement === undefined ? null : { getData: () => replacement } } } as unknown as FormEvent<HTMLInputElement>);

const pasted = (value: string, text: string, start = 0, end = value.length) => {
  let applied: string | null = null;
  let prevented = false;
  pasteDecimal({ currentTarget: field(value, start, end), clipboardData: { getData: () => text }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent<HTMLInputElement>, (text) => { applied = text; });
  return { applied, prevented };
};

// Fails if a comma-decimal keypad's comma is dropped (#1033), or if the field's own grouping is re-read when a digit is typed after it.
test("decimalText reads only the typed text at the caret", () => {
  assert.equal(typed("0,", ","), "0.");
  assert.equal(typed("1,000,", ","), "1,000.");
  assert.equal(typed("1,0005", "5"), "1,0005");
  assert.equal(typed("1,0", ",", 2), "1.0");
  assert.equal(typed("1,000", null), "1,000", "a deletion has no data");
  assert.equal(typed("1,0", ",", 3), "1,0", "data that does not end at the caret is left alone");
  assert.equal(typed("2,5", null, 3, "2,5"), "2.5", "Safari's replacement text comes in dataTransfer");
  assert.equal(typed("1,000", null, 5, "000"), "1,000", "a replacement without a comma keeps the field's grouping");
});

// Fails if a paste is read against the text it replaces (`500` → `1,500` must be 1500, `1,000` → `1,5` must be 1.5).
test("pasteDecimal reads the pasted text over the real selection", () => {
  assert.deepEqual(pasted("500", "1,500"), { applied: "1500", prevented: true });
  assert.deepEqual(pasted("1,000", "1,5"), { applied: "1.5", prevented: true });
  assert.deepEqual(pasted("1,000", "1,000,000"), { applied: "1000000", prevented: true });
  assert.deepEqual(pasted("", "0,5"), { applied: "0.5", prevented: true });
  assert.deepEqual(pasted("12", "5"), { applied: null, prevented: false }, "a paste without a comma is the browser's");
  // The browser cuts a paste at the field's `maxLength` (the slippage box allows 8); text written past it must too.
  let capped: string | null = null;
  const limited = { value: "", selectionStart: 0, selectionEnd: 0, maxLength: 8 } as HTMLInputElement;
  pasteDecimal({ currentTarget: limited, clipboardData: { getData: () => "0,123456789" }, preventDefault: () => undefined } as unknown as ClipboardEvent<HTMLInputElement>, (text) => { capped = text; });
  assert.equal(capped, "0.123456");
  // The cut falls on the arriving text, never on the field: replacing the leading zero of a 1.25% slippage
  // draft must not take its `.25` with it, or the box quotes 1.2% (#567 review).
  let kept: string | null = null;
  const box = { value: "00001.25", selectionStart: 0, selectionEnd: 1, maxLength: 8 } as HTMLInputElement;
  pasteDecimal({ currentTarget: box, clipboardData: { getData: () => "0,0" }, preventDefault: () => undefined } as unknown as ClipboardEvent<HTMLInputElement>, (text) => { kept = text; });
  assert.equal(kept, "00001.25");
});

// Fails if a comma typed into the middle of a figure sends the caret to the end, where the next digit lands in the wrong place.
test("the caret stays where the trader is typing", () => {
  const frames: (() => void)[] = [];
  const input: Record<string, unknown> = {
    value: "1,5", selectionStart: 2, selectionEnd: 2,
    setSelectionRange: (start: number) => { input.caret = start; },
  };
  input.ownerDocument = { activeElement: input, defaultView: { requestAnimationFrame: (run: () => void) => frames.push(run) } };
  let applied = "";
  decimalFieldProps((text) => { applied = text; input.value = text; })
    .onChange({ currentTarget: input, nativeEvent: { data: ",", dataTransfer: null } } as unknown as FormEvent<HTMLInputElement>);
  assert.equal(applied, "1.5");
  for (const frame of frames) frame();
  assert.equal(input.caret, 2, "right after the point the comma became, not at the end of the figure");
});

const dropped = (value: string, text: string, selected?: readonly [number, number]) => {
  let applied: string | null = null;
  let prevented = false;
  const [start, end] = selected ?? [value.length, value.length];
  const input: Record<string, unknown> = { value, selectionStart: start, selectionEnd: end, focus: () => undefined };
  input.ownerDocument = { activeElement: selected ? input : null };
  dropDecimal({ currentTarget: input, dataTransfer: { getData: () => text }, preventDefault: () => { prevented = true; } } as unknown as DragEvent<HTMLInputElement>, (text) => { applied = text; });
  return { applied, prevented };
};

// Fails if a dragged-in `0,5` reads as 5, or a dropped amount is read against the grouping of the text it replaces.
test("dropDecimal replaces the field with the dropped amount, read by the same rule", () => {
  assert.deepEqual(dropped("", "0,5"), { applied: "0.5", prevented: true });
  assert.deepEqual(dropped("1,000", "1,5"), { applied: "1.5", prevented: true });
  assert.deepEqual(dropped("500", " 1,500 "), { applied: "1500", prevented: true });
  assert.deepEqual(dropped("12", "5"), { applied: null, prevented: false }, "a drop without a comma is the browser's");
  assert.deepEqual(dropped("12", "Hello, world"), { applied: null, prevented: false }, "a drop with no digit is the browser's");
  assert.deepEqual(dropped("12,345", ",3", [2, 4]), { applied: null, prevented: false }, "moving the field's own text keeps its grouping");
});

// Fails if an amount field's handlers stop reading a comma keypad's decimal mark (#1033).
test("decimalFieldProps reads typing, pastes and drops through the same rule", () => {
  let applied: string | null = null;
  const props = decimalFieldProps((text) => { applied = text; });
  props.onChange({ currentTarget: field("0,"), nativeEvent: { data: ",", dataTransfer: null } } as unknown as FormEvent<HTMLInputElement>);
  assert.equal(applied, "0.");
  props.onPaste({ currentTarget: field(""), clipboardData: { getData: () => "0,5" }, preventDefault: () => undefined } as unknown as ClipboardEvent<HTMLInputElement>);
  assert.equal(applied, "0.5");
  const input: Record<string, unknown> = { value: "", selectionStart: 0, selectionEnd: 0, focus: () => undefined };
  input.ownerDocument = { activeElement: null };
  props.onDrop({ currentTarget: input, dataTransfer: { getData: () => "1,5" }, preventDefault: () => undefined } as unknown as DragEvent<HTMLInputElement>);
  assert.equal(applied, "1.5");
});

// Fails if a locked field (counting or sending) still takes text; the browser ignores all three on a read-only field.
test("decimalFieldProps writes nothing while the field is locked", () => {
  let applied: string | null = null;
  const props = decimalFieldProps((text) => { applied = text; }, { locked: true });
  props.onChange({ currentTarget: field("0,"), nativeEvent: { data: ",", dataTransfer: null } } as unknown as FormEvent<HTMLInputElement>);
  let prevented = false;
  props.onPaste({ currentTarget: field(""), clipboardData: { getData: () => "0,5" }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent<HTMLInputElement>);
  assert.equal(applied, null);
  assert.equal(prevented, false, "the browser's own handling of a read-only paste is left alone");
});
