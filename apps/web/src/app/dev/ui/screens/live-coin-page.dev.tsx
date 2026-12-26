import type { CoinPage, CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { CoinSummary } from "@blast/core/modules/launchpad-contract/coin.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import { FROGGY_COIN } from "#web/components/blast-ui/example-coins.ts";

const LAUNCH_ID = `0x${"a1b2c3d4".repeat(8)}`;
const CREATOR = `0x${"5e9f0b17".repeat(8)}`;
const NOW = 1_790_235_061_630;
export const POOL_KEY = `blast_curve:${LAUNCH_ID}`;

export const PROVENANCE: Provenance = {
  source: "blast-infra", network: "localnet", deployment: "example", checkpoint: 326_274_009,
  timestampMs: NOW, observedAt: NOW, lagMs: 0,
};

const STATS: CoinSummary["stats"] = {
  day: { volumeQuote: 310_000_000_000n, volumeUsd: "1070.151", buys: 21, sells: 8, trades: 29 },
  all: { volumeQuote: 410_000_000_000n, volumeUsd: "1415.361", buys: 27, sells: 11, trades: 38 },
  holders: 184,
};

const COIN: CoinSummary = {
  coinType: FROGGY_COIN, decimals: 6, quoteDecimals: 9, creator: CREATOR, creatorSource: "address", launcher: CREATOR,
  currentPool: POOL_KEY, pools: [POOL_KEY], supply: 999_998_000_000_000n, marketCap: 2_528_730_574_712n, stats: STATS,
};

const CURVE: CurveRead = {
  launch: {
    poolKey: POOL_KEY, launchId: LAUNCH_ID, coinType: FROGGY_COIN, quoteType: `0x${"2".padStart(64, "0")}::sui::SUI`,
    lifecycle: "live", createdCursor: "325874009:1:2:0", createdAtMs: 1_790_200_000_000,
    metadata: { name: "Froggy", symbol: "FROGGY", description: "A frog that kept its launch page.", iconUrl: "" },
    launch: {
      migrationWitness: `0x${"b".repeat(64)}::bluefin::Venue`, poolTickSpacing: 60n, poolFeeRate: 3000n,
      openingRoundMs: 3_600_000n, creationFee: 1_000_000_000n, partnerId: null, lpFeeSplit: null, allocationPlan: null,
    },
    publicStartMs: 1_790_200_000_000n, partner: null, migration: null, openingRound: null, holders: 184, market: null,
    economics: {
      venue: "blast_curve", price: "0.002528735632183908", marketCap: 2_528_730_574_712n, supply: 999_998_000_000_000n,
      inputs: {
        virtualQuote: 1_500_000_000_000n, memeReserve: 696_000_000_000_000n, quoteReserve: 260_000_000_000n,
        graduationTarget: 3_000_000_000_000n, sqrtPriceX64: null, memeIsCoinA: null, currencySupply: 1_000_000_000_000_000n,
        pendingBurnTotal: 2_000_000_000n, balance0x0: 0n, memeDecimals: 6n, quoteDecimals: 9n,
      },
    },
  },
  stats: STATS,
  plan: { curveMemeBps: 8000n, lpMemeBps: 1900n, lpQuoteBps: 9800n, protocolMemeBps: 100n, protocolQuoteBps: 200n, recipients: [] },
  split: { routes: [] },
  economics: null,
  progressBps: 866n,
};

/** A coin on its curve, as the indexer reports it while the node cannot be asked. */
export const LIVE_COIN_PAGE: CoinPage = {
  launchId: LAUNCH_ID, confirmed: true, tradable: true, conflict: null, venue: null,
  fresh: { status: "unavailable", reason: "example" },
  source: { kind: "curve", poolKey: POOL_KEY },
  availability: { kind: "curve" },
  curve: { state: "available", data: CURVE, provenance: PROVENANCE },
  coin: { state: "available", data: COIN, provenance: PROVENANCE },
};
