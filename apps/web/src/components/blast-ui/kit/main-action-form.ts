import type { KeyboardEvent, SyntheticEvent } from "react";

/** A held Enter repeats: only its first press in a field counts. */
export function pressEnterOnce(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.repeat && event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
}

function stay(event: SyntheticEvent): void {
  event.preventDefault();
}

/**
 * For a form whose `MainAction` has `type="submit"`: Enter in a field presses that button once. The form sends nothing
 * itself, and the button says what is wrong, so the browser shows no bubble of its own.
 */
export const mainActionForm = { noValidate: true, onKeyDown: pressEnterOnce, onSubmit: stay } as const;
