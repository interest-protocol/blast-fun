/** One of each kind of text that is no amount of a coin with six decimals, and the button's words for it. */
export const ODD_AMOUNTS = [
  ["-5", "Enter an amount above zero"],
  ["+5", "Enter a plain number, like 12.5"],
  ["1e-3", "Enter a plain number, like 12.5"],
  ["12abc", "Enter a plain number, like 12.5"],
  ["$15", "Enter a plain number, like 12.5"],
  ["1.2.3", "Enter a plain number, like 12.5"],
  ["1 500", "Enter a plain number, like 12.5"],
  ["1.1234567", "Use fewer decimals"],
] as const;
