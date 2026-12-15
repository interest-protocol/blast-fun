import type { SponsorExecutionStore } from "../sponsor/executions.ts";

/** Only an unused reservation fenced against sponsor submission can release a creation retry. */
export async function expireUnusedCreation(
  store: Pick<SponsorExecutionStore, "find" | "expire">,
  key: string,
  attempt: { sponsor_reservation_id: string; digest: string; sender: string },
  now: Date,
) {
  const id = attempt.sponsor_reservation_id;
  const row = await store.find(id, key);
  if (!row || row.intent !== "vesting" || row.sender !== attempt.sender ||
      row.digest !== attempt.digest || row.submittedAt !== null) return false;
  if (row.state === "expired") return true;
  if (row.state !== "reserved" || row.expiresAt > now) return false;
  // A concurrent submit can win this conditional transition. Its digest must stay pending.
  return store.expire(id, key, now);
}
