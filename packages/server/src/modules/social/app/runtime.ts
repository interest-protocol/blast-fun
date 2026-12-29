import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { privyGateway } from "@blast/server/config/privy-gateway.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { presaleEmbeddedWallets } from "@blast/server/modules/presale/embedded-wallets/runtime.ts";
import { readTransferByDigest } from "@blast/server/modules/social/coins/transfers.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { createManualPrivy } from "../telegram/privy-manual.ts";
import { createSocialAppRoutes, type SocialAppRoutes } from "./route.ts";
import { createSocialAppWithdrawRoutes, type SocialAppWithdrawRoutes } from "./withdraw-route.ts";

/** Privy with the app's credentials only: it is given no signing key of ours. */
export function appPrivy() {
  return processSingleton("social.app-privy", () => {
    const { privy } = runtimeConfig();
    return createManualPrivy({
      PRIVY_APP_ID: privy.appId,
      PRIVY_APP_SECRET: privy.appSecret,
      PRIVY_MAX_CONCURRENCY: String(privy.maxConcurrency),
    })!;
  });
}

function transfersDatabase() {
  return autocommitReader(primaryPool(), "social", { label: "social.app_withdraw" });
}

export function socialAppRoutes(): SocialAppRoutes {
  return processSingleton("social.app-routes", () =>
    createSocialAppRoutes({
      kit: sharedSocialRouteKit(),
      gateKeys: () => runtimeConfig().gateKeys,
      findWallet: (did) => presaleEmbeddedWallets().find(did),
      createWallet: (input) => privyGateway().createEmbeddedWallet(input),
      privy: appPrivy,
      recordedTransfer: (accountId, digest) => readTransferByDigest(transfersDatabase(), accountId, digest),
      currentEpoch: async (signal) => BigInt((await socialMainnetClient("social.app-fullnode").core.getCurrentSystemState({ signal })).systemState.epoch),
    }));
}

export function socialAppWithdrawRoutes(): SocialAppWithdrawRoutes {
  return processSingleton("social.app-withdraw-routes", () =>
    createSocialAppWithdrawRoutes({
      kit: sharedSocialRouteKit(),
      database: transfersDatabase,
      client: () => socialMainnetClient("social.app-fullnode"),
      sponsor: sponsorService,
      findWallet: (did) => presaleEmbeddedWallets().find(did),
    }));
}
