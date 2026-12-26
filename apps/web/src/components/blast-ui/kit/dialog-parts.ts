import clsx from "clsx";

/** Shared by desktop dialogs and forms that stay mounted across a rotation. */
export function dialogClasses({ solid, wide, className }: Readonly<{ solid?: boolean; wide?: boolean; className?: string }>) {
  return clsx("k-glass-thick", solid && "is-solid", "k-dialog", wide && "wide", className);
}

/** The kit animates the popup and scrim while Base UI keeps them mounted for entry and exit. */
export function hiddenWhile(state: Readonly<{ transitionStatus?: string }>) {
  return state.transitionStatus === "starting" || state.transitionStatus === "ending" ? true : undefined;
}
