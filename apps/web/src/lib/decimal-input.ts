import type { ClipboardEvent, DragEvent, FormEvent } from "react";
import { decimalPoint, insertDecimal, isGrouped, type DecimalEdit } from "@blast/core/web/exact-amount.ts";

/**
 * An amount field's new text after an edit, without the field's own grouping and with a typed comma read as the
 * decimal mark (#1033): a comma-decimal phone keypad types `0,5`, which must never read as 5. Commas that are neither
 * stay, so the field refuses them instead of paying another number.
 */
export function decimalText(event: FormEvent<HTMLInputElement>): string {
  return settled(editedText(event));
}

/** The space before a comma that reads two ways goes with the comma: what is left reads one way. */
const settled = (text: string) => (text.includes(",") ? text : text.trimStart());

function editedText(event: FormEvent<HTMLInputElement>): string {
  const input = event.currentTarget;
  const native = event.nativeEvent as InputEvent;
  // React keeps the text it last wrote, the one from before this edit, as the field's default.
  const grouped = isGrouped(input.defaultValue);
  // Safari gives a replacement (autocorrect, a suggestion) in `dataTransfer`, not `data`.
  const typed = native.data ?? native.dataTransfer?.getData("text/plain") ?? null;
  const end = input.selectionEnd ?? input.value.length;
  const start = end - (typed?.length ?? 0);
  if (typed && start >= 0 && input.value.slice(start, end) === typed) {
    const own = (part: string) => (grouped ? part.replaceAll(",", "") : part);
    const before = own(input.value.slice(0, start));
    return joined(insertDecimal(before + own(input.value.slice(end)), before.length, before.length, typed));
  }
  if (native.inputType?.startsWith("delete")) {
    if (grouped) return input.value.replaceAll(",", "");
    // What a deletion leaves is no grouping of ours, though it may look like it.
    return isGrouped(input.value) ? decimalPoint(input.value) : input.value;
  }
  // The browser does not say what changed. Beside grouping, a comma could be either mark.
  if (grouped) return isGrouped(input.value) ? input.value.replaceAll(",", "") : input.value;
  return decimalPoint(input.value);
}

const joined = ({ before, read, after }: DecimalEdit) => settled(before + read + after);

/** A paste goes in over the real selection, read on its own: `1,500.00` over `500` is 1500, and `1,5` over `1,000` is 1.5. */
export function pasteDecimal(event: ClipboardEvent<HTMLInputElement>, apply: (text: string) => void): void {
  const pasted = event.clipboardData.getData("text");
  if (pasted === "") return;
  event.preventDefault();
  const input = event.currentTarget;
  const edit = insertDecimal(input.value, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, pasted);
  apply(capped(input, edit));
  keepCaret(input, edit.after.length);
}

/**
 * A drop replaces the field: it has no caret to insert at, and an amount dragged into an amount field is the amount
 * meant. A drop with no digit, and the field's own text moved about inside it, change nothing.
 */
export function dropDecimal(event: DragEvent<HTMLInputElement>, apply: (text: string) => void): void {
  const dropped = event.dataTransfer.getData("text");
  if (dropped === "") return;
  event.preventDefault();
  const input = event.currentTarget;
  if (!/\d/.test(dropped)) return;
  if (input.ownerDocument.activeElement === input && input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0) === dropped) return;
  input.focus();
  apply(capped(input, insertDecimal(input.value, 0, input.value.length, dropped)));
}

/**
 * Puts the caret back where the trader is typing once React has written the field's text, which sends it to the end:
 * after `1` in `123`, a 4 and then a 5 must make `14,523`. `after` counts the characters behind the caret without
 * grouping, which the field may have set anew. It runs before the next key can land.
 */
export function keepCaret(input: HTMLInputElement, after: number): void {
  queueMicrotask(() => {
    if (input.ownerDocument.activeElement !== input) return;
    let at = input.value.length;
    for (let left = after; left > 0 && at > 0; at -= 1) if (input.value[at - 1] !== ",") left -= 1;
    if (input.selectionStart !== at || input.selectionEnd !== at) input.setSelectionRange(at, at);
  });
}

/**
 * `maxLength` is the browser's cut on typed and pasted text, and it cuts the text arriving, never the field: pasting
 * `0,0` over the first zero of `00001.25` in an eight-character box keeps the `.25` after the selection, so a slippage
 * draft of 1.25% does not become 1.2%. Text written past the browser keeps to the same rule.
 */
function capped(input: HTMLInputElement, { before, read, after }: DecimalEdit): string {
  const over = input.maxLength >= 0 ? before.length + read.length + after.length - input.maxLength : 0;
  return joined({ before, read: over > 0 ? read.slice(0, Math.max(0, read.length - over)) : read, after });
}

/**
 * The handlers every amount field needs, so what is on screen is the number that was meant whichever way it arrives:
 * typed, pasted or dropped, with the caret where the trader was typing. Every `inputMode="decimal"` field spreads these;
 * `scripts/eslint/shared-controls.mjs` fails one that does not.
 *
 * `locked` is a field that holds still while its form counts or sends: a paste and a drop still reach a `readOnly`
 * field's handlers, where the browser itself would have ignored both.
 */
export function decimalFieldProps(apply: (text: string) => void, options?: Readonly<{ locked?: boolean }>) {
  const locked = options?.locked ?? false;
  return {
    onChange: (event: FormEvent<HTMLInputElement>) => {
      if (locked) return;
      const input = event.currentTarget;
      const behind = input.value.slice(input.selectionEnd ?? input.value.length).replaceAll(",", "").length;
      apply(decimalText(event));
      keepCaret(input, behind);
    },
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      if (!locked) pasteDecimal(event, apply);
    },
    onDrop: (event: DragEvent<HTMLInputElement>) => {
      if (!locked) dropDecimal(event, apply);
    },
  };
}
