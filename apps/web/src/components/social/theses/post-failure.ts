import { COIN_THESIS_REFUSAL_COPY, THESIS_EVERY_MS, type CoinThesisRefusal } from "@blast/core/web/contracts/coin-theses.ts";
import { WHY_TEXT_MESSAGES } from "#web/components/social/post/why-client.ts";
import type { ApiResult } from "#web/components/social/social-api.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { positionUnseen } from "./thesis-client.ts";

/** The refusals a writer can meet, each short enough for the line beside Post on a phone. */
const POST_REFUSALS: ReadonlyMap<string, string> = new Map([
  ["position_syncing", "Your wallets are syncing."],
  ["not_eligible", "For holders and past traders."],
  ["thesis_limit", `One thesis every ${THESIS_EVERY_MS / 3_600_000} hours.`],
  ["coin_busy", "Busy now. Try again soon."],
  ["not_found", "Theses are closed here."],
  ["blocked_term", "One word isn’t allowed."],
  ["rate_limited", "Too fast. Try again soon."],
  ["unauthorized", "Sign in again to post."],
  ...Object.entries(WHY_TEXT_MESSAGES),
]);

/** Why the viewer can't post, naming the coin. */
export function refusalCopy(reason: CoinThesisRefusal, symbol: string): string {
  return COIN_THESIS_REFUSAL_COPY[reason].replace("{symbol}", () => `$${symbol}`).replaceAll("'", "’");
}

/** The words for a refused or failed post, also right after a buy; one nobody expected comes with its code, on the same line. */
export function postFailureMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>, bought = false): string {
  if (bought && positionUnseen(result)) return "We don’t see your buy yet. Try again in a moment.";
  const known = result.status === "refused" ? POST_REFUSALS.get(result.code) : undefined;
  return known ?? diagnosticMessage(result.status === "refused" || result.httpStatus ? "Couldn’t post. Try again." : "Couldn’t connect. Try again.", result);
}
