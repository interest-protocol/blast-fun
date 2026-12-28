import { createHash } from "node:crypto";

import { LRUCache } from "lru-cache";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { MAIN_WALLET_PREFIX } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { chainOfAsset, type AppChain } from "@blast/core/modules/social/contracts/app-orders.ts";
import { privyGateway } from "@blast/server/config/privy-gateway.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { sealingKey } from "@blast/server/lib/sealed-token.ts";
import { presaleEmbeddedWallets } from "@blast/server/modules/presale/embedded-wallets/runtime.ts";
import { sponsorExecution, sponsorExecutions, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { startWaitingDeletions } from "../account-deletion/store.ts";
import { appPrivy } from "../app/runtime.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "../route-kit/shared-runtime.ts";
import { readTradeCoins } from "../trades/coins.ts";
import { socialFreeTradeRouter, socialTradeChain, socialTradeDatabase } from "../trades/runtime.ts";
import { tradeBatchDependencies } from "../trades/trade-batch.ts";
import type { Ports } from "./chains.ts";
import { chainInUse, type AppOrderSettings } from "./config.ts";
import { createOrderEngine, type OrderEngine } from "./engine.ts";
import { createPerpsListRoutes, type PerpsListRoutes } from "./perps/list-routes.ts";
import { createPerpsMarketRoutes, type PerpsMarketRoutes } from "./perps/market-routes.ts";
import { APP_QUOTE_KEY_PURPOSE, createAppQuotes, type AppQuotes } from "./quotes.ts";
import { createAppOrderRoutes, type AppOrderRoutes } from "./route.ts";
import { blastLaunchOf, suiAsset, walletOwner } from "./sui/assets.ts";
import { createSuiChain } from "./sui/chain.ts";
import { createSuiGas } from "./sui/gas.ts";
import { createSuiTrades } from "./sui/trades.ts";
import { finishIdleOrders } from "./sweep.ts";
import { createAppWallets, type AppWalletsService } from "./wallets.ts";

const settings = (): AppOrderSettings => runtimeConfig().appOrders;

function primary(): ReadableDatabase {
  return autocommitReader(primaryPool(), "social", { label: "social.app_orders" });
}

/**
 * The fees the app shows are the ones the router takes. Checked where the ports are made, so a wrong setting stops the
 * app's trades instead of showing one fee and taking another.
 */
function checkFees({ fees_bps: fees, chains: { sui } }: AppOrderSettings): void {
  if (!sui.buy && !sui.sell) return;
  const taken = runtimeConfig().tradeFee?.bps ?? 0;
  if (fees.coin !== taken || fees.sui_meme !== taken) throw new Error("BLAST_APP_ORDERS_JSON: the fees on Sui must be the router's (BLAST_TRADE_FEE_BPS).");
}

/** The chains that are built. Solana, Robinhood Chain and the moves between them have no port yet, so they are off. */
function ports(): Ports {
  return processSingleton("social.app-order-ports", () => {
    checkFees(settings());
    const owners = new LRUCache<string, string>({ max: 5_000 });
    const launches = new LRUCache<string, string>({ max: 5_000 });
    // Neither ever changes once it is there.
    const kept = async <Found extends string | null>(cache: LRUCache<string, string>, key: string, read: () => Promise<Found>): Promise<Found | string> => {
      const known = cache.get(key);
      if (known !== undefined) return known;
      const found = await read();
      if (found !== null) cache.set(key, found);
      return found;
    };
    const ownerOf = (address: string) => kept(owners, address, () => walletOwner(primary(), address));
    const gas = createSuiGas({ sponsor: sponsorService, ownerOf });
    const sui = createSuiChain({
      client: () => socialMainnetClient("social.app-orders-fullnode"), chain: socialTradeChain, privy: appPrivy, executions: sponsorExecutions, execute: sponsorExecution, ownerOf, gas,
    });
    const trades = createSuiTrades({
      batch: tradeBatchDependencies,
      launchRouter: socialFreeTradeRouter,
      coins: (coinTypes) => readTradeCoins(socialTradeDatabase(), coinTypes, Date.now()),
      launchOf: (coinType) => kept(launches, coinType, () => blastLaunchOf(socialTradeDatabase(), coinType)),
      gas,
    });
    return { chains: { sui: sui.chain }, trades: { sui: trades }, sends: { sui: sui.send }, moves: [] };
  });
}

function orderEngine(): OrderEngine {
  return processSingleton("social.app-order-engine", () =>
    createOrderEngine({
      ports,
      transaction: (operation, options) => withTransaction(primaryPool(), (transaction) => operation(transaction.forModule("social"), transaction), options),
    }));
}

const asset = async (assetId: string) => (chainOfAsset(assetId) === "sui" ? suiAsset(socialTradeDatabase(), assetId, Date.now()) : null);

function appQuotes(): AppQuotes {
  return processSingleton("social.app-quotes", () =>
    createAppQuotes({ database: primary, settings, ports, asset, key: () => sealingKey(runtimeConfig().subjectPepper, APP_QUOTE_KEY_PURPOSE), now: Date.now }));
}

/** Today's Sui wallet, as the app's own wallet call reads and makes it. */
const suiWallet = {
  async read(did: string) {
    const address = await presaleEmbeddedWallets().find(did);
    if (address === null) return null;
    const wallet = (await appPrivy().wallets(did, address)).find((candidate) => candidate.address === address);
    if (!wallet) throw new Error("The registered wallet is not the person's.");
    return { id: wallet.walletId, address, other_signers: wallet.delegated || wallet.otherSigners };
  },
  async make(did: string) {
    const existing = await this.read(did);
    if (existing) return existing;
    const externalId = MAIN_WALLET_PREFIX + createHash("sha256").update(did).digest("base64url");
    const failure = await privyGateway().createEmbeddedWallet({ chainType: "sui", ownerPrivyDid: did, externalId }).then(() => null, (error: unknown) => error);
    const made = await this.read(did);
    if (!made) throw failure ?? new Error("The new wallet could not be read.");
    return made;
  },
};

function appWallets(): AppWalletsService {
  return processSingleton("social.app-wallets", () =>
    createAppWallets({ database: primary, privy: privyGateway, inUse: (chain: AppChain) => chainInUse(settings(), chain), sui: suiWallet }));
}

export function appOrderRoutes(): AppOrderRoutes {
  return processSingleton("social.app-order-routes", () =>
    createAppOrderRoutes({ kit: sharedSocialRouteKit(), database: primary, settings, ports, engine: orderEngine, quotes: appQuotes, wallets: appWallets, asset }));
}

/** The app's own list of markets and accounts at Aftermath is not built yet, so perps are off. */
export function appPerpsListRoutes(): PerpsListRoutes {
  return processSingleton("social.app-perps-lists", () => createPerpsListRoutes({ kit: sharedSocialRouteKit(), venue: () => null }));
}
export function appPerpsMarketRoutes(): PerpsMarketRoutes {
  return processSingleton("social.app-perps-markets", () => createPerpsMarketRoutes({ kit: sharedSocialRouteKit(), markets: () => null, readMs: () => runtimeConfig().appReadMs }));
}

/** Finishes the orders of closed apps, then starts the deletions that waited for them. */
export async function finishAppOrders(): Promise<void> {
  await finishIdleOrders(orderEngine(), primary());
  await startWaitingDeletions(primary(), (operation) => withTransaction(primaryPool(), (transaction) => operation(transaction.forModule("social")), { label: "social.deletion_waited" }));
}
