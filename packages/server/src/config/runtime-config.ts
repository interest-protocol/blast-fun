import { exactPoolRegistration, previewMarkets } from "./exact-pool-registration.ts";
import {
  createRevocationClient,
  type RevocationClient,
} from "@blast/server/modules/social/telegram/agent-client.ts";
import { autoConfig, type AutoConfig } from "@blast/server/modules/social/telegram/auto-config.ts";
import { telegramConfig } from "@blast/server/modules/social/telegram/config.ts";
import { trialInvites } from "@blast/server/modules/social/telegram/trial-store.ts";
import { z } from "zod";

import { parseBlastTradeFee, type BlastTradeFee } from "@blast/core/lib/blast-trade-fee.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { boundedInteger } from "@blast/core/lib/config/bounded-integer.ts";
import {
  PROMOTION_DEFAULT_HOURS,
  PROMOTION_DEFAULT_PRICE_MIST,
  PROMOTION_DEFAULT_SPOTS,
  PROMOTION_PRICE_VERSION,
  PROMOTION_SPOTS,
} from "@blast/core/modules/social/contracts/promotions.ts";
import { COIN_NAME_DEFAULT_DAYS } from "@blast/core/modules/social/contracts/coin-names.ts";
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import {
  optionalSecret,
  requiredSecret,
  requiredValue,
} from "@blast/core/lib/config/secret.ts";
import { quotaNamespace } from "@blast/core/lib/web-security/redis-rate-limits.ts";
import {
  ratePolicyOptionsFromEnvironment,
  type RatePolicyRegistryOptions,
} from "@blast/core/lib/web-security/rate-limits.ts";
import { assertPublishedProfile, parseProfile } from "@blast/core/modules/defillama/contracts.ts";
import { replicaPoolSettingsFromEnvironment } from "@blast/core/modules/database/pool-settings.ts";
import { reportingConnectionUrl } from "@blast/core/modules/database/topology.ts";
import type { DefillamaSettings } from "@blast/core/modules/defillama/runtime.ts";
import { expectedDeployment, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { AccountSettings } from "@blast/core/modules/presale/contracts/account-settings.ts";
import type { PresaleDeploymentState } from "@blast/core/modules/presale/deployment/contracts.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { readPresaleDeploymentIdentity } from "@blast/core/modules/presale/deployment/service.ts";
import {
  blastInfraApiKey,
  blastInfraReadOrigin,
  marketDataOrigin,
  type BlastInfraSettings,
} from "@blast/core/modules/read-routing/blast-infra.ts";
import type { CreateFeePolicy } from "@blast/core/modules/social/contracts/create.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { requiredSiteOrigin } from "@blast/core/lib/site-origin.ts";
import { rotatingGateKeys, type GateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { parsePrivyConfig, type PrivyConfig } from "@blast/server/lib/privy-adapter/http-gateway.ts";
import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import { partnerCapacity, partnerReservedInflight } from "@blast/server/modules/partner-api-keys/capacity.ts";
import { presalePlacesOf } from "@blast/server/modules/sponsor/presale-places.ts";
import {
  cardImageSettingsFromEnvironment,
  type CardImageSettings,
} from "@blast/server/modules/mission-control/card-images/settings.ts";
import { presaleSettingsDefaults } from "@blast/server/modules/presale/settings/routes.ts";
import { gasPoolSettings, type GasPoolSettings } from "@blast/server/modules/sponsor/pool-execute.ts";
import {
  sponsorConfigFromEnvironment,
  type SponsorConfig,
} from "@blast/server/modules/sponsor/service.ts";
import { publicReadNamespace, type PublicReadScope } from "@blast/server/modules/public-reads/namespace.ts";
import { configuredFeePolicy } from "@blast/server/modules/social/create/chain.ts";
import { DEFAULT_PRESALE_FOLLOW_LIMITS, type PresaleFollowLimits } from "@blast/server/modules/social/presales/follow-reader.ts";
import { POOL_SIDES_READS_DEFAULT } from "@blast/server/modules/social/home/pool-side-limits.ts";
import { HOLDER_HEALTH_READS_DEFAULT } from "@blast/server/modules/social/home/trader-stats.ts";
import {
  creatorClaimSignerFromEnvironment,
  type CreatorClaimSigner,
} from "@blast/server/modules/social/creator-claims/signer.ts";
import { postQuantumSignerFromEnvironment } from "@blast/server/modules/social/launch/post-quantum.ts";
import { parseTradeProviders } from "@blast/server/modules/social/trades/aggregator.ts";
import {
  accountActivityConfig,
  type AccountActivitySettings,
} from "@blast/server/modules/analytics/config.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * What the API's route runtimes read from the environment, parsed once. Boot
 * (`backendConfig`) parses it first, so a missing or weak value stops the
 * process instead of failing requests one by one.
 */
export type RuntimeConfig = Readonly<{
  siteOrigin: string;
  telegram: ReturnType<typeof telegramConfig>;
  telegramAiWallet?: Readonly<{
    enabled: boolean;
    auto?: AutoConfig | null;
    refreshEnabled: boolean;
    depositEnabled: boolean;
    invites: ReadonlySet<string>;
  }>;
  telegramAgent?: RevocationClient;
  /** Public Privy delegation identifiers only. The API has no Telegram signing key. */
  telegramManual: Readonly<{ signerId?: string; policyId?: string }>;
  /** Null keeps account telemetry off; invalid enabled settings refuse requests. */
  accountActivity: AccountActivitySettings;
  /** `RATE_LIMIT_SUBJECT_PEPPER`: keys every rate-limit subject hash. */
  subjectPepper: string;
  /** `LAUNCHPAD_SUBJECT_PEPPER`: keys stored launchpad subject hashes. */
  launchpadSubjectPepper: string;
  /** `PRESALE_ADMIN_TOKEN`: the operator bearer for admin routes. */
  adminToken: string;
  /** `ADMIN_LOGIN_ADMISSION_TOKEN`: login admission only; never the admin token. */
  loginAdmissionToken: string;
  cronSecret: string;
  gateKeys: GateKeys;
  privy: PrivyConfig;
  /** `BLAST_NETWORK` + `BLAST_DEPLOYMENT_FINGERPRINT`: required on the API. */
  expectedDeployment: ExpectedDeployment;
  /** The SDK manifest `expectedDeployment` selects; `unavailable` keeps the gate's deployment_unavailable answer. */
  presaleDeployment: PresaleDeploymentState;
  /** `PRESALE_SUI_GRPC_URL` (https only), else the public mainnet fullnode. */
  suiNodeUrl: string;
  /** `BLAST_COIN_SUINS_MAX_CONCURRENCY`, else eight concurrent lookups. */
  coinSuinsMaxConcurrency: number;
  /**
   * What presale buys may take of this server, by its size (`BLAST_BACKEND_MAX_INFLIGHT`, less what partners reserve).
   * `BLAST_PRESALE_SENDS_PER_SERVER`, else twelve: the most it sends at once.
   */
  presalePlaces: ReturnType<typeof presalePlacesOf>;
  /** `BLAST_TRADE_BATCH_CONCURRENCY`, else twelve trades priced at once across every batch in this process. */
  tradeBatchConcurrency: number;
  /** `BLAST_INFRA_ORIGIN` and `BLAST_INFRA_API_KEY` (required), `BLAST_INFRA_READ_MODE`/`_ORIGIN` (optional). */
  infra: BlastInfraSettings & Readonly<{ apiKey: string }>;
  /** `BLAST_MAYAN_BRIDGE_OUT_DEV=1` permits Bridge from Sui on the verified relays of blast.fun and dev; its name predates production. */
  mayanBridgeOutDev: boolean;
  /** `BLAST_APP_PERPS_READS=1`: the iPhone app may look at the perps markets. It trades none of them. */
  appPerpsReads: boolean;
  /** Listed coin types to place before quiet launches, in display order. */
  appTrendingFirst: readonly string[];
  /** `BLAST_TRADE_FEE_BPS` + `BLAST_TRADE_FEE_RECEIVER`; null for no fee. */
  tradeFee: BlastTradeFee | null;
  /** Null while `PRESALE_SPONSOR_ADDRESS` is unset (sponsoring answers service_unavailable). */
  sponsor: SponsorConfig | null;
  /** Null while `PRESALE_GAS_POOL_URL` is unset (execution answers service_unavailable). */
  gasPool: GasPoolSettings | null;
  sponsorRatePolicy: RatePolicyRegistryOptions;
  /** `SOCIAL_TRADE_PROVIDERS`, else the default providers. */
  tradeProviders: readonly string[];
  social: Readonly<{
    createDraftLimit: number;
    createFeePolicy: CreateFeePolicy;
    /** `BLAST_PRESALE_FEE_TREASURY`: the Sui address the presale fee is sent to. Null while unset, and then a presale that asks to pay it cannot be published. */
    presaleFeeTreasury: string | null;
    /** `BLAST_LAUNCH_FEE_TREASURY`: the Sui address launch fees are sent to. Null while unset: launching a coin is free, and a post-quantum fee stays with its worker. */
    launchFeeTreasury: string | null;
    /** Undefined keeps the route kit's default share. */
    routeMetricSampleRate: number | undefined;
  }>;
  presaleSettingsDefaults: AccountSettings;
  /** Null while `CREATOR_CLAIM_SIGNER_KEY` is unset: account claims stay off. */
  creatorClaimSigner: CreatorClaimSigner | null;
  /** Existing SocialData key, usable for new fee assignments only when explicitly enabled. */
  launchCreatorXSocialDataKey: string | null;
  launchCreatorXLookupConcurrency: number;
  launchPostQuantum: ReturnType<typeof postQuantumSignerFromEnvironment>;
  /** `SOCIAL_DATA_API_KEY`: SocialData key for Home creators' X follower counts; null keeps them off. */
  homeSocialDataKey: string | null;
  /** `BLAST_HOME_X_FOLLOWER_DAILY_LOOKUPS`, else 5,000: X profiles the backend processes together may read for Home through SocialData per UTC day ($0.0002 each). */
  homeXFollowerDailyLookups: number;
  /** `BLAST_HOME_HOLDER_HEALTH_READS`, else `HOLDER_HEALTH_READS_DEFAULT` (2): holder health reads one process runs at once for Trending. */
  homeHolderHealthReads: number;
  /** `BLAST_HOME_POOL_SIDES_READS`, else 2: outstanding pool-sides replica reads per process. */
  homePoolSidesReads: number;
  /** `BLAST_HOME_TRADER_CANDIDATES`, else 100 (1–1,000): the most recently active accounts the Home traders leaderboard prices per window (`readHomeTraders`). */
  homeTraderCandidates: number;
  routedTradeLimit: number;
  walletMapLimit: number;
  /**
   * `BLAST_HOME_NET_FROM_SIDES`, on unless `0` or `false`: Home's net from blast-infra's per-pool buy/sell sides.
   * Turn it off while blast-infra's writer runs below 4b54d4b (its buy side goes stale on reused slots); Home then
   * counts the net from its per-trade reads. Revoking SELECT on `chain_read_v1.pool_activity_sides` from the reader
   * role does the same without a deploy here.
   */
  homeNetFromSides: boolean;
  /**
   * `BLAST_HOME_TRADERS_INFRA_RANK`, off unless `1` or `true`: the Home PnL board (and Home's pro traders) rank
   * from blast-infra's `chain_read_v1.account_pnl_rank`. While the view is missing, empty, failing or
   * without accounts the stored ranking (`social_trader_pnl`) has, the board keeps that one.
   */
  homeTradersInfraRank: boolean;
  /** `BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR`, else 200 (1–10,000): active theses one listed coin takes per hour, counted at insert. */
  coinThesesPerCoinHour: number;
  /** Concurrent uncached App Home threshold builds in this API process. */
  homeFilteredBuilds: number;
  /** `BLAST_HOME_BUILD_READS`, else 4 (1–50): replica reads the app Home's builds send at once in this API process, always at least one fewer than `DATABASE_REPLICA_POOL_MAX` (unless that is 1): the other reads keep a connection. */
  homeBuildReads: number;
  /** `LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN`; null keeps launch asset uploads off. */
  launchAssetBlobToken: string | null;
  cardImages: CardImageSettings;
  /** Null while `DEFILLAMA_READ_DATABASE_URL` is unset. */
  defillama: DefillamaSettings | null;
  /** Null when shared public caching is not configured: reads go uncached. */
  publicReadNamespaces: Readonly<Record<PublicReadScope, string>> | null;
  presaleFollow: PresaleFollowLimits;
  /** Null while `BLAST_PROMOTION_TREASURY` is unset or promotions are paused: nothing can be bought. */
  promotions: PromotionSettings | null;
  /**
   * Whether this service may read Trending's paid spots
   * (`mission_control_promoted_coin`, migration 0219). Off unless
   * `BLAST_PROMOTED_SPOTS_READ=1`, because code reaches a deployment before
   * its migration does, and the databases a service reads are not all the one
   * our migrations run on: Home's reads go to the read replica, and the Dev
   * Home publisher reads a replica migrated from `main`. A read of a table
   * that is not there fails inside Home's transaction and takes its whole
   * snapshot down, so this stays off until the migration is on the database
   * this service reads.
   */
  promotedSpotsRead: boolean;
  /** Null while `BLAST_COIN_NAME_TREASURY` is unset or names are paused: nothing can be bought. */
  coinNames: CoinNameSettings | null;
  /** `BLAST_COIN_NAMES_READ=1`: the coin-names table is on the database this service reads. */
  coinNamesRead: boolean;
  /** The namespace of the partner quota and of the SocialData account's breaker, hashed from the raw `BLAST_REDIS_NAMESPACE` and deployment identity. */
  quotaNamespace: string;
}>;

/**
 * Whether this service may read Trending's paid spots. Read straight from the
 * environment rather than through `runtimeConfig()`, because Home asks it on
 * every page and `runtimeConfig()` demands the operator tokens: Home must not
 * answer 503 because an admin credential is missing from a deployment that
 * only serves reads. `RuntimeConfig.promotedSpotsRead` is this same function,
 * so the two can never disagree.
 */
export function promotedSpotsRead(environment: Environment = process.env): boolean {
  return environment.BLAST_PROMOTED_SPOTS_READ === "1";
}

/** Home SQL and the cached pool reader share one validated registration at startup. */
export function poolRegistrationsFromEnvironment(environment: Environment = process.env) {
  const exactPool = exactPoolRegistration(environment.BLAST_EXACT_POOL_JSON);
  return { exactPool, previews: previewMarkets(environment.BLAST_PREVIEW_MARKETS_JSON, exactPool) };
}

/** The process's runtime config, parsed from `process.env` on first use. */
export function runtimeConfig(): RuntimeConfig {
  return processSingleton("runtimeConfig", () => parseRuntimeConfig(process.env));
}

/** Only the API has partners; a worker sends no buys and has no such setting. */
function reservedForPartners(environment: Environment): number {
  const capacity = environment.BLAST_PARTNER_CAPACITY_CONFIG;
  return capacity ? partnerReservedInflight(partnerCapacity(capacity)) : 0;
}

export function parseRuntimeConfig(environment: Environment): RuntimeConfig {
  const adminToken = requiredSecret(environment, "PRESALE_ADMIN_TOKEN");
  const loginAdmissionToken = requiredSecret(environment, "ADMIN_LOGIN_ADMISSION_TOKEN");
  if (loginAdmissionToken === adminToken) {
    throw new Error("ADMIN_LOGIN_ADMISSION_TOKEN must differ from PRESALE_ADMIN_TOKEN.");
  }

  const deployment = requiredDeployment(environment);
  const presaleDeployment = readPresaleDeploymentIdentity(environment);
  const tradeFee = parsed(
    "BLAST_TRADE_FEE_BPS and BLAST_TRADE_FEE_RECEIVER must be set together: 0 to 1000 BPS and a nonzero Sui address.",
    () => parseBlastTradeFee(environment),
  );

  const telegram = telegramConfig(environment);
  return {
    siteOrigin: requiredSiteOrigin(environment),
    telegram,
    telegramAiWallet: telegram
      ? {
          enabled: environment.BLAST_TELEGRAM_AI_WALLET === "true",
          auto: autoConfig(environment),
          refreshEnabled: environment.BLAST_TELEGRAM_WALLET_REFRESH === "true",
          depositEnabled: environment.BLAST_TELEGRAM_AI_DEPOSITS === "true",
          invites: trialInvites(environment.BLAST_TELEGRAM_TRIAL_IDS),
        }
      : undefined,
    telegramAgent: telegram ? createRevocationClient(environment) : undefined,
    telegramManual: telegram
      ? {
          signerId: environment.BLAST_TELEGRAM_SIGNER_ID,
          policyId: environment.BLAST_TELEGRAM_POLICY_ID,
        }
      : {},
    accountActivity: accountActivityConfig(environment),
    subjectPepper: requiredSecret(environment, "RATE_LIMIT_SUBJECT_PEPPER"),
    launchpadSubjectPepper: requiredSecret(environment, "LAUNCHPAD_SUBJECT_PEPPER"),
    adminToken,
    loginAdmissionToken,
    cronSecret: requiredSecret(environment, "CRON_SECRET"),
    gateKeys: rotatingGateKeys(
      requiredSecret(environment, "BLAST_GATE_SECRET"),
      optionalSecret(environment, "BLAST_GATE_SECRET_PREVIOUS"),
    ),
    privy: parsePrivyConfig(environment),
    expectedDeployment: deployment,
    presaleDeployment,
    suiNodeUrl: suiNodeUrl(environment),
    coinSuinsMaxConcurrency: concurrencyFromEnvironment(environment, "BLAST_COIN_SUINS_MAX_CONCURRENCY", 8, 32),
    presalePlaces: presalePlacesOf(
      concurrencyFromEnvironment(environment, "BLAST_BACKEND_MAX_INFLIGHT", 64, 256) - reservedForPartners(environment),
      concurrencyFromEnvironment(environment, "BLAST_PRESALE_SENDS_PER_SERVER", 12, 64),
    ),
    tradeBatchConcurrency: concurrencyFromEnvironment(environment, "BLAST_TRADE_BATCH_CONCURRENCY", 12, 64),
    infra: infraSettings(environment),
    mayanBridgeOutDev: environment.BLAST_MAYAN_BRIDGE_OUT_DEV === "1",
    appPerpsReads: environment.BLAST_APP_PERPS_READS === "1",
    appTrendingFirst: parsed("BLAST_APP_TRENDING_FIRST must list distinct canonical coin types.", () => {
      const value = environment.BLAST_APP_TRENDING_FIRST?.trim();
      if (!value) return [SUI_COIN_TYPE];
      return z.array(z.string().trim().regex(COIN_TYPE)).max(100)
        .refine((types) => new Set(types).size === types.length).parse(value.split(","));
    }),
    tradeFee,
    sponsor: sponsorConfigFromEnvironment(environment, tradeFee),
    gasPool: gasPoolSettings(environment),
    sponsorRatePolicy: ratePolicyOptionsFromEnvironment(environment),
    tradeProviders: parsed(
      "SOCIAL_TRADE_PROVIDERS must list providers the trade path builds.",
      () => parseTradeProviders(environment.SOCIAL_TRADE_PROVIDERS),
    ),
    social: {
      createDraftLimit: boundedInteger(environment, "SOCIAL_CREATE_DRAFT_LIMIT", 25, 1, 100),
      createFeePolicy: configuredFeePolicy(environment.SOCIAL_CREATE_FEE_POLICY),
      presaleFeeTreasury: feeTreasury(environment, "BLAST_PRESALE_FEE_TREASURY"),
      launchFeeTreasury: feeTreasury(environment, "BLAST_LAUNCH_FEE_TREASURY"),
      routeMetricSampleRate: routeMetricSampleRate(environment),
    },
    presaleSettingsDefaults: presaleSettingsDefaults(environment),
    creatorClaimSigner: creatorClaimSignerFromEnvironment(environment),
    launchCreatorXSocialDataKey: environment.LAUNCH_CREATOR_X_ENABLED === "true"
      ? environment.SOCIAL_DATA_API_KEY?.trim() || null
      : null,
    launchCreatorXLookupConcurrency: concurrencyFromEnvironment(environment, "LAUNCH_CREATOR_X_LOOKUP_CONCURRENCY", 4, 16),
    launchPostQuantum: postQuantumSignerFromEnvironment(environment),
    homeSocialDataKey: environment.SOCIAL_DATA_API_KEY?.trim() || null,
    homeXFollowerDailyLookups: boundedInteger(environment, "BLAST_HOME_X_FOLLOWER_DAILY_LOOKUPS", 5_000, 0, 50_000),
    homeHolderHealthReads: concurrencyFromEnvironment(environment, "BLAST_HOME_HOLDER_HEALTH_READS", HOLDER_HEALTH_READS_DEFAULT, 16),
    homePoolSidesReads: concurrencyFromEnvironment(environment, "BLAST_HOME_POOL_SIDES_READS", POOL_SIDES_READS_DEFAULT, 16),
    homeTraderCandidates: boundedInteger(environment, "BLAST_HOME_TRADER_CANDIDATES", 100, 1, 1_000),
    walletMapLimit: boundedInteger(environment, "BLAST_WALLET_MAP_LIMIT", 12, 1, 50),
    routedTradeLimit: boundedInteger(environment, "BLAST_ROUTED_TRADE_LIMIT", 2, 1, 8),
    homeFilteredBuilds: concurrencyFromEnvironment(environment, "BLAST_HOME_FILTERED_BUILDS", 1, 4),
    homeBuildReads: Math.min(concurrencyFromEnvironment(environment, "BLAST_HOME_BUILD_READS", 4, 50), Math.max(1, replicaPoolSettingsFromEnvironment(environment).max - 1)),
    homeNetFromSides: switchFromEnvironment(environment, "BLAST_HOME_NET_FROM_SIDES", true),
    homeTradersInfraRank: switchFromEnvironment(environment, "BLAST_HOME_TRADERS_INFRA_RANK", false),
    coinThesesPerCoinHour: boundedInteger(environment, "BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR", 200, 1, 10_000),
    launchAssetBlobToken: environment.LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN?.trim() || null,
    cardImages: cardImageSettingsFromEnvironment(environment),
    defillama: defillamaSettings(environment, deployment),
    publicReadNamespaces: publicReadNamespaces(environment),
    presaleFollow: {
      fleetSlots: concurrencyFromEnvironment(environment, "BLAST_PRESALE_FOLLOW_FLEET_LIMIT", DEFAULT_PRESALE_FOLLOW_LIMITS.fleetSlots, 32),
      processSlots: concurrencyFromEnvironment(environment, "BLAST_PRESALE_FOLLOW_PROCESS_LIMIT", DEFAULT_PRESALE_FOLLOW_LIMITS.processSlots, 16),
    },
    promotions: promotionSettings(environment),
    promotedSpotsRead: promotedSpotsRead(environment),
    coinNames: coinNameSettings(environment),
    coinNamesRead: coinNamesRead(environment),
    quotaNamespace: quotaNamespace(environment.BLAST_REDIS_NAMESPACE, deploymentIdentity(environment)),
  };
}

/** An on/off setting: `1` or `true` on, `0` or `false` off, unset or empty its default; anything else fails boot. */
export function switchFromEnvironment(environment: Environment, name: string, fallback: boolean): boolean {
  const value = environment[name]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  throw new Error(`${name} must be 1, true, 0 or false.`);
}

/**
 * What a promoted coin costs and where the money goes (`contracts/promotions.ts`).
 *
 * - `BLAST_PROMOTION_TREASURY`: the Sui address every payment is sent to. Unset
 *   keeps promotions closed, so a deployment that has nowhere to be paid never
 *   sells one.
 * - `BLAST_PROMOTIONS_PAUSED=1`: stops selling. Nothing new can be bought, and
 *   the days already paid for keep running, because the money arrived and the
 *   day is owed. To stop one of those, an operator pulls it with a reason
 *   (`promotions/admin-route.ts`); at most four run at a time, so stopping the
 *   product completely is this switch plus up to four pulls.
 * - `BLAST_PROMOTION_PRICE_SUI`, `BLAST_PROMOTION_SPOTS`, `BLAST_PROMOTION_HOURS`:
 *   the price, how many run at once and how long each lasts, so Jose can move
 *   the price without a deploy. The spots cap can only narrow what
 *   `PROMOTION_SPOTS` allows; it can never add a spot, and never spot 1.
 * - `BLAST_PROMOTION_TEST_BUYERS`: Sui addresses, comma separated. While set,
 *   only these wallets are offered a spot or can buy one; everyone else is
 *   answered as if promotions were closed. For a live test at a test price.
 */
export type PromotionSettings = Readonly<{
  treasury: string;
  priceMist: bigint;
  spots: number;
  hours: number;
  priceVersion: string;
  /** Null sells to everyone. */
  testBuyers: readonly string[] | null;
}>;

const ZERO_ADDRESS = `0x${"0".repeat(64)}`;

function feeTreasury(environment: Environment, name: "BLAST_PRESALE_FEE_TREASURY" | "BLAST_LAUNCH_FEE_TREASURY"): string | null {
  const treasury = environment[name]?.trim();
  if (!treasury) return null;
  checkTreasury(treasury, name);
  return normalizeSuiAddress(treasury);
}

/** Throws unless `treasury` is a full 32-byte Sui address that is not the zero address. */
function checkTreasury(treasury: string, key: string): void {
  // The raw value, not the normalized one: `normalizeSuiAddress` zero-pads, so
  // a truncated address like `0xdead` would pass as a real one and every
  // payment would go to an address nobody holds.
  if (!isValidSuiAddress(treasury) || normalizeSuiAddress(treasury) === ZERO_ADDRESS) {
    // Two different checks, on two different values, and both are needed.
    //
    // The shape check uses the raw value because `normalizeSuiAddress`
    // zero-pads: `0xdead` normalizes into a well-formed address nobody holds,
    // and every payment would go there.
    //
    // The zero check uses the normalized value because the zero address has
    // more than one spelling. `0x` and 64 zeros is the obvious one; `0X` with
    // a capital X, and 64 zeros with no prefix at all, both pass the shape
    // check and both normalize to the same address nobody holds. Comparing the
    // raw text would catch only the spelling I happened to think of.
    //
    // Ours, not the SDK's: `isValidSuiAddress` documents itself as a shape
    // check, and the zero address is a real shape.
    throw new Error(`${key} must be a full 32-byte Sui address that is not the zero address.`);
  }
}

/**
 * Where a coin name's money goes and how long a name lasts
 * (`contracts/coin-names.ts`). What it costs is only on the admin website
 * (`sale-prices/prices.ts`).
 *
 * - `BLAST_COIN_NAME_TREASURY`: the Sui address every payment is sent to. Unset
 *   keeps names closed.
 * - `BLAST_COIN_NAMES_PAUSED=1`: stops selling. Names already paid for keep
 *   running; an operator revokes one with a reason.
 * - `BLAST_COIN_NAME_DAYS`: how long a name lasts.
 */
export type CoinNameSettings = Readonly<{ treasury: string; days: number }>;

function coinNameSettings(environment: Environment): CoinNameSettings | null {
  const treasury = environment.BLAST_COIN_NAME_TREASURY?.trim();
  if (!treasury || environment.BLAST_COIN_NAMES_PAUSED === "1") return null;
  checkTreasury(treasury, "BLAST_COIN_NAME_TREASURY");
  return {
    treasury: normalizeSuiAddress(treasury),
    days: boundedInteger(environment, "BLAST_COIN_NAME_DAYS", COIN_NAME_DEFAULT_DAYS, 1, 3660),
  };
}

/**
 * Whether this service may read coin names (`mission_control_coin_name`,
 * migration 0220). Off unless `BLAST_COIN_NAMES_READ=1`, for the reason
 * `promotedSpotsRead` gives: code reaches a deployment before its migration.
 * Read straight from the environment, because the coin page asks it.
 */
export function coinNamesRead(environment: Environment = process.env): boolean {
  return environment.BLAST_COIN_NAMES_READ === "1";
}

function promotionSettings(environment: Environment): PromotionSettings | null {
  const treasury = environment.BLAST_PROMOTION_TREASURY?.trim();
  if (!treasury || environment.BLAST_PROMOTIONS_PAUSED === "1") return null;
  checkTreasury(treasury, "BLAST_PROMOTION_TREASURY");
  const sui = environment.BLAST_PROMOTION_PRICE_SUI?.trim();
  const priceMist = sui === undefined || sui === ""
    ? PROMOTION_DEFAULT_PRICE_MIST
    : parsed("BLAST_PROMOTION_PRICE_SUI must be a whole number of SUI from 1 to 100000.", () => {
      const value = z.coerce.number().int().min(1).max(100_000).parse(sui);
      return BigInt(value) * 1_000_000_000n;
    });
  return {
    treasury: normalizeSuiAddress(treasury),
    priceMist,
    spots: boundedInteger(environment, "BLAST_PROMOTION_SPOTS", PROMOTION_DEFAULT_SPOTS, 0, PROMOTION_SPOTS.length),
    hours: boundedInteger(environment, "BLAST_PROMOTION_HOURS", PROMOTION_DEFAULT_HOURS, 1, 168),
    priceVersion: PROMOTION_PRICE_VERSION,
    testBuyers: promotionTestBuyers(environment.BLAST_PROMOTION_TEST_BUYERS),
  };
}

/**
 * The price list `buyer` can buy a spot from, or null while promotions are
 * closed to them. Nothing is sold while this deployment cannot show a paid spot
 * (`promotedSpotsRead`): a day bought there would be a day of nothing. Days
 * already paid for are unaffected, because settling never asks this.
 */
export function promotionsFor(
  buyer: string | null,
  { promotions, promotedSpotsRead }: Pick<RuntimeConfig, "promotions" | "promotedSpotsRead"> = runtimeConfig(),
): PromotionSettings | null {
  if (promotions === null || promotions.spots === 0 || !promotedSpotsRead) return null;
  const { testBuyers } = promotions;
  return testBuyers === null || (buyer !== null && testBuyers.includes(buyer)) ? promotions : null;
}

/** A set but unreadable list stops boot: a typo must never open a test sale to everyone. */
function promotionTestBuyers(raw: string | undefined): readonly string[] | null {
  if (raw === undefined) return null;
  const buyers = raw.split(",").map((address) => address.trim());
  if (!buyers.every((address) => /^0x[0-9a-fA-F]{64}$/.test(address))) {
    throw new Error("BLAST_PROMOTION_TEST_BUYERS must be full Sui addresses, separated by commas.");
  }
  return buyers.map((address) => normalizeSuiAddress(address));
}

/** Runs a parser whose own message may repeat the value; boot sees only `message`. */
function parsed<T>(message: string, parse: () => T): T {
  try {
    return parse();
  } catch {
    throw new Error(message);
  }
}

function requiredDeployment(environment: Environment): ExpectedDeployment {
  const deployment = expectedDeployment(environment);
  if (deployment === null) {
    throw new Error("BLAST_NETWORK and BLAST_DEPLOYMENT_FINGERPRINT must be set.");
  }
  return deployment;
}

/** A refused `PRESALE_SUI_GRPC_URL` stops boot: the public node never stands in for it. */
export function suiNodeUrl(environment: Environment = process.env): string {
  const url = mainnetNodeUrl(environment);
  if (url === null) {
    throw new Error("PRESALE_SUI_GRPC_URL must be an https URL.");
  }
  return url;
}

function infraSettings(environment: Environment): BlastInfraSettings & Readonly<{ apiKey: string }> {
  requiredValue(environment, "BLAST_INFRA_API_KEY");
  return {
    origin: marketDataOrigin(environment),
    apiKey: blastInfraApiKey(environment) as string,
    readOrigin: blastInfraReadOrigin(environment),
  };
}

/** `SOCIAL_ROUTE_METRIC_SAMPLE_RATE`: a share from 0 to 1; unset or blank keeps the default. */
function routeMetricSampleRate(environment: Environment): number | undefined {
  const raw = environment.SOCIAL_ROUTE_METRIC_SAMPLE_RATE?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!z.number().min(0).max(1).safeParse(value).success) {
    throw new Error("SOCIAL_ROUTE_METRIC_SAMPLE_RATE must be a number from 0 to 1.");
  }
  return value;
}

/** The reporting database and its published profile, checked against the deployment once. */
function defillamaSettings(environment: Environment, deployment: ExpectedDeployment): DefillamaSettings | null {
  const url = environment.DEFILLAMA_READ_DATABASE_URL;
  if (!url) return null;
  const profile = parsed("DEFILLAMA_PROFILE must be the published deployment's profile JSON.", () => {
    const value = parseProfile(JSON.parse(environment.DEFILLAMA_PROFILE ?? "null"));
    assertPublishedProfile(value, deployment);
    return value;
  });
  return { url: reportingConnectionUrl(url, "DEFILLAMA_READ_DATABASE_URL", environment), profile };
}

/**
 * The shared public-read cache namespaces, hashed from the raw inputs exactly
 * as `publicReadNamespace` reads them. Null when caching is not configured
 * (no replica, no Redis namespace): those reads run uncached.
 */
function publicReadNamespaces(
  environment: Environment,
): Readonly<Record<PublicReadScope, string>> | null {
  try {
    const identity = deploymentIdentity(environment);
    return {
      presales: publicReadNamespace("presales", identity, environment),
      prices: publicReadNamespace("prices", identity, environment),
      market: publicReadNamespace("market", identity, environment),
      social: publicReadNamespace("social", identity, environment),
    };
  } catch {
    return null;
  }
}

