import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { privyGateway } from "@blast/server/config/privy-gateway.ts";
import { createEmbeddedSuiWalletResolver } from "@blast/server/lib/privy-adapter/adapter.ts";
import { PostgresEmbeddedWalletCache } from "@blast/server/modules/presale/embedded-wallets/repository.ts";
import { presaleEmbeddedWallets } from "@blast/server/modules/presale/embedded-wallets/runtime.ts";
import { sharedSocialRouteKit, socialAccounts } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { telegramWalletMember } from "./membership.ts";
import { createSocialTelegramRoute } from "./route.ts";
import { createTelegramStore } from "./store.ts";

/** At final approval, ask Privy again even if a historical wallet mapping exists. */
async function resolveWallet(did: string, fresh: boolean): Promise<string | null> {
  if (!fresh) return presaleEmbeddedWallets().find(did);
  const cache = new PostgresEmbeddedWalletCache(primaryPool());
  const resolver = createEmbeddedSuiWalletResolver({
    gateway: privyGateway(),
    cache: { get: async () => null, put: (subject, address) => cache.put(subject, address) },
  });
  return resolver.resolveEmbeddedSuiWallet(did);
}

export function socialTelegramRoute(): ReturnType<typeof createSocialTelegramRoute> {
  return processSingleton("social.telegram-route", () => createSocialTelegramRoute({
    kit: sharedSocialRouteKit(),
    config: () => runtimeConfig().telegram,
    resolveAccount: (did) => socialAccounts().resolveExisting(did),
    store: (botId) => createTelegramStore(primaryPool(), botId),
    resolveWallet,
    member: telegramWalletMember,
  }));
}
