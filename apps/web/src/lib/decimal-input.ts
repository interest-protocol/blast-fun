import type { ClipboardEvent, DragEvent, FormEvent } from "react";
import { decimalPoint, insertDecimal } from "@blast/core/web/exact-amount.ts";

/**
 * An amount field's new text with a typed comma read as a decimal mark (#1033):
 * a comma-decimal phone keypad types `0,5`, which must never read as 5. Only the
 * typed or replacing text is read, from the input event and the caret, so the commas the
 * field already shows stay grouping.
 */
export function decimalText(event: FormEvent<HTMLInputElement>): string {
  const input = event.currentTarget;
  const native = event.nativeEvent as InputEvent;
  // Safari gives a replacement (autocorrect, a suggestion) in `dataTransfer`, not `data`.
  const typed = native.data ?? native.dataTransfer?.getData("text/plain") ?? null;
  if (!typed?.includes(",")) return input.value;
  const end = input.selectionEnd ?? input.value.length;
  const start = Math.max(0, end - typed.length);
  if (input.value.slice(start, end) !== typed) return input.value;
  return insertDecimal(input.value.slice(0, start) + input.value.slice(end), start, start, typed);
}

/**
 * Pastes with a comma go through `insertDecimal` over the real selection, so
 * `1,500` pasted over `500` is 1500 and `1,5` pasted over `1,000` is 1.5.
 * Pastes without a comma are left to the browser.
 */
export function pasteDecimal(event: ClipboardEvent<HTMLInputElement>, apply: (text: string) => void): void {
  const pasted = event.clipboardData.getData("text");
  if (!pasted.includes(",")) return;
  event.preventDefault();
  const input = event.currentTarget;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  const tail = input.value.length - end;
  const text = capped(input, insertDecimal(input.value, start, end, pasted), start, tail);
  keepCaret(input, text.length - tail, text);
  apply(text);
}

/**
 * Drops with a comma replace the field, read by `decimalPoint`: a drop has no
 * caret to insert at, and an amount dragged into an amount field is the amount
 * meant. Drops without a comma or a digit, and moves of the field's own text,
 * are left to the browser.
 */
export function dropDecimal(event: DragEvent<HTMLInputElement>, apply: (text: string) => void): void {
  const dropped = event.dataTransfer.getData("text");
  if (!dropped.includes(",") || !/\d/.test(dropped)) return;
  const input = event.currentTarget;
  // A move of the field's own text keeps its commas as the grouping they are.
  if (input.ownerDocument.activeElement === input && input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0) === dropped) return;
  event.preventDefault();
  input.focus();
  apply(capped(input, decimalPoint(dropped.trim()), 0, 0));
}

/**
 * Puts the caret back where the trader is typing once React has rewritten the
 * field's text, which would otherwise send it to the end: a comma typed into
 * `15` gives `1.5`, and the next digit must land where the comma went.
 * Skipped if the field has lost focus or changed again by then.
 */
export function keepCaret(input: HTMLInputElement, at: number, shown: string): void {
  const view = input.ownerDocument?.defaultView;
  if (!view) return;
  const caret = Math.max(0, Math.min(at, shown.length));
  view.requestAnimationFrame(() => {
    if (input.ownerDocument.activeElement === input && input.value === shown) input.setSelectionRange(caret, caret);
  });
}

/**
 * `maxLength` is the browser's cut on typed and pasted text, and it cuts the
 * text arriving, never the field: pasting `0,0` over the first zero of
 * `00001.25` in an eight-character box keeps the `.25` after the selection, so
 * a slippage draft of 1.25% does not become 1.2%. Text written past the browser
 * keeps to the same rule. `head` and `tail` are the field's own text on either
 * side of the arriving run.
 */
function capped(input: HTMLInputElement, text: string, head: number, tail: number): string {
  const over = input.maxLength >= 0 ? text.length - input.maxLength : 0;
  if (over <= 0) return text;
  const arriving = text.slice(head, text.length - tail);
  return text.slice(0, head) + arriving.slice(0, Math.max(0, arriving.length - over)) + text.slice(text.length - tail);
}

/**
 * The handlers an amount field needs so a comma is read as the decimal mark it
 * is on a comma keypad, whichever way the text arrives: typed, pasted or
 * dropped, with the caret left where the trader was typing. Every
 * `inputMode="decimal"` amount field spreads these, so no field is left
 * refusing `0,1` (#1033); `scripts/eslint/shared-controls.mjs` fails a field
 * that does not.
 *
 * `locked` is a field that holds still while its form counts or sends: a paste
 * and a drop still reach a `readOnly` field's handlers, where the browser
 * itself would have ignored both.
 *
 * A field may keep its own `onInput` with the three readers below instead
 * (`CoinTradeFields`), and reads a comma exactly the same way: `onInput` fires
 * on every edit, while React's `onChange` fires only where its value tracker
 * agrees the value changed — which the blast-mode panels' jsdom harness does
 * not, whichever way a test types. In a browser the two are the same here.
 */
export function decimalFieldProps(apply: (text: string) => void, options?: Readonly<{ locked?: boolean }>) {
  const locked = options?.locked ?? false;
  return {
    onChange: (event: FormEvent<HTMLInputElement>) => {
      if (locked) return;
      const input = event.currentTarget;
      const end = input.selectionEnd ?? input.value.length;
      const text = decimalText(event);
      if (text !== input.value) keepCaret(input, text.length - (input.value.length - end), text);
      apply(text);
    },
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      if (!locked) pasteDecimal(event, apply);
    },
    onDrop: (event: DragEvent<HTMLInputElement>) => {
      if (!locked) dropDecimal(event, apply);
    },
  };
}
