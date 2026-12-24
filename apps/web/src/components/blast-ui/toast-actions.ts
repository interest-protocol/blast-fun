import { cloneElement, isValidElement } from "react";
import { toast } from "sonner";

/** Closes a previous result before its replacement is shown. */
export function dismissToast(id: string): void {
  toast.dismiss(id);
}

/** Gives a toast on the page a new life from now: `Infinity` while something in it is used, then what it has left. */
export function keepToast(id: string, life: number): void {
  const shown = toast.getToasts().find((entry) => entry.id === id);
  if (!shown || !("jsx" in shown) || !isValidElement(shown.jsx)) return;
  // A new element of the same message: sonner then measures it again, so the messages over it make room for what it opened.
  const jsx = cloneElement(shown.jsx);
  toast.custom(() => jsx, { id, dismissible: false, duration: life });
}

/** The life a toast on the page was last given, for new words in it that must not cut it short. */
export function lifeOfToast(id: string): number | undefined {
  const shown = toast.getToasts().find((entry) => entry.id === id);
  return shown && "duration" in shown ? shown.duration : undefined;
}

/** Check before updating a notification so a late result cannot reopen it. */
export function hasActiveToast(id: string): boolean {
  return toast.getToasts().some((entry) => entry.id === id);
}
