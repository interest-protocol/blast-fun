// The external ID is a reserved namespace, not a display name or proof of ownership.
// AI access additionally requires the exact account-specific ID and a verified owner.
export const AI_WALLET_PREFIX = "blast_ai_";

/** The external id of a Blast wallet that our server makes. */
export const MAIN_WALLET_PREFIX = "blast_main_";

export function isAiWalletId(externalId: unknown): boolean {
  return typeof externalId === "string" && externalId.startsWith(AI_WALLET_PREFIX);
}
