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

/**
 * Reads the clipboard. Call it first thing in the press handler, before any await: Safari only
 * allows the read inside the press. Resolves `null` for a refusal, a missing API or nothing usable.
 */
export function readClipboard(): Promise<string | null> {
  try {
    return navigator.clipboard.readText().then(pastedText, () => null);
  } catch {
    return Promise.resolve(null);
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

/** What to do instead when the read gives nothing: the platform's own paste, in its words. */
export function pasteHint(touch: boolean, mac: boolean): string {
  if (touch) return "Hold the field to paste";
  return mac ? "Press ⌘V to paste" : "Press Ctrl+V to paste";
}

let denied = false;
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
      update();
    } catch {
      // No such permission here: the browser asks on each read.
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
  snapshot: (): boolean => canReadClipboard() && !denied,
  /** The server cannot know: the chip appears once the page is live. */
  serverSnapshot: (): boolean => false,
};

/** Test seam: forget the watched permission. */
export function resetPasteSupportForTest(): void {
  denied = false;
  watched = null;
  listeners.clear();
}
