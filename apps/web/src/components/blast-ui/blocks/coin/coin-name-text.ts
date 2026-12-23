import type { CoinNameIssue } from "@blast/core/modules/social/contracts/coin-names.ts";

/** Where the rules a buyer agrees to live. */
export const COIN_NAME_RULES_URL = "https://docs.blast.fun/launchpad/coin-names/";

/** What is wrong with a name, on the button, and what to do about it, on the line above. */
export type CoinNameProblem = Readonly<{ reason: string; todo: string }>;

export const NAME_TAKEN: CoinNameProblem = { reason: "Name is taken", todo: "Try another ending." };

/** What a name problem means to the buyer. */
export function coinNameProblem(issue: CoinNameIssue, name: string, ticker: string): CoinNameProblem {
  switch (issue) {
    case "invalid": return { reason: name === "" ? "Enter a name" : "Name isn’t allowed", todo: "Use lowercase letters and numbers, up to 20." };
    case "not_ticker": return { reason: `Start with ${ticker.toLowerCase()}`, todo: `Try ${`${ticker.toLowerCase()}army`.slice(0, 20)}.` };
    case "reserved": return { reason: "Name is reserved", todo: "Try another ending." };
    case "blocked": return { reason: "Name isn’t allowed", todo: "Try another ending." };
  }
}
