import type { SponsorIntent } from "./intents.ts";

/**
 * Why a sponsored transaction the user signed did not go through. The API
 * counts each one per UTC hour in `presale_sponsor_refusal_counts`, beside the
 * target refusals; the social worker reads the counts and alerts Discord.
 */
export type SponsorFailure =
  | "invalid_signature"
  | "signature_check_unavailable"
  | "pool_not_reached"
  | "unconfirmed"
  | "failed_execution"
  /** It went through, and an hour later it still counted for nobody. Counted once per look, not per buy. */
  | "unrecorded";

/** Every counted failure's reason starts with this; no target refusal's does. */
export const SPONSOR_FAILURE_PREFIX = "execute:";

/** The counted reason, for example `execute:invalid_signature:trade`. */
export function sponsorFailureReason(failure: SponsorFailure, intent: SponsorIntent): string {
  return `${SPONSOR_FAILURE_PREFIX}${failure}:${intent}`;
}
