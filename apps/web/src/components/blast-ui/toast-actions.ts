import { isValidElement } from "react";
import { toast } from "sonner";

/** Closes a previous result before its replacement is shown. */
export function dismissToast(id: string): void {
  toast.dismiss(id);
}

/** Gives a toast on the page a new life from now: `Infinity` while something in it is used, then what it has left. */
export function keepToast(id: string, life: number): void {
  const shown = toast.getToasts().find((entry) => entry.id === id);
  if (!shown || !("jsx" in shown) || !isValidElement(shown.jsx)) return;
  const { jsx } = shown;
  toast.custom(() => jsx, { id, dismissible: false, duration: life });
}

/** Check before updating a notification so a late result cannot reopen it. */
export function hasActiveToast(id: string): boolean {
  return toast.getToasts().some((entry) => entry.id === id);
}
