import { SuiGrpcClient } from "@mysten/sui/grpc";
import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { configuredSigningChain } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { createLstReceiptReads } from "./chain.ts";
import { createLstReceiptImageRoute } from "./route.ts";

/** blastSUI's package in the released SDK manifest; null until a release includes it. */
function releasedLst() {
  return processSingleton("lst.released", () => {
    const released = configuredSigningChain();
    const originalPackageId = released?.manifest.packages.blastSui?.originalPackageId;
    if (!released || !originalPackageId) return null;
    return {
      client: new SuiGrpcClient({ network: released.network, baseUrl: runtimeConfig().suiNodeUrl, format: "text", fetch: boundedFetch(3_000) }),
      originalPackageId,
    };
  });
}

export function lstReceiptImageRoute(): (request: Request, client: ClientAddress) => Promise<Response> {
  return processSingleton("lst.receipt-image", () => createLstReceiptImageRoute(createLstReceiptReads(releasedLst)));
}
