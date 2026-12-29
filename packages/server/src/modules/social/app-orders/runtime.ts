import { createHash } from "node:crypto";

import { LRUCache } from "lru-cache";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { MAIN_WALLET_PREFIX } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { chainOfAsset, type AppChain } from "@blast/core/modules/social/contracts/app-orders.ts";
import { trafficRateLimiter } from "@blast/core/modules/web-security/traffic-rate-limits.ts";
import { privyGateway } from "@blast/server/config/privy-gateway.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { sealingKey } from "@blast/server/lib/sealed-token.ts";
import { presaleEmbeddedWallets } from "@blast/server/modules/presale/embedded-wallets/runtime.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { sponsorExecution, sponsorExecutions, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { startWaitingDeletions } from "../account-deletion/store.ts";
import { appPrivy } from "../app/runtime.ts";
import { padReader } from "../pads/runtime.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "../route-kit/shared-runtime.ts";
import { readTradeCoins } from "../trades/coins.ts";
import { socialFreeTradeRouter, socialTradeChain, socialTradeDatabase } from "../trades/runtime.ts";
import { tradeBatchDependencies } from "../trades/trade-batch.ts";
import { DOLLAR_ASSETS, type Ports } from "./chains.ts";
import { chainInUse, type AppOrderSettings } from "./config.ts";
import { createOrderEngine, type OrderEngine } from "./engine.ts";
import { createAftermathApi } from "./perps/aftermath/api.ts";
import { FEE_OF_ONE_BPS } from "./perps/aftermath/shown.ts";
import { accountInUse, createAftermathChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { storedStop } from "@blast/core/modules/perps/aftermath/stops.ts";
import { readAftermathHoldings } from "./perps/aftermath/holdings.ts";
import { countOpenPositions } from "./perps/aftermath/open-positions.ts";
import { readOrderDetails, type OrdersOfMarket } from "./perps/aftermath/order-details.ts";
import { createAftermathState } from "./perps/aftermath/state.ts";
import { createAftermathVenue } from "./perps/aftermath/venue.ts";
import { createPerpsListRoutes, type PerpsListRoutes } from "./perps/list-routes.ts";
import { createListVenue } from "./perps/list-venue.ts";
import { createParchmentVenue } from "./perps/parchment/actions.ts";
import { createParchmentApi } from "./perps/parchment/api.ts";
import { createParchmentChain } from "./perps/parchment/chain.ts";
import { readParchmentHoldings } from "./perps/parchment/holdings.ts";
import { createParchment } from "./perps/parchment/venue.ts";
import { createPerpsPort, type PerpVenues } from "./perps/port.ts";
import { createPerpHistory } from "./perps/history.ts";
import { createPerpPositions } from "./perps/positions.ts";
import { APP_PERP_QUOTE_KEY_PURPOSE, createPerpQuotes } from "./perps/quotes.ts";
import { createPerpsMarketRoutes, type PerpsMarketRoutes } from "./perps/market-routes.ts";
import { createPerpsMarkets } from "./perps/markets.ts";
import { APP_QUOTE_KEY_PURPOSE, createAppQuotes, type AppQuotes } from "./quotes.ts";
import { createAppOrderRoutes, type AppOrderRoutes } from "./route.ts";
import { limitOrdersOf, ownClosesOf, partlyStoppedOf, perpAccountsOf, perpStopsOf, perpVenuesOf, ranStopsOf, stopRecordsOf } from "./store.ts";
import { blastLaunchOf, suiAsset, walletOwner } from "./sui/assets.ts";
import { createSuiChain } from "./sui/chain.ts";
import { createSuiGas } from "./sui/gas.ts";
import { createPadLaunches } from "./sui/pads/launches.ts";
import { createPadTrades } from "./sui/pads/trades.ts";
import { createSuiSwap } from "./sui/swap.ts";
import { createSuiTrades } from "./sui/trades.ts";
import { finishIdleOrders } from "./sweep.ts";
import { createAppWallets, type AppWalletsService } from "./wallets.ts";

const settings = (): AppOrderSettings => runtimeConfig().appOrders;

function primary(): ReadableDatabase {
  return autocommitReader(primaryPool(), "social", { label: "social.app_orders" });
}

/**
 * The fees the app shows are the ones the router takes from a buy; a sale pays none. Checked where the ports are made, so
 * a wrong setting stops the app's trades instead of showing one fee and taking another.
 */
function checkFees({ fees_bps: fees, chains: { sui } }: AppOrderSettings): void {
  if (!sui.buy) return;
  const taken = runtimeConfig().tradeFee?.bps ?? 0;
  if (fees.coin !== taken || fees.sui_meme !== taken) throw new Error("BLAST_APP_ORDERS_JSON: the fees on Sui must be the router's (BLAST_TRADE_FEE_BPS).");
}

const suiClient = () => socialMainnetClient("social.app-orders-fullnode");

/** Both perps venues over one reading of each. They run with every switch off too, so that a person can always get out. */
function perps() {
  return processSingleton("social.app-perps", () => {
    const api = createAftermathApi();
    const orderDetails = (markets: readonly OrdersOfMarket[], signal: AbortSignal) => readOrderDetails(suiClient(), markets, signal);
    const state = createAftermathState({
      chain: createAftermathChain(suiClient), api, orderDetails,
      stopsOf: async (hashes) => new Map((await perpStopsOf(primary(), hashes)).map(({ hash, ticket }) => [hash, storedStop(ticket)])),
      partner: () => {
        const partner = settings().perps?.aftermath.partner;
        return partner ? { integratorId: partner.id, fee: partner.feeBps * FEE_OF_ONE_BPS } : null;
      },
    });
    const parchmentApi = createParchmentApi();
    const parchment = createParchment({ api: parchmentApi, chain: createParchmentChain(suiClient), settings: () => settings().perps?.parchment ?? { open: false, builder: null } });
    const venues: PerpVenues = {
      aftermath: createAftermathVenue({
        state, executor: () => settings().perps?.aftermath.stop_executor ?? null, limitOrdersOf: (accountId) => limitOrdersOf(primary(), accountId),
        settings: () => ({ limit: settings().perps?.aftermath.limit ?? false, cancelAllMarkets: settings().perps?.aftermath.cancel_all_markets ?? 10 }),
      }),
      parchment: createParchmentVenue(parchment),
    };
    return {
      venues,
      lists: createListVenue({
        api, state, orderDetails, limitOrdersOf: (accountId) => limitOrdersOf(primary(), accountId),
        async addressOf({ account, caller }) {
          if (!account || caller?.kind !== "privy") return null;
          return (await appWallets().ready({ accountId: account.account_id, did: caller.did })).get("sui")?.address ?? null;
        },
      }),
      quotes: createPerpQuotes({
        database: primary, settings, venues: () => venues, key: () => sealingKey(runtimeConfig().subjectPepper, APP_PERP_QUOTE_KEY_PURPOSE), now: Date.now,
        dollars: async (address, signal) => await ports().chains.sui?.balance(address, DOLLAR_ASSETS.sui, signal) ?? null,
      }),
      positions: createPerpPositions({
        venues: { aftermath: readAftermathHoldings({ state, stopRecords: (hashes) => stopRecordsOf(primary(), hashes), partlyStopped: (accountIds) => partlyStoppedOf(primary(), accountIds) }), parchment: readParchmentHoldings(parchment) },
        madeBy: (accountId) => perpAccountsOf(primary(), accountId), usedBy: (accountId) => perpVenuesOf(primary(), accountId),
      }),
      history: createPerpHistory({
        api, parchment: parchmentApi, accountOf: async (address, signal) => accountInUse(await state.accounts(address, signal))?.number ?? null,
        async symbols() {
          const known = new Map((await state.markets()).map(({ marketId, symbol }) => [marketId, symbol]));
          return (marketId) => known.get(marketId) ?? "?";
        },
        ownCloses: (person, transactionIds, positionIds) => ownClosesOf(primary(), person, transactionIds, positionIds), ranStops: (person, transactionIds) => ranStopsOf(primary(), person, transactionIds),
      }),
      markets: createPerpsMarkets({
        state, api, parchment, openPositions: (marketId) => countOpenPositions(suiClient(), marketId), shared: publicReadCache("social"),
        settings: () => {
          const now = settings().perps;
          return { aftermathOpen: now?.aftermath.open ?? false, parchmentOpen: now?.parchment.open ?? false, maxLeverage: now?.max_leverage ?? null };
        },
      }),
    };
  });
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
    const gas = createSuiGas({
      sponsor: sponsorService, ownerOf,
      stops: {
        executor: () => settings().perps?.aftermath.stop_executor ?? null,
        // The person first: somebody who asks too often uses nothing of everybody's.
        allowed: async (did) => (await trafficRateLimiter().consume("social_app_stop", { accountId: did })).allowed && (await trafficRateLimiter().consume("social_app_stop_global", {})).allowed,
      },
    });
    const sui = createSuiChain({
      client: suiClient, chain: socialTradeChain, privy: appPrivy, executions: sponsorExecutions, execute: sponsorExecution, ownerOf, gas,
    });
    const coins = (coinTypes: readonly string[]) => readTradeCoins(socialTradeDatabase(), coinTypes, Date.now());
    const pads = createPadTrades({
      batch: tradeBatchDependencies, freeRouter: socialFreeTradeRouter, swap: createSuiSwap({ now: Date.now, coins }), launchOf: createPadLaunches(padReader()), buying: () => settings().pads, followUpgrades: () => settings().pad_upgrades, gas,
    });
    const trades = createSuiTrades({
      batch: tradeBatchDependencies,
      freeRouter: socialFreeTradeRouter,
      coins,
      pads,
      launchOf: (coinType) => kept(launches, coinType, () => blastLaunchOf(socialTradeDatabase(), coinType)),
      gas,
    });
    return { chains: { sui: sui.chain }, trades: { sui: trades }, sends: { sui: sui.send }, moves: [], perps: createPerpsPort({ venues: () => perps().venues, client: suiClient, gas }) };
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
    createAppOrderRoutes({ kit: sharedSocialRouteKit(), database: primary, settings, ports, engine: orderEngine, quotes: appQuotes, perps, wallets: appWallets, asset }));
}

/** Only while perps are on: these calls help to trade, and nobody needs them to get out. */
export function appPerpsListRoutes(): PerpsListRoutes {
  return processSingleton("social.app-perps-lists", () => createPerpsListRoutes({ kit: sharedSocialRouteKit(), venue: () => (settings().perps ? perps().lists : null) }));
}
export function appPerpsMarketRoutes(): PerpsMarketRoutes {
  return processSingleton("social.app-perps-markets", () => createPerpsMarketRoutes({ kit: sharedSocialRouteKit(), markets: () => (settings().perps ? perps().markets : null), readMs: () => runtimeConfig().appReadMs }));
}

/** Finishes the orders of closed apps, then starts the deletions that waited for them. */
export async function finishAppOrders(): Promise<void> {
  await finishIdleOrders(orderEngine(), primary());
  await startWaitingDeletions(primary(), (operation) => withTransaction(primaryPool(), (transaction) => operation(transaction.forModule("social")), { label: "social.deletion_waited" }));
}
