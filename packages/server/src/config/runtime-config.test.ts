import assert from "node:assert/strict";
import test from "node:test";

import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { quotaNamespace } from "@blast/core/lib/web-security/redis-rate-limits.ts";
import { PUBLIC_READ_SCOPES, publicReadNamespace } from "@blast/server/modules/public-reads/namespace.ts";
import { parseRuntimeConfig, promotionsFor } from "./runtime-config.ts";
import { RUNTIME_TEST_ENVIRONMENT } from "../../test/fixtures/config/runtime-config.ts";

const base = RUNTIME_TEST_ENVIRONMENT;
const short = "x".repeat(31);

test("disabled Telegram ignores staged credentials while enabled configuration fails closed", () => {
  const staging = {
    ...base,
    BLAST_TELEGRAM_CLIENT_ID: "12345678",
    BLAST_TELEGRAM_BOT_USERNAME: "PilotBot",
    BLAST_TELEGRAM_AI_WALLET: "true",
    BLAST_TELEGRAM_WALLET_REFRESH: "true",
    BLAST_TELEGRAM_AI_DEPOSITS: "true",
    BLAST_TELEGRAM_TRIAL_IDS: "invalid",
    BLAST_TELEGRAM_SIGNER_ID: "staged",
    BLAST_AGENT_REVOKE_SECRET: "partial",
  };
  for (const enabled of [undefined, "false"]) {
    const config = parseRuntimeConfig({ ...staging, BLAST_TELEGRAM_ENABLED: enabled });
    assert.equal(config.telegram, null);
    assert.equal(config.telegramAiWallet, undefined);
    assert.equal(config.telegramAgent, undefined);
    assert.deepEqual(config.telegramManual, {});
  }
  const on = { ...staging, BLAST_TELEGRAM_ENABLED: "true" };
  assert.throws(() => parseRuntimeConfig(on), /INVALID_TELEGRAM_TRIAL_IDS/);
  assert.throws(() => parseRuntimeConfig({ ...on, BLAST_TELEGRAM_TRIAL_IDS: "1234" }), /AGENT/);
});

test("Telegram wallet refresh is a separate opt-in", () => {
  const telegram = {
    ...base,
    BLAST_TELEGRAM_ENABLED: "true",
    BLAST_TELEGRAM_CLIENT_ID: "12345678",
    BLAST_TELEGRAM_BOT_USERNAME: "PilotBot",
    BLAST_TELEGRAM_AI_WALLET: "true",
  };
  assert.equal(parseRuntimeConfig(telegram).telegramAiWallet?.refreshEnabled, false);
  const enabled = parseRuntimeConfig({ ...telegram, BLAST_TELEGRAM_WALLET_REFRESH: "true" });
  assert.equal(enabled.telegramAiWallet?.refreshEnabled, true);
  assert.equal(enabled.telegramAiWallet?.depositEnabled, false);
});

test("a missing required value stops boot and names only the variable", () => {
  assert.throws(
    () => parseRuntimeConfig({ ...base, LAUNCHPAD_SUBJECT_PEPPER: undefined }),
    /^Error: LAUNCHPAD_SUBJECT_PEPPER must be set\.$/,
  );
  assert.throws(
    () => parseRuntimeConfig({ ...base, PRIVY_APP_SECRET: "" }),
    /^Error: PRIVY_APP_SECRET must be set\.$/,
  );
});

test("a secret under 32 characters stops boot, optional or not, without echoing it", () => {
  for (const name of ["PRESALE_ADMIN_TOKEN", "BLAST_GATE_SECRET_PREVIOUS"]) {
    assert.throws(
      () => parseRuntimeConfig({ ...base, [name]: short }),
      (error: Error) =>
        error.message === `${name} must be at least 32 characters.` && !error.message.includes(short),
    );
  }
});

test("unset optionals pass, and secrets are kept exactly as set", () => {
  const padded = ` ${"p".repeat(32)} `;
  const config = parseRuntimeConfig({ ...base, RATE_LIMIT_SUBJECT_PEPPER: padded });

  assert.equal(config.subjectPepper, padded);
  assert.deepEqual(config.gateKeys, { signing: base.BLAST_GATE_SECRET, verifying: [base.BLAST_GATE_SECRET] });
});

test("the login admission token must differ from the admin token", () => {
  assert.throws(
    () => parseRuntimeConfig({ ...base, ADMIN_LOGIN_ADMISSION_TOKEN: base.PRESALE_ADMIN_TOKEN }),
    /^Error: ADMIN_LOGIN_ADMISSION_TOKEN must differ from PRESALE_ADMIN_TOKEN\.$/,
  );
});

const SPONSOR = "0x" + "5".repeat(64);
const REPLICA = "postgresql://reader:leak-replica-password@reader.example:5432/production";

// This fails if a required value could be left unset and the API still booted on a silent default.
test("each new required value stops boot when unset, naming only the variable", () => {
  const pair = /^BLAST_NETWORK \(mainnet\) and BLAST_DEPLOYMENT_FINGERPRINT \(64 lowercase hex\) are set together\.$/;
  for (const [unset, message] of [
    [["BLAST_NETWORK", "BLAST_DEPLOYMENT_FINGERPRINT"], /^BLAST_NETWORK and BLAST_DEPLOYMENT_FINGERPRINT must be set\.$/],
    [["BLAST_NETWORK"], pair],
    [["BLAST_DEPLOYMENT_FINGERPRINT"], pair],
    [["BLAST_INFRA_ORIGIN"], /^BLAST_INFRA_ORIGIN is required for market reads\.$/],
    [["BLAST_INFRA_API_KEY"], /^BLAST_INFRA_API_KEY must be set\.$/],
    [["BLAST_REDIS_NAMESPACE"], /^BLAST_REDIS_NAMESPACE must identify the network, deployment and environment\.$/],
  ] as const) {
    const environment = { ...base, ...Object.fromEntries(unset.map((name) => [name, undefined])) };
    assert.throws(() => parseRuntimeConfig(environment), (error: Error) => message.test(error.message), unset.join(", "));
  }
});

test("Trending uses the configured order of canonical types and rejects duplicate or malformed entries", () => {
  const first = (value: string) => parseRuntimeConfig({ ...base, BLAST_APP_TRENDING_FIRST: value }).appTrendingFirst;
  const types = [2, 1].map((n) => `0x${String(n).padStart(64, "0")}::test::T`);
  assert.deepEqual(first(types.join(", ")), types);
  assert.throws(() => first([...types, ...types].join(",")), /BLAST_APP_TRENDING_FIRST/);
  assert.throws(() => first("ABC"), /BLAST_APP_TRENDING_FIRST/);
});

// This fails if an unset optional turned its feature on, or stopped boot.
test("unset optionals leave their features off", () => {
  const config = parseRuntimeConfig(base);
  assert.equal(config.sponsor, null);
  assert.equal(config.gasPool, null);
  assert.equal(config.defillama, null);
  assert.equal(config.creatorClaimSigner, null);
  assert.equal(config.launchAssetBlobToken, null);
  assert.equal(config.tradeFee, null);
  assert.equal(config.appPerpsReads, false);
  assert.deepEqual(config.appTrendingFirst, [SUI_COIN_TYPE]);
  assert.equal(config.publicReadNamespaces, null, "no replica: public reads go uncached");
  assert.equal(config.cardImages.store.blobToken, null);
  assert.equal(config.social.routeMetricSampleRate, undefined);
  assert.equal(config.social.createDraftLimit, 25);
  assert.deepEqual(config.presaleSettingsDefaults, { explorer: "suivision", theme: "system" });
  assert.equal(config.infra.readOrigin, null);
  // The card store's token never turns on launch assets, and a blank one is unset.
  assert.equal(parseRuntimeConfig({ ...base, BLOB_READ_WRITE_TOKEN: "card-token" }).launchAssetBlobToken, null);
  assert.equal(parseRuntimeConfig({ ...base, LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN: "  " }).launchAssetBlobToken, null);
  assert.equal(parseRuntimeConfig({ ...base, LAUNCH_ASSET_BLOB_READ_WRITE_TOKEN: " launch-token " }).launchAssetBlobToken, "launch-token");
});

test("the shared SocialData key enables new X fee assignments only with the launch flag", () => {
  const environment = { ...base, SOCIAL_DATA_API_KEY: " fixture-key " };
  assert.equal(parseRuntimeConfig(environment).launchCreatorXSocialDataKey, null);
  assert.equal(parseRuntimeConfig({ ...environment, LAUNCH_CREATOR_X_ENABLED: "false" }).launchCreatorXSocialDataKey, null);
  assert.equal(parseRuntimeConfig({ ...environment, LAUNCH_CREATOR_X_ENABLED: "true" }).launchCreatorXSocialDataKey, "fixture-key");
  assert.equal(parseRuntimeConfig({ ...base, LAUNCH_CREATOR_X_ENABLED: "true" }).launchCreatorXSocialDataKey, null);
});

// This fails if a set but invalid value booted (as a default, or as the feature off), or if its message repeated the value.
test("a set but invalid value stops boot, naming the variable and never the value", () => {
  const rows: ReadonlyArray<readonly [string, Readonly<Record<string, string>>]> = [
    ["PRESALE_SUI_GRPC_URL", { PRESALE_SUI_GRPC_URL: "http://leak-node.example/" }],
    ["BLAST_INFRA_ORIGIN", { BLAST_INFRA_ORIGIN: "ftp://leak-origin.example" }],
    ["BLAST_INFRA_API_KEY", { BLAST_INFRA_API_KEY: "leak-key" }],
    ["BLAST_INFRA_READ_MODE", { BLAST_INFRA_READ_MODE: "leak-mode" }],
    ["BLAST_REDIS_NAMESPACE", { BLAST_REDIS_NAMESPACE: "!leak-namespace" }],
    ["BLAST_NETWORK", { BLAST_NETWORK: "leak-network" }],
    ["SOCIAL_CREATE_DRAFT_LIMIT", { SOCIAL_CREATE_DRAFT_LIMIT: "leak-limit" }],
    ["SOCIAL_CREATE_FEE_POLICY", { SOCIAL_CREATE_FEE_POLICY: "leak,1,2" }],
    ["BLAST_PRESALE_FEE_TREASURY", { BLAST_PRESALE_FEE_TREASURY: "0x1eak" }],
    ["BLAST_LAUNCH_FEE_TREASURY", { BLAST_LAUNCH_FEE_TREASURY: "0x1eak" }],
    ["SOCIAL_ROUTE_METRIC_SAMPLE_RATE", { SOCIAL_ROUTE_METRIC_SAMPLE_RATE: "7.25" }],
    ["SOCIAL_TRADE_PROVIDERS", { SOCIAL_TRADE_PROVIDERS: "LEAKDEX" }],
    ["PRESALE_DEFAULT_EXPLORER", { PRESALE_DEFAULT_EXPLORER: "leak-explorer" }],
    ["PRESALE_DEFAULT_THEME", { PRESALE_DEFAULT_THEME: "leak-theme" }],
    ["PRESALE_SPONSOR_ADDRESS", { PRESALE_SPONSOR_ADDRESS: "leak-address" }],
    ["PRESALE_SPONSOR_MAX_GAS_MIST", { PRESALE_SPONSOR_ADDRESS: SPONSOR, PRESALE_SPONSOR_MAX_GAS_MIST: "leak-gas" }],
    ["PRESALE_SPONSOR_SWAP_TARGETS", { PRESALE_SPONSOR_ADDRESS: SPONSOR, PRESALE_SPONSOR_SWAP_TARGETS: "leak-targets" }],
    ["PRESALE_SPONSOR_DAILY_CAP", { PRESALE_SPONSOR_DAILY_CAP: "leak-cap" }],
    ["PRESALE_SPONSOR_EXEC_DAILY_CAP", { PRESALE_SPONSOR_EXEC_DAILY_CAP: "leak-cap" }],
    ["BLAST_TRADE_FEE_BPS", { BLAST_TRADE_FEE_BPS: "leak-bps", BLAST_TRADE_FEE_RECEIVER: SPONSOR }],
    ["BLAST_TRADE_FEE_RECEIVER", { BLAST_TRADE_FEE_BPS: "50", BLAST_TRADE_FEE_RECEIVER: "leak-receiver" }],
    ["CREATOR_CLAIM_SIGNER_KEY", { CREATOR_CLAIM_SIGNER_KEY: "suiprivkey1leak" }],
    ["DEFILLAMA_PROFILE", { DEFILLAMA_READ_DATABASE_URL: REPLICA, DEFILLAMA_PROFILE: "{\"leak\":1}" }],
    ["CARD_IMAGE_BLOB_ACCESS", { CARD_IMAGE_BLOB_ACCESS: "leak-access" }],
    ["CARD_RENDER_CONCURRENCY", { CARD_RENDER_CONCURRENCY: "leak-concurrency" }],
    ["PRESALE_GAS_POOL_URL", { PRESALE_GAS_POOL_URL: "leak-pool" }],
  ];
  for (const [name, overrides] of rows) {
    assert.throws(
      () => parseRuntimeConfig({ ...base, ...overrides }),
      (error: Error) => {
        assert.match(error.message, new RegExp(name), name);
        for (const value of Object.values(overrides)) {
          if (value !== SPONSOR && value !== "50") assert.equal(error.message.includes(value), false, `${name} repeated its value`);
        }
        assert.equal(error.message.includes("leak"), false, `${name} repeated its value`);
        return true;
      },
      name,
    );
  }
});

// This fails if a namespace hash moved: the API would read other counters and cache entries than before.
test("quota and public read namespaces hash exactly as their functions do", () => {
  const environment = { ...base, BLAST_DEPLOYMENT_FINGERPRINT: deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!), DATABASE_REPLICA_URL: REPLICA, BLAST_DEPLOYMENT_TARGET: "preview", BLAST_DEPLOYMENT_BRANCH: "feature-x" };
  const config = parseRuntimeConfig(environment);
  const identity = deploymentIdentity(environment);
  assert.equal(config.quotaNamespace, quotaNamespace(base.BLAST_REDIS_NAMESPACE, identity));
  assert.equal(config.quotaNamespace, quotaNamespace("mainnet:test", { target: identity.target, branch: identity.branch }));
  assert.ok(config.publicReadNamespaces, "a released deployment with a replica caches public reads");
  for (const scope of PUBLIC_READ_SCOPES) {
    assert.equal(config.publicReadNamespaces[scope], publicReadNamespace(scope, identity, environment));
  }
});

test("a paid spot is sold only where it can be shown, and to the test buyers alone while they are set", () => {
  const [tester, stranger] = [`0x${"a1".repeat(32)}`, `0x${"b2".repeat(32)}`];
  const selling = { ...base, BLAST_PROMOTION_TREASURY: `0x${"c3".repeat(32)}`, BLAST_PROMOTED_SPOTS_READ: "1", BLAST_PROMOTION_PRICE_SUI: "1" };
  const offered = (buyer: string | null, environment: Record<string, string | undefined>) => promotionsFor(buyer, parseRuntimeConfig(environment))?.priceMist ?? null;
  assert.equal(offered(stranger, selling), 1_000_000_000n);
  assert.equal(offered(stranger, { ...selling, BLAST_PROMOTED_SPOTS_READ: undefined }), null);
  assert.equal(offered(stranger, { ...selling, BLAST_PROMOTIONS_PAUSED: "1" }), null);
  const testing = { ...selling, BLAST_PROMOTION_TEST_BUYERS: ` ${tester.toUpperCase().replace("0X", "0x")} ` };
  assert.equal(offered(tester, testing), 1_000_000_000n);
  for (const buyer of [stranger, null]) assert.equal(offered(buyer, testing), null);
  for (const typo of ["", "0xa1", `${tester},`]) {
    assert.throws(() => parseRuntimeConfig({ ...testing, BLAST_PROMOTION_TEST_BUYERS: typo }), /^Error: BLAST_PROMOTION_TEST_BUYERS must be full Sui addresses/, typo);
  }
});

test("Home's net from pool sides is on by default; BLAST_HOME_NET_FROM_SIDES=0 forces the per-trade net, and a typo stops boot", () => {
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_NET_FROM_SIDES: undefined }).homeNetFromSides, true);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_NET_FROM_SIDES: "1" }).homeNetFromSides, true);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_NET_FROM_SIDES: "0" }).homeNetFromSides, false);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_NET_FROM_SIDES: " false " }).homeNetFromSides, false);
  assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_NET_FROM_SIDES: "off" }), /^Error: BLAST_HOME_NET_FROM_SIDES must be 1, true, 0 or false\.$/);
});

test("the board's blast-infra ranking switch is off by default, on with 1 or true, and a typo stops boot", () => {
  for (const [value, on] of [[undefined, false], ["", false], ["0", false], ["1", true], [" TRUE ", true]] as const) {
    assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_TRADERS_INFRA_RANK: value }).homeTradersInfraRank, on, String(value));
  }
  assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_TRADERS_INFRA_RANK: "off" }), /^Error: BLAST_HOME_TRADERS_INFRA_RANK must be 1, true, 0 or false\.$/);
});

test("filtered App Home builds are bounded per process", () => {
  assert.equal(parseRuntimeConfig(base).homeFilteredBuilds, 1);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_FILTERED_BUILDS: " 2 " }).homeFilteredBuilds, 2);
  for (const value of ["0", "5", "1.5"]) {
    assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_FILTERED_BUILDS: value }), /BLAST_HOME_FILTERED_BUILDS/);
  }
});

test("App Home build reads are bounded per process, four by default", () => {
  assert.equal(parseRuntimeConfig(base).homeBuildReads, 4);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_BUILD_READS: " 6 " }).homeBuildReads, 6);
  for (const [pool, reads] of [["8", 4], ["5", 4], ["4", 3], ["2", 1], ["1", 1]] as const) {
    assert.equal(parseRuntimeConfig({ ...base, DATABASE_REPLICA_POOL_MAX: pool }).homeBuildReads, reads, `a pool of ${pool}`);
  }
  for (const value of ["0", "51", "1.5"]) {
    assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_BUILD_READS: value }), /BLAST_HOME_BUILD_READS/);
  }
});

test("Home pool-sides reads use a bounded per-process limit", () => {
  assert.equal(parseRuntimeConfig(base).homePoolSidesReads, 2);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_POOL_SIDES_READS: " 3 " }).homePoolSidesReads, 3);
  assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_POOL_SIDES_READS: "0" }), /BLAST_HOME_POOL_SIDES_READS must be an integer from 1 to 16/);
});

test("Home traders price at most a bounded number of candidates per window", () => {
  assert.equal(parseRuntimeConfig(base).homeTraderCandidates, 100);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_HOME_TRADER_CANDIDATES: "250" }).homeTraderCandidates, 250);
  for (const value of ["0", "1001", "x"]) {
    assert.throws(() => parseRuntimeConfig({ ...base, BLAST_HOME_TRADER_CANDIDATES: value }), /BLAST_HOME_TRADER_CANDIDATES/);
  }
});

test("a listed coin takes a bounded number of theses per hour", () => {
  assert.equal(parseRuntimeConfig(base).coinThesesPerCoinHour, 200);
  assert.equal(parseRuntimeConfig({ ...base, BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR: "5" }).coinThesesPerCoinHour, 5);
  assert.throws(() => parseRuntimeConfig({ ...base, BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR: "0" }), /BLAST_BACKEND_COIN_THESES_PER_COIN_HOUR/);
});
