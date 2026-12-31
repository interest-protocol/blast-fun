import { isGrouped } from "@blast/core/web/exact-amount.ts";
import { createContext } from "react";

/** Whether the form has a keypad of its own (`Keypad`), so its number fields leave the phone's keyboard down. */
export const KeypadContext = createContext(false);

/** The keys that type. */
export type KeypadKey = `${number}` | ".";

/** A number field that a `Keypad` types in; `data-keypad` keeps the kind of number it takes (`FieldBoxInput`). */
export const KEYPAD_FIELD = "input[data-keypad]";

const canType = (field: HTMLInputElement) => !field.readOnly && !field.matches(":disabled");

/** The field a key goes to: the one in use, else the last one that was (`last`: a key pressed with a keyboard has the focus itself), else the form's first, its amount. */
export function keypadTarget(form: Element | null, last: Element | null): HTMLInputElement | null {
  if (!form) return null;
  const field = [form.ownerDocument.activeElement, last].find((each) => each?.matches(KEYPAD_FIELD) && form.contains(each)) ?? form.querySelector(KEYPAD_FIELD);
  return field instanceof HTMLInputElement && canType(field) ? field : null;
}

/** Writes over a stretch of the field as the browser does, so the field's own handler reads, checks and keeps it. */
function write(field: HTMLInputElement, text: string, start: number, end: number, inputType: string): void {
  field.setRangeText(text, start, end, "end");
  field.dispatchEvent(new InputEvent("input", { bubbles: true, data: text || null, inputType }));
}

/** What is picked in the field, or its caret. A field that is not in use is typed at its end. */
function caret(field: HTMLInputElement): readonly [number, number] {
  const end = field.value.length;
  if (field.ownerDocument.activeElement !== field) return [end, end];
  return [field.selectionStart ?? end, field.selectionEnd ?? end];
}

/**
 * Types one key. A second decimal mark, and a digit past the field's own length, do nothing. A whole number's field
 * gets its decimal mark too and says what is wrong with it: left out here, "1.5" would read, and trade, as 15.
 */
export function typeKey(field: HTMLInputElement, key: KeypadKey): void {
  const [start, end] = caret(field);
  const before = field.value.slice(0, start);
  const after = field.value.slice(end);
  if (key === ".") {
    if (before.includes(".") || after.includes(".")) return;
    write(field, before === "" ? "0." : ".", start, end, "insertText");
    return;
  }
  // "0" and then "5" is 5.
  const from = before === "0" && after === "" ? 0 : start;
  if (field.maxLength >= 0 && from + 1 + after.length > field.maxLength) return;
  write(field, key, from, end, "insertText");
}

/** Takes away what is picked, or the digit before the caret together with the grouping comma beside it. */
export function eraseKey(field: HTMLInputElement): void {
  const [start, end] = caret(field);
  if (start === 0 && end === 0) return;
  const from = start < end ? start : start - (field.value[start - 1] === "," && isGrouped(field.value) ? 2 : 1);
  write(field, "", Math.max(0, from), end, "deleteContentBackward");
}

export function clearField(field: HTMLInputElement): void {
  if (field.value !== "") write(field, "", 0, field.value.length, "deleteContentBackward");
}
