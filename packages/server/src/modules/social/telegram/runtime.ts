import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { privyGateway } from "@blast/server/config/privy-gateway.ts";
import { createEmbeddedSuiWalletResolver } from "@blast/server/lib/privy-adapter/adapter.ts";
import { PostgresEmbeddedWalletCache } from "@blast/server/modules/presale/embedded-wallets/repository.ts";
import { presaleEmbeddedWallets } from "@blast/server/modules/presale/embedded-wallets/runtime.ts";
import {
  sharedSocialRouteKit,
  socialAccounts,
} from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { createAiWallet } from "./wallet/index.ts";
import { createWalletProjection } from "./wallet/projection.ts";
import { createTelegramBalanceReader } from "./balance.ts";
import { createManualStore } from "./manual-store.ts";
import { createManualPrivy } from "./privy-manual.ts";
import { telegramWalletMember } from "./membership.ts";
import { createSocialTelegramRoute } from "./route.ts";
import { createTelegramStore } from "./store.ts";
import { createTrialStore } from "./trial-store.ts";

/** At final approval, ask Privy again even if a historical wallet mapping exists. */
async function resolveWallet(did: string, fresh: boolean): Promise<string | null> {
  if (!fresh) return presaleEmbeddedWallets().find(did);
  const cache = new PostgresEmbeddedWalletCache(primaryPool());
  const resolver = createEmbeddedSuiWalletResolver({
    gateway: privyGateway(),
    cache,
  });
  return resolver.resolveExistingEmbeddedSuiWallet(did);
}

function aiWallet() {
  const { telegram, telegramAiWallet, privy, suiNodeUrl } = runtimeConfig();
  if (!telegram || !telegramAiWallet?.enabled) return;
  return createAiWallet({
    ...telegramAiWallet,
    appId: privy.appId,
    appSecret: privy.appSecret,
    maxConcurrency: privy.maxConcurrency,
    ownerDid: createManualStore(primaryPool(), telegram.clientId).ownerDid,
    projection: createWalletProjection(primaryPool(), telegram.clientId),
    balance: createTelegramBalanceReader(suiNodeUrl),
  });
}

function manualAccess() {
  const { telegram, telegramManual, privy } = runtimeConfig();
  if (
    runtimeConfig().telegramAiWallet?.enabled ||
    !telegram ||
    !telegramManual.signerId ||
    !telegramManual.policyId
  )
    return;
  const provider = createManualPrivy({
    PRIVY_APP_ID: privy.appId,
    PRIVY_APP_SECRET: privy.appSecret,
    PRIVY_MAX_CONCURRENCY: String(privy.maxConcurrency),
    BLAST_TELEGRAM_SIGNER_ID: telegramManual.signerId,
    BLAST_TELEGRAM_POLICY_ID: telegramManual.policyId,
  });
  if (!provider) return;
  const { signerId, policyId, wallets } = provider;
  return {
    privy: { signerId, policyId, wallets },
    store: (botId: string) => createManualStore(primaryPool(), botId),
  };
}

export function socialTelegramRoute(): ReturnType<typeof createSocialTelegramRoute> {
  return processSingleton("social.telegram-route", () =>
    createSocialTelegramRoute({
      kit: sharedSocialRouteKit(),
      config: () => runtimeConfig().telegram,
      resolveAccount: (did) => socialAccounts().resolveExisting(did),
      store: (botId) => createTelegramStore(primaryPool(), botId, runtimeConfig().telegramAgent),
      resolveWallet,
      member: telegramWalletMember,
      manual: manualAccess(),
      aiWallet: aiWallet(),
      canProvision: (botId, link) =>
        createTrialStore(primaryPool(), botId, runtimeConfig().telegramAiWallet?.invites).canUse(
          link,
        ),
    }),
  );
}
