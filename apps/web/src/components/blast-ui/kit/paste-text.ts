/**
 * The Paste chip's clipboard read and field fill, kept apart from React so each step is tested alone.
 *
 * A page cannot see whether the clipboard holds anything without reading it, and a read needs the
 * trader's press: Chrome asks once for `clipboard-read` (a refusal sticks), Safari and Firefox 125+
 * show their own one-tap "Paste" bubble instead and have no permission to query. Firefox before 125
 * has no `readText` at all.
 */

/** A text field keeps one line: browsers drop line breaks from a pasted value, so the chip does too. */
export function pastedText(raw: string): string | null {
  const text = raw.replace(/[\r\n]+/g, "").trim();
  return text === "" ? null : text;
}

/** This browser can read text from the clipboard on a press. */
export function canReadClipboard(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";
}

/** What a read gave: text to paste, a clipboard with no text, or a refusal (dismissed, denied, unsupported). */
export type ClipboardRead = Readonly<{ kind: "text"; text: string }> | Readonly<{ kind: "empty" }> | Readonly<{ kind: "refused" }>;

/**
 * Reads the clipboard. Call it first thing in the press handler, before any await: Safari only
 * allows the read inside the press.
 */
export function readClipboard(): Promise<ClipboardRead> {
  const refused = { kind: "refused" } as const;
  try {
    return navigator.clipboard.readText().then((raw) => {
      const text = pastedText(raw);
      return text === null ? { kind: "empty" as const } : { kind: "text" as const, text };
    }, () => refused);
  } catch {
    return Promise.resolve(refused);
  }
}

/**
 * Puts `text` in the field as a paste would: cut to its `maxLength`, then an `input` event, so the
 * field's own change handler (React's `onChange`) runs its validation and state exactly as typing does.
 */
export function fillField(input: HTMLInputElement, text: string): void {
  const value = input.maxLength > 0 ? text.slice(0, input.maxLength) : text;
  // The prototype's setter, not `input.value =`: React tracks the instance's value, and only a
  // change it did not make itself reaches `onChange`.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** What to do instead when reads keep being refused: the platform's own paste, in its words. */
export function pasteHint(touch: boolean, mac: boolean): string {
  if (touch) return "Hold the field to paste";
  return mac ? "Press ⌘V to paste" : "Press Ctrl+V to paste";
}

let denied = false;
/** The permission query has answered (or there is none to ask), so the chip may show without flashing. */
let settled = false;
let watched: Promise<void> | null = null;
const listeners = new Set<() => void>();

/**
 * Chrome's remembered refusal hides the chip, since a press could never paste. Safari and Firefox
 * reject the `clipboard-read` query, which leaves the chip shown: their read always asks.
 */
function watchPermission(): Promise<void> {
  watched ??= (async () => {
    try {
      const status = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
      const update = () => {
        denied = status.state === "denied";
        for (const listener of listeners) listener();
      };
      status.addEventListener("change", update);
      settled = true;
      update();
    } catch {
      // No such permission here: the browser asks on each read.
      settled = true;
      for (const listener of listeners) listener();
    }
  })();
  return watched;
}

/** For `useSyncExternalStore`: the chip can paste in this browser right now. */
export const pasteSupport = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (canReadClipboard() && typeof navigator.permissions?.query === "function") void watchPermission();
    return () => listeners.delete(listener);
  },
  /** Where the permission can be queried, the chip waits for its answer, so a remembered refusal never paints it. */
  snapshot: (): boolean => canReadClipboard() && !denied && (settled || typeof navigator.permissions?.query !== "function"),
  /** The server cannot know: the chip appears once the page is live. */
  serverSnapshot: (): boolean => false,
};

/** Test seam: forget the watched permission. */
export function resetPasteSupportForTest(): void {
  denied = false;
  settled = false;
  watched = null;
  listeners.clear();
}
