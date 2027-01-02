import type { ClipboardEvent, DragEvent, FormEvent } from "react";
import { decimalPoint, insertDecimal, isGrouped, readsTwoWays, type DecimalEdit } from "@blast/core/web/exact-amount.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";

/** Whether `text` is what an amount field may hold: a plain number, or one on its way ("1.", ".5"). */
const isPlain = (text: string) => /^\d*\.?\d*$/.test(text);

/** Which text a strict field takes. Any other empties it: the amount from before was not meant any more, and must not be left ready to send. */
type Reads = (text: string) => boolean;

const NOT_PLAIN: Refusal = { title: "That isn’t a plain number", sub: "The field is now empty. Use one like 1234.56." };

type Refusal = Readonly<{ title: string; sub: string }>;

/** Why `arriving` does not go in, for the trader; null when it does and leaves `text`. */
function refusal(arriving: string, text: string, reads: Reads): Refusal | null {
  if (readsTwoWays(arriving)) {
    const number = arriving.replace(/[^\d,]/g, "");
    return { title: `${number} can be read two ways`, sub: `The field is now empty. Use ${number.replace(",", "")} or ${number.replace(",", ".")}.` };
  }
  return reads(text) ? null : NOT_PLAIN;
}

/** One message, however often the same text is tried. */
const say = ({ title, sub }: Refusal) => showToast(title, { id: "amount-not-read", sub, tone: "neutral", life: 7_000 });

/**
 * A field's new text after an edit, without the field's own grouping and with a typed comma read as the decimal mark
 * (#1033): a comma-decimal phone keypad types `0,5`, which must never read as 5.
 */
export function decimalText(event: FormEvent<HTMLInputElement>): string {
  return joined(editOf(event));
}

/** What the browser put in the field, and around what. `typed` null: it does not say, or it took something out. */
function editOf(event: FormEvent<HTMLInputElement>): DecimalEdit & Readonly<{ typed: string | null }> {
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
    return { ...insertDecimal(before + own(input.value.slice(end)), before.length, before.length, typed), typed };
  }
  const whole = (read: string) => ({ before: "", read, after: "", typed: null });
  if (native.inputType?.startsWith("delete")) return whole(grouped ? input.value.replaceAll(",", "") : input.value);
  // The browser does not say what changed. Beside grouping, a comma could be either mark.
  return whole(grouped && !isGrouped(input.value) ? input.value : decimalPoint(input.value));
}

const joined = ({ before, read, after }: DecimalEdit) => before + read + after;

/**
 * An edit of a field that pays. A key goes in as it is typed, also one that makes no number: the button says what is
 * wrong with it. More than a key (autocorrect, a paste the browser made itself) is taken as a paste is. So no comma
 * but the field's own grouping is ever in the field, whatever is typed, taken out or put in after it.
 */
function strictText(event: FormEvent<HTMLInputElement>, reads: Reads): string {
  const edit = editOf(event);
  const text = joined(edit);
  if (edit.typed?.length === 1) return text;
  const { value } = event.currentTarget;
  // Taking out and undoing bring nothing new: the commas left are the field's own.
  const own = /^(?:delete|history)/.test((event.nativeEvent as InputEvent).inputType ?? "");
  const arriving = edit.typed ?? (own ? "" : value);
  const why = refusal(arriving, text, edit.typed === null ? (left) => !left.includes(",") : reads);
  if (why === null) return text;
  say(why);
  return "";
}

/**
 * A paste goes in over the real selection, read on its own: `1,500.00` over `500` is 1500, and `1,5` over `1,000` is
 * 1.5. With `reads`, one that would leave the field unreadable empties it.
 */
export function pasteDecimal(event: ClipboardEvent<HTMLInputElement>, apply: (text: string) => void, reads?: Reads): void {
  const pasted = event.clipboardData.getData("text");
  if (pasted === "") return;
  event.preventDefault();
  const input = event.currentTarget;
  put(input, pasted, insertDecimal(input.value, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, pasted), apply, reads);
}

function put(input: HTMLInputElement, arriving: string, edit: DecimalEdit, apply: (text: string) => void, reads: Reads | undefined): void {
  const why = reads ? refusal(arriving, joined(edit), reads) : null;
  if (why !== null) {
    say(why);
    return apply("");
  }
  apply(capped(input, edit));
  keepCaret(input, edit.after.length);
}

/**
 * A drop replaces the field: it has no caret to insert at, and an amount dragged into an amount field is the amount
 * meant. A drop with no digit, and the field's own text moved about inside it, change nothing. `reads`: see `pasteDecimal`.
 */
export function dropDecimal(event: DragEvent<HTMLInputElement>, apply: (text: string) => void, reads?: Reads): void {
  const dropped = event.dataTransfer.getData("text");
  if (dropped === "") return;
  event.preventDefault();
  const input = event.currentTarget;
  if (!/\d/.test(dropped)) return;
  if (input.ownerDocument.activeElement === input && input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0) === dropped) return;
  input.focus();
  put(input, dropped, insertDecimal(input.value, 0, input.value.length, dropped), apply, reads);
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
 * A paste that makes no number, or that reads two ways (`1,234`), empties the field and a message says why: with the
 * amount from before still in it, the next press would send that (Astra, 2026-12-31). `reads` says which text the field may hold after a paste, where that is more than a plain number
 * ("$1.5M"). `filter` is a bound to look by, where nothing is paid: `1,234` is grouping there, and the field judges the rest.
 *
 * `locked` is a field that holds still while its form counts or sends: a paste and a drop still reach a `readOnly`
 * field's handlers, where the browser itself would have ignored both.
 */
export function decimalFieldProps(apply: (text: string) => void, options?: Readonly<{ locked?: boolean; reads?: Reads; filter?: boolean }>) {
  const { locked = false, filter = false } = options ?? {};
  const reads = filter ? undefined : options?.reads ?? isPlain;
  return {
    onChange: (event: FormEvent<HTMLInputElement>) => {
      if (locked) return;
      const input = event.currentTarget;
      const behind = input.value.slice(input.selectionEnd ?? input.value.length).replaceAll(",", "").length;
      const text = reads ? strictText(event, reads) : decimalText(event);
      apply(text);
      keepCaret(input, behind);
    },
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      if (!locked) pasteDecimal(event, apply, reads);
    },
    onDrop: (event: DragEvent<HTMLInputElement>) => {
      if (!locked) dropDecimal(event, apply, reads);
    },
  };
}
