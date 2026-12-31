/** The fields' ids, as the board names them: the host focuses them after a pick, a change or a press on what is missing. */
export const WITHDRAW_FIELD = { query: "ws-wd-q", amount: "ws-wd-amt", to: "ws-wd-to" } as const;

/**
 * Focuses one of the Withdraw fields once it is on screen, a frame after the press: a phone keeps its keypad shut.
 * `atOnce`, within the press, for a field drawn first (`flushSync`): a phone opens its keypad, and a sheet whose focused row
 * has just gone does not take the focus back.
 */
export function focusWithdrawField(field: keyof typeof WITHDRAW_FIELD, atOnce = false) {
  const focus = () => document.getElementById(WITHDRAW_FIELD[field])?.focus();
  if (atOnce) focus();
  else requestAnimationFrame(focus);
}
