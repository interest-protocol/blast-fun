import assert from "node:assert/strict";
import test from "node:test";
import type { ClipboardEvent, DragEvent, FormEvent } from "react";

import { decimalFieldProps, decimalText, dropDecimal, pasteDecimal } from "./decimal-input.ts";

const field = (value: string, start = value.length, end = start, defaultValue = value) =>
  ({ value, defaultValue, selectionStart: start, selectionEnd: end, ownerDocument: { activeElement: null } }) as unknown as HTMLInputElement;

/** The field reads `value` after an edit that left the caret at `caret`; before it, it read `before`. */
const typed = (before: string, value: string, data: string | null, caret = value.length, native: object = {}) =>
  decimalText({ currentTarget: field(value, caret, caret, before), nativeEvent: { data, dataTransfer: null, ...native } } as unknown as FormEvent<HTMLInputElement>);

const pasted = (value: string, text: string, start = 0, end = value.length, maxLength = -1) => {
  let applied: string | null = null;
  pasteDecimal({ currentTarget: Object.assign(field(value, start, end), { maxLength }), clipboardData: { getData: () => text }, preventDefault: () => undefined } as unknown as ClipboardEvent<HTMLInputElement>, (next) => { applied = next; });
  return applied;
};

// Fails if a comma-decimal keypad's comma is dropped (#1033), or if the field's own grouping is re-read when a digit is typed after it.
test("decimalText reads what was typed at the caret, and takes the field's own grouping out", () => {
  assert.equal(typed("0", "0,", ","), "0.");
  assert.equal(typed("1,000", "1,000,", ","), "1000.");
  assert.equal(typed("1,000", "1,0005", "5"), "10005");
  assert.equal(typed("10", "1,0", ",", 2), "1.0");
  assert.equal(typed("", "2,5", null, 3, { dataTransfer: { getData: () => "2,5" } }), "2.5", "Safari's replacement text comes in dataTransfer");
  const erased = { inputType: "deleteContentBackward" };
  assert.equal(typed("1,234", "1,23", null, 4, erased), "123", "a deletion leaves stale grouping behind");
  assert.equal(typed("1,234,567", "1,267", null, 3, erased), "1267");
  assert.equal(typed("1,2,3", "1,2,", null, 4, erased), "1,2,", "commas that were never grouping are not taken for it");
});

test("an edit the browser does not explain is read whole, and refused where a comma could be either mark", () => {
  assert.deepEqual([typed("", "1,500", null), typed("1,000", "2,000", null), typed("", "0,5", null)], [" 1,500", "2000", "0.5"]);
  assert.deepEqual([typed("1,234", "1,2345", null), typed("", "1,2,3", null)], ["1,2345", "1,2,3"]);
  assert.equal(typed("10", "1,0", ",", 3), "1.0", "data that does not end at the caret explains nothing");
});

// Fails if a paste is read against the text it replaces (`500` → `1,500` must be 1500, `1,000` → `1,5` must be 1.5).
test("pasteDecimal reads the pasted text over the real selection", () => {
  assert.deepEqual([pasted("500", "1,500.5"), pasted("1,000", "1,5"), pasted("1,000", "1,000,000"), pasted("", "0,5"), pasted("12", " 5 ")], ["1500.5", "1.5", "1000000", "0.5", "5"]);
  assert.equal(pasted("1,234", "5", 5), "12345");
  assert.equal(pasted("12", ""), null, "an empty clipboard is no edit");
  // Astra, 2026-12-31: a decimal 1,234 paid 1,234. It stands there with a space before it, which goes with the comma.
  assert.deepEqual([pasted("500", "1,234"), pasted("5", "1,234", 1)], [" 1,234", "5 1,234"]);
  const erase = (before: string, after: string, caret: number) => typed(before, after, null, caret, { inputType: "deleteContentBackward" });
  assert.deepEqual([erase(" 1,234", " 1234", 2), erase(" 1,234", " 1,23", 5), erase(" 1,234", "1,234", 0)], ["1234", " 1,23", " 1,234"]);
  assert.equal(typed(" 1,234", " 1,2345", "5"), " 1,2345");
  // Astra, 2026-12-31: 1,5 pasted over the 9 of 9.00 made 15.00, and 1,2,3 made 12.3.
  assert.equal(pasted("9.00", "1,5", 0, 1), "1.5.00");
  assert.deepEqual(["1,2,3", "1,2.3", "1 234,56"].map((text) => pasted("", text)), ["1,2,3", "1,2.3", "1 234,56"]);
  // The browser cuts a paste at the field's `maxLength` (the slippage box allows 8); text written past it must too.
  assert.equal(pasted("", "0,123456789", 0, 0, 8), "0.123456");
  // The cut falls on the arriving text, never on the field: replacing the leading zero of a 1.25% slippage
  // draft must not take its `.25` with it, or the box quotes 1.2% (#567 review).
  assert.equal(pasted("00001.25", "0,0", 0, 1, 8), "00001.25");
});

const dropped = (value: string, text: string, selected?: readonly [number, number]) => {
  let applied: string | null = null;
  const [start, end] = selected ?? [value.length, value.length];
  const input: Record<string, unknown> = { value, selectionStart: start, selectionEnd: end, focus: () => undefined };
  input.ownerDocument = { activeElement: selected ? input : null };
  dropDecimal({ currentTarget: input, dataTransfer: { getData: () => text }, preventDefault: () => undefined } as unknown as DragEvent<HTMLInputElement>, (next) => { applied = next; });
  return applied;
};

// Fails if a dragged-in `0,5` reads as 5, or a dropped amount is read against the grouping of the text it replaces.
test("dropDecimal replaces the field with the dropped amount, read by the same rule", () => {
  assert.deepEqual([dropped("", "0,5"), dropped("1,000", "1,5"), dropped("500", " 1,500.5 "), dropped("12", "5")], ["0.5", "1.5", "1500.5", "5"]);
  assert.equal(dropped("12", "1,500"), " 1,500", "it reads two ways");
  assert.equal(dropped("12", "Hello, world"), null, "a drop with no digit changes nothing");
  assert.equal(dropped("12,345", ",3", [2, 4]), null, "nor does the field's own text moved about in it");
});

// Fails if an amount field's handlers stop reading a comma keypad's decimal mark (#1033).
test("decimalFieldProps reads typing, pastes and drops through the same rule", () => {
  let applied: string | null = null;
  const props = decimalFieldProps((text) => { applied = text; });
  props.onChange({ currentTarget: field("0,", 2, 2, "0"), nativeEvent: { data: ",", dataTransfer: null } } as unknown as FormEvent<HTMLInputElement>);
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
  props.onChange({ currentTarget: field("0,", 2, 2, "0"), nativeEvent: { data: ",", dataTransfer: null } } as unknown as FormEvent<HTMLInputElement>);
  let prevented = false;
  props.onPaste({ currentTarget: field(""), clipboardData: { getData: () => "0,5" }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent<HTMLInputElement>);
  assert.equal(applied, null);
  assert.equal(prevented, false, "the browser's own handling of a read-only paste is left alone");
});
