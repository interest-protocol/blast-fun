/** The fields' ids, as the board names them: the host focuses them after a pick, a change or a press on what is missing. */
export const WITHDRAW_FIELD = { query: "ws-wd-q", amount: "ws-wd-amt", to: "ws-wd-to" } as const;

type WithdrawField = keyof typeof WITHDRAW_FIELD;

/** One of the Withdraw fields, when it is on screen. */
export const withdrawField = (field: WithdrawField) => document.getElementById(WITHDRAW_FIELD[field]);

/** Focuses it. From a press that brings it there, use `changeStep`. */
export function focusWithdrawField(field: WithdrawField) {
  withdrawField(field)?.focus();
}
