import type { Doing } from "@blast/core/modules/assistant/contract.ts";
import { localTime } from "@blast/core/web/format.ts";
import { match } from "ts-pattern";

import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";

import type { Failure } from "./chat-state.ts";

/* eslint-disable blast-ui/loading-words -- An answer has no shape to draw before it is there. Saying what is being checked is the agreed look, the same as on Telegram. */
/** What the agent is doing, in the words Telegram uses for it. */
export function doingWords({ what, name }: Doing): string {
  return match(what)
    .with("thinking", () => "Thinking…")
    .with("coin", () => name ? `Checking ${name}…` : "Checking that coin…")
    .with("coins", () => "Looking through Blast’s coins…")
    .with("own", () => "Reading your wallets…")
    .with("wallet", () => "Reading that wallet…")
    .with("web", () => "Searching the web…")
    .with("data", () => "Looking it up…")
    .with("writing", () => "Writing…")
    .exhaustive();
}
/* eslint-enable blast-ui/loading-words */

const CODES: Readonly<Record<Failure["why"], string>> = {
  busy: "agent_busy", noCredits: "agent_no_credits", keyRefused: "agent_key_refused", private: "agent_private",
  unavailable: "agent_unavailable", signIn: "agent_signed_out", notAdmitted: "agent_invite_only", lost: "agent_connection_lost",
};

function failureText(code: string, retryAt: number | undefined): string {
  if (retryAt !== undefined && code === "agent_busy") return `Busy right now. Try again at ${localTime(retryAt)}.`;
  if (retryAt !== undefined && code === "agent_no_credits") return `Your credits are used up. More at ${localTime(retryAt)}.`;
  return publicErrorCopy(code);
}

/** Why there is no answer and what to do about it, with its code (docs/errors.md). */
export function failureWords({ why, retryAt }: Failure): string {
  const code = CODES[why];
  return diagnosticMessage(failureText(code, retryAt), { code });
}

/** Asking again right now can help. */
export function canAskAgain({ why }: Failure): boolean {
  return why === "busy" || why === "unavailable" || why === "lost";
}
