/** An indexing gap requires service recovery, not repeated wallet requests. */
/**
 * A vesting read the backend refused because a capability is unavailable, not because
 * the request was wrong. It carries its refusal reason as the diagnostic code, so the
 * screen can show the code with the sentence (docs/errors.md).
 */
import { diagnosticMessage } from "#web/lib/errors.ts";

export class VestingCapabilityUnavailable extends Error {
  constructor(message: string, code: "vesting_index_unavailable" | "vesting_authority_unavailable") {
    super(diagnosticMessage(message, { code }));
  }
}

export function retryVestingRead(failures: number, error: Error): boolean {
  return !(error instanceof VestingCapabilityUnavailable) && failures < 2;
}
