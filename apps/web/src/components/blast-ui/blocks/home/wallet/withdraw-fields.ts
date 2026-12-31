import { flushSync } from "react-dom";

/** The fields' ids, as the board names them: the host focuses them after a pick, a change or a press on what is missing. */
export const WITHDRAW_FIELD = { query: "ws-wd-q", amount: "ws-wd-amt", to: "ws-wd-to" } as const;

/**
 * Shows the step that has `field` and puts the focus there at once. The control that was pressed leaves with its step,
 * and a drawer that finds the focus nowhere takes it for itself, now and again a frame later: typing then went nowhere.
 */
export function openWithdrawField(field: keyof typeof WITHDRAW_FIELD, show: () => void) {
  flushSync(show);
  // A coin that is only sent as a whole has no amount to type.
  (document.getElementById(WITHDRAW_FIELD[field]) ?? document.getElementById(WITHDRAW_FIELD.to))?.focus();
}

/** Focuses one of the Withdraw fields on screen. */
export function focusWithdrawField(field: keyof typeof WITHDRAW_FIELD) {
  requestAnimationFrame(() => document.getElementById(WITHDRAW_FIELD[field])?.focus());
}
