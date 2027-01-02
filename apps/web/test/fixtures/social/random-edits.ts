/** Seeded edits of an amount field, as a browser makes them, and a reading of what the field shows that shares nothing with the app's own parser. */

/** Pastes that read one way, with the number they mean, and pastes that read two ways or none. */
const PASTES = [["1,5", "1.5"], ["0,5", "0.5"], ["1,500", null], ["1,234", null], ["1,2 4", null], ["1,500,000", "1500000"], ["1.234,56", "1234.56"], ["1,234.5", "1234.5"], ["12", "12"], [" 7 ", "7"], ["1,2,3", null], ["1,2.3", null], ["1 234,56", null], ["1.2.", null], ["-5", null], ["1e3", null], ["abc", null]] as const;

/** Numbers in [0, n), the same for the same seed (mulberry32). */
export function dice(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % n;
  };
}

/** The atoms a person reads in `text`: digits, whole thousands groups and one point, in at most `decimals` places. Null when it is no such number, ends in its point, or is more than Sui counts. */
export function shownAtoms(text: string, decimals: number): bigint | null {
  const parts = /^(\d*|\d{1,3}(?:,\d{3})+)(?:\.(\d*))?$/.exec(text.trim());
  const [whole, places] = [parts?.[1] ?? "", parts?.[2] ?? ""];
  if (whole + places === "" || parts?.[2] === "" || places.length > decimals) return null;
  const atoms = BigInt(whole.replaceAll(",", "") + places.padEnd(decimals, "0"));
  return atoms < 2n ** 64n ? atoms : null;
}

/** What the field must hold after an edit: `text` once its grouping is out, with `behind` of its characters after the caret (null: the caret says nothing). Null text: anything that is no amount. `cleared`: a paste that did not go in, and emptied the field. */
export type Meant = Readonly<{ did: string; text: string | null; behind: number | null; cleared?: boolean }>;

const plain = (text: string) => text.replaceAll(",", "");
/** A space after the number is nothing yet: only what is typed behind it makes two numbers. */
const readable = (text: string) => /^(\d*|\d{1,3}(,\d{3})+)(\.\d*)?\s*$/.test(text);
/** As the field writes it: no idle zero in front, and one before a leading point. */
const written = (text: string) => (/^\d*(\.\d*)?$/.test(text) ? text.replace(/^0+(?=\d)/, "").replace(/^\./, "0.") : text);

/** What the field shows for `whole`, or null when that is no number. */
function meant(whole: string): string | null {
  const text = written(whole.trimStart());
  return readable(text) ? text : null;
}

/** Text put over a stretch of the field, as a browser does it. */
function native(input: HTMLInputElement, text: string, from: number, to: number, inputType: string): void {
  const { InputEvent } = input.ownerDocument.defaultView as unknown as { InputEvent: typeof globalThis.InputEvent };
  input.setRangeText(text, from, to, "end");
  input.dispatchEvent(new InputEvent("input", { bubbles: true, data: text || null, inputType }));
}

/** What an edit goes over, and the digits before and behind it. */
type Place = Readonly<{ start: number; end: number; before: string; after: string; at: string }>;

function type(input: HTMLInputElement, key: string, { start, end, before, after, at }: Place): Meant {
  // A comma over a grouping comma changes nothing on screen, so no page hears of it.
  const same = key === "," && input.value.slice(start, end) === key;
  native(input, key, start, end, "insertText");
  return { did: `type ${key} ${at}`, text: meant(before + (same ? "" : key.replace(",", ".")) + after), behind: after.length };
}

/** Backspace beside a comma takes the comma, and the field writes it back. */
function erase(input: HTMLInputElement, { start, end, before, after, at }: Place): Meant {
  const from = start === end ? start - 1 : start;
  const left = start === end ? plain(input.value.slice(0, from)) : before;
  native(input, "", from, end, "deleteContentBackward");
  return { did: `delete ${at}`, text: meant(left + after), behind: after.length };
}

function paste(input: HTMLInputElement, [text, means]: (typeof PASTES)[number], { start, end, before, after, at }: Place): Meant {
  const { Event } = input.ownerDocument.defaultView as unknown as { Event: typeof globalThis.Event };
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  input.dispatchEvent(event);
  if (!event.defaultPrevented) native(input, text, start, end, "insertFromPaste");
  // A space beside other digits keeps the two numbers apart.
  const read = means !== null && /\s/.test(text) && before + after !== "" ? text : means;
  const whole = read === null ? null : before + read + after;
  const did = `paste "${text}" ${at}`;
  // Only a paste that leaves a plain number goes in. Any other empties the field.
  if (whole === null || !/^\d*\.?\d*$/.test(whole)) return { did, text: "", behind: null, cleared: true };
  return { did, text: meant(whole), behind: after.length };
}

/** Where the next edit goes. Half of them go on at the end, where most typing is. */
function place(input: HTMLInputElement, roll: (n: number) => number): Place {
  const { value } = input;
  const caret = roll(value.length + 1);
  const picked = roll(4) === 0 ? roll(value.length + 1) : caret;
  const [start, end] = roll(2) === 0 ? [value.length, value.length] : [Math.min(caret, picked), Math.max(caret, picked)];
  input.setSelectionRange(start, end);
  return { start, end, before: plain(value.slice(0, start)), after: plain(value.slice(end)), at: `at ${start}-${end} of "${value}"` };
}

/** Makes one edit in `input`, which must have the focus, and says what it was meant to leave. A field that is no number any more is mostly put right, and now and then emptied, as a person would. */
export function randomEdit(input: HTMLInputElement, roll: (n: number) => number): Meant {
  if (!readable(input.value) && roll(6) === 0) {
    native(input, "", 0, input.value.length, "deleteContentBackward");
    return { did: "empty the field", text: "", behind: 0 };
  }
  const over = place(input, roll);
  const kind = roll(10);
  if (kind === 6 && !(over.before + over.after).includes(".")) return type(input, roll(2) === 0 ? "," : ".", over);
  if ((kind === 7 || kind === 8) && over.end > 0) return erase(input, over);
  if (kind === 9) return paste(input, PASTES[roll(PASTES.length)]!, over);
  return type(input, kind === 5 && roll(4) === 0 ? [" ", "-", "e"][roll(3)]! : String(roll(10)), over);
}
