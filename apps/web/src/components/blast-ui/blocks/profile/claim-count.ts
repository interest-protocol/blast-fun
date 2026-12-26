/**
 * How many things can be claimed now: `undefined` while the reads are pending, `"unknown"` when
 * nothing was found but a read failed or left rows out, so a 0 would be a guess.
 */
export type ClaimCount = number | "unknown" | undefined;

/** A claim that was found counts even when a read is missing; a 0 needs every read to have answered. */
export function claimCount(found: number, complete: boolean): number | "unknown" {
  return found > 0 || complete ? found : "unknown";
}
