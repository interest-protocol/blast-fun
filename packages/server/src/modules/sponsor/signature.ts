import type { ClientWithCoreApi } from "@mysten/sui/client";

import { createSuiSignatureVerifier, type SuiSignatureVerifier } from "@blast/server/lib/sui-signature.ts";

/** Whether a signature signs a reservation's exact bytes for its sender. */
export type SponsorSignatureVerifier = SuiSignatureVerifier;

/** `client()` is the node of the network the reservation was built for. A removed key that passes is refused by the chain. */
export function createSponsorSignatureVerifier(client: () => ClientWithCoreApi): SponsorSignatureVerifier {
  return createSuiSignatureVerifier("transaction", client);
}
