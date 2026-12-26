import clsx from "clsx";
import { flushSync } from "react-dom";

/** Shared by desktop dialogs and forms that stay mounted across a rotation. */
export function dialogClasses({ solid, wide, className }: Readonly<{ solid?: boolean; wide?: boolean; className?: string }>) {
  return clsx("k-glass-thick", solid && "is-solid", "k-dialog", wide && "wide", className);
}

/**
 * `finalFocus` while a window is open, where another one can take its place: a loading form whose code arrived.
 * The next window takes the focus, so the page behind gets none. A window that closes gives it back.
 */
export const noReturn = () => false;

/**
 * What a press that changes a window's step does: the change, then the focus into `field` of the new step, at once.
 * The control just pressed leaves with its step, and a frame later the window itself takes a focus that is nowhere.
 */
export function changeStep(change: () => void, field: () => HTMLElement | null | undefined) {
  flushSync(change);
  field()?.focus();
}

/** The kit animates the popup and scrim while Base UI keeps them mounted for entry and exit. */
export function hiddenWhile(state: Readonly<{ transitionStatus?: string }>) {
  return state.transitionStatus === "starting" || state.transitionStatus === "ending" ? true : undefined;
}
