import type { CoinNameIssue } from "@blast/core/modules/social/contracts/coin-names.ts";

/** Where the rules a buyer agrees to live. */
export const COIN_NAME_RULES_URL = "https://docs.blast.fun/launchpad/coin-names/";

/** What a name problem means to the buyer, in one short sentence. */
export function coinNameIssueText(issue: CoinNameIssue, ticker: string): string {
  switch (issue) {
    case "invalid": return "Use lowercase letters and numbers, up to 20.";
    case "not_ticker": return `Start with ${ticker.toLowerCase()}.`;
    case "reserved": return "That name is reserved.";
    case "blocked": return "That name isn’t allowed.";
  }
}
