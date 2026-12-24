import { isValidElement } from "react";
import { toast } from "sonner";

/** Closes a previous result before its replacement is shown. */
export function dismissToast(id: string): void {
  toast.dismiss(id);
}

/** What a toast held for a moment has left once it is let go: as long as a trade's own. */
const LET_GO_MS = 10_000;

/** Keeps a toast up while something in it is used, then lets it close by itself. */
export function holdToast(id: string, held: boolean): void {
  const shown = toast.getToasts().find((entry) => entry.id === id);
  if (!shown || !("jsx" in shown) || !isValidElement(shown.jsx)) return;
  const { jsx } = shown;
  toast.custom(() => jsx, { id, dismissible: false, duration: held ? Infinity : LET_GO_MS });
}

/** Check before updating a notification so a late result cannot reopen it. */
export function hasActiveToast(id: string): boolean {
  return toast.getToasts().some((entry) => entry.id === id);
}
