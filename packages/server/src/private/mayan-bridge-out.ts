import { MAYAN_BRIDGE_OUT_DEV_ORIGIN } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import type { VerifiedPrivateProof } from "@blast/core/modules/backend-api/private-gateway.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/** Only the authenticated browser relay from dev may open or submit a reverse bridge. */
export function mayanBridgeOutAllowed(proof: Pick<VerifiedPrivateProof, "purpose" | "siteOrigin">, enabled?: boolean): boolean {
  return proof.purpose === "browser" && proof.siteOrigin === MAYAN_BRIDGE_OUT_DEV_ORIGIN &&
    (enabled ?? runtimeConfig().mayanBridgeOutDev);
}
