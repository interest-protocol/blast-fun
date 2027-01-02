import { z } from "zod";
import { feedItemDefinitions, socialAsOfSchema, socialFeedItemSchema } from "./items.ts";
import {
  portfolioBasisUsdSchema,
  portfolioReceivedAtomsSchema,
  portfolioBasisCompleteSchema,
  portfolioPnlUsdSchema,
  portfolioPnlMultipleSchema,
} from "./portfolio.ts";
import { socialSaleMetadataSchema } from "./sales.ts";
import { MIGRATOR_POOL_KEY, POOL_KEY } from "../../launchpad-contract/venues.ts";
import { EVENT_CURSOR } from "../../launchpad-contract/cursor.ts";
import { SUI_TRANSACTION_DIGEST_PATTERN } from "@blast/core/lib/sui/digest.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { TOP_COIN_MIN_USD } from "./happening.ts";
import { HOME_TRENDING_WINDOWS, HOME_V1_WINDOWS } from "./home.ts";

export const homeIntegerSchema = z
  .number()
  .refine(Number.isInteger)
  .meta({ type: "integer" });

export const homeDexSidesSchema = z.strictObject({
  buys: z.number().int().nonnegative(),
  sells: z.number().int().nonnegative(),
});

/** Preserve readonly read models without freezing parsed JSON or changing wire output. */
export type HomeWire<T> = T extends object
  ? { readonly [K in keyof T]: HomeWire<T[K]> }
  : T;

export const homeAmountSchema = z.strictObject({
  quote_type: z.string().min(1),
  quote_symbol: z.xor([z.null(), z.string().min(1)]),
  quote_decimals: z.xor([z.null(), homeIntegerSchema.min(0).max(18)]),
  atoms: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe("Atoms as a decimal string, exact."),
  usd: z.xor([z.null(), z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
  usd_complete: z.boolean(),
});

export const homeSideSchema = z.xor([
  z.null(),
  z.strictObject({
    count: homeIntegerSchema.min(1),
    amounts: z.array(homeAmountSchema),
    tokens: z.xor([
      z.null(),
      z
        .string()
        .regex(/^(0|[1-9][0-9]*)$/)
        .describe("Atoms as a decimal string, exact."),
    ]),
    latest_ms: feedItemDefinitions.millis,
  }),
]);

export const homeEventSchema = z.strictObject({
  activity_id: z.string().regex(/^[0-9]+:[0-9]+:[0-9]+:[0-9]+$/),
  entry_id: z.string().regex(/^a:[0-9]+:[0-9]+:[0-9]+:[0-9]+$/),
  kind: z.enum(["trade_buy", "trade_sell", "presale_commit", "presale_claim"]),
  occurred_at_ms: feedItemDefinitions.millis,
  digest: z.xor([z.null(), z.string().min(1)]),
  quote: z.xor([z.null(), homeAmountSchema]),
  tokens: z.xor([
    z.null(),
    z
      .string()
      .regex(/^(0|[1-9][0-9]*)$/)
      .describe("Atoms as a decimal string, exact."),
  ]),
  refund: z.xor([
    z.null(),
    z
      .string()
      .regex(/^(0|[1-9][0-9]*)$/)
      .describe("Atoms as a decimal string, exact."),
  ]),
  has_why: z.boolean(),
});

export const homeParticipantSchema = z.strictObject({
  key: z.string().regex(/^(c:[a-z0-9_]{3,20}|w:0x[0-9a-f]{64})$/),
  actor: z.xor([
    feedItemDefinitions.accountActor,
    feedItemDefinitions.addressActor,
  ]),
  followers: z.xor([z.null(), homeIntegerSchema.min(0)]),
  buys: homeSideSchema,
  sells: homeSideSchema,
  commits: homeSideSchema,
  claims: homeSideSchema,
  latest_ms: feedItemDefinitions.millis,
  latest_kind: z.enum([
    "trade_buy",
    "trade_sell",
    "presale_commit",
    "presale_claim",
  ]),
  events_total: homeIntegerSchema.min(1),
  events: z.array(homeEventSchema).max(10).optional(),
  events_more: z.boolean().optional(),
  relation: z.enum(["followed"]).optional(),
});

export const homeActivitySchema = z.strictObject({
  scope: z.enum(["pool", "followed"]),
  window: z.enum(HOME_TRENDING_WINDOWS),
  from_ms: feedItemDefinitions.millis,
  to_ms: feedItemDefinitions.millis,
  participants: homeIntegerSchema.min(0),
  events: homeIntegerSchema.min(0),
  buyers: homeIntegerSchema.min(0),
  sellers: homeIntegerSchema.min(0),
  backers: homeIntegerSchema.min(0),
  claimers: homeIntegerSchema.min(0),
  bought: z.array(homeAmountSchema),
  sold: z.array(homeAmountSchema),
  committed: z.array(homeAmountSchema),
  latest_ms: z.xor([z.null(), feedItemDefinitions.millis]),
  preview: z.array(homeParticipantSchema).max(3),
});

export const homeTotalsSchema = homeActivitySchema.omit({ preview: true });

export const homeHolderSchema = z.strictObject({
  actor: z.xor([
    feedItemDefinitions.accountActor,
    feedItemDefinitions.addressActor,
  ]),
  balance: z.string().regex(/^[0-9]+$/),
  share_bps: homeIntegerSchema.min(0).max(10000).nullable(),
  service: z.strictObject({
    kind: z.string().regex(/^[a-z0-9_]{1,64}$/),
    name: z.string().min(1).max(64),
  }).optional().describe("Set only on a wallet blast-infra lists as a service (Blast's own wallets, burn addresses, routers, exchanges): its kind and name. It holds the coin; the Top 10 figure leaves it out."),
});

const homeDexVolumeAmountSchema = z.strictObject({
  usd: z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/).nullable(),
  usd_complete: z.boolean(),
});

export const homeRecentVolumeSchema = homeDexVolumeAmountSchema.extend({
  usd: homeDexVolumeAmountSchema.shape.usd.unwrap().max(80).nullable(),
  market_checkpoint: homeIntegerSchema.nonnegative(),
  as_of_ms: feedItemDefinitions.millis,
}).refine((value) => !value.usd_complete || value.usd !== null);
export type HomeRecentVolume = Readonly<z.infer<typeof homeRecentVolumeSchema>>;

const homeDexVolumeSchema = homeDexVolumeAmountSchema.extend({
  venues: z.strictObject({ cetus: homeDexVolumeAmountSchema, bluefin: homeDexVolumeAmountSchema }),
});

const homeDexSwapsSchema = z.strictObject({
  scope: z.literal("cetus_bluefin"),
  count: homeIntegerSchema.min(0).nullable(),
  market_checkpoint: homeIntegerSchema.min(0),
  to_ms: feedItemDefinitions.millis,
  sides: homeDexSidesSchema.optional(),
}).refine(({ count, sides }) => !sides || sides.buys + sides.sells === count);

/**
 * A coin's trader stats as of the read (`trader_stats=1`): the last-known values of the live
 * `coin_stats.health` frame's shares, and the window's net flow, so a row shows them before the coin's
 * next frame. Shares are floored basis points of the coin's live supply, from the balances as the read
 * finds them (the dev-sold flag is capped at the market checkpoint), so they can run a checkpoint ahead.
 */
export const homeTraderStatsSchema = z.strictObject({
  top10_bps: homeIntegerSchema.min(0).max(10_000).nullable()
    .describe("The ten largest wallets' share, as the indexer's holders read counts it. Pools, the sale and 0x0 are left out, and so are the wallets blast-infra lists as services (Blast's own wallets, burn addresses, routers and exchanges) once it publishes that list. Null when the coin's holders are not tracked or its supply is unknown."),
  top25_bps: homeIntegerSchema.min(0).max(10_000).nullable().optional()
    .describe("The 25 largest wallets' share, the same wallets left out as top10_bps. Only with top25=1; null when top10_bps is null. Absent, even with top25=1, when the share cannot be placed (the 25 wallets hold more than the known supply)."),
  dev: z.xor([z.null(), z.strictObject({
    bps: homeIntegerSchema.min(0).max(10_000).nullable().describe("The current Dev wallet's share of live supply. Null when supply is unknown."),
    sold: z.boolean().describe("Whether the current Dev wallet signed a sell on a curve or trading venue."),
  })]).describe("The launcher while the claim is pending, then the current fee cap owner. Null when no Dev wallet is known."),
  launcher: z.strictObject({
    bps: homeIntegerSchema.min(0).max(10_000).nullable().describe("The launch wallet's share of live supply. Null when supply is unknown."),
    sold: z.boolean().describe("Whether the launch wallet signed a sell on a curve or trading venue."),
    bought_bps: homeIntegerSchema.min(0).nullable().describe("All it ever bought of the coin there, as a floored share of live supply. Over 10000 when it sold and bought again. Null when supply is unknown."),
    sold_bps: homeIntegerSchema.min(0).nullable().describe("All it ever sold, by the same rule."),
  }).optional()
    .describe("Only with launcher=1, and only when the wallet that launched the coin is not its Dev now. Absent while they are one wallet: dev has its figures."),
  net_usd: z.xor([z.null(), z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/)])
    .describe("Dollars bought minus dollars sold in the window. Where the indexer has written a pool of the coin: the quote bought less sold across every pool the indexer registered for it (its curve and DEX pools), at the quote's price; on a missed read, the coin's last net in the past 30 s, else null; null when a quote that moved is unpriced. Otherwise a filling curve: its own trades. Past the curve: curve trades plus Cetus and Bluefin swaps by trade side when the swaps carry one, else the coin's classified trades. Null when a trade in the window is unpriced or unsided, the DEX coverage does not reach the window start, the swaps carry a trade side but the DEX read failed, or no trade was classified while the DEX read counted swaps or did not answer."),
  net_as_of_ms: homeIntegerSchema.min(0).nullable().optional()
    .describe("When net_usd was counted to: the DEX clock for a swap-sided net, the market pipeline's time (at most the activity window's end) otherwise; null with no net; absent from a server older than the field. A live figure counted before this is older."),
  top10_excludes_services: z.literal(true).optional()
    .describe("Present (true) once top10_bps leaves out the wallets blast-infra lists as services; absent while they still count."),
});
export type HomeTraderStats = Readonly<z.infer<typeof homeTraderStatsSchema>>;

/** How many of a pool's last trading minutes `past_line` keeps. */
export const HOME_PAST_POINTS = 24;

export const homePastLineSchema = z.looseObject({
  from_ms: feedItemDefinitions.millis,
  to_ms: feedItemDefinitions.millis.optional().describe("The minute the coin last traded in any of its pools, which can be later than the line's newest. Absent from older servers."),
  closes_bps: z.array(z.number().int().min(0)).min(1).max(HOME_PAST_POINTS),
}).describe("The last trading minutes of the coin's live pool, or of its curve while nobody has traded its DEX pool, sent when nobody traded the coin in the last 23 hours or spark has fewer than two points: each minute's closing price in its quote coin as basis points of the newest one (10000), oldest first, from from_ms. Minutes without a trade are left out. A reader holds the newest price level until the next trade. App Home dates the coin by last_trade_ms, which does not count a DEX pool's swaps, so there a DEX coin can bring it while it trades. Absent for a coin with no trade on record, and from older servers.");

export const homeCoinSchema = z.strictObject({
  promoted_until_ms: z.number().int().positive().optional().describe("Expiry of a paid place, on Trending or in a Launches column, in Unix milliseconds. Absent for organic rows and on older servers."),
  presale_id: z
    .string()
    .regex(SUI_OBJECT_ID_PATTERN)
    .nullable(),
  coin_type: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1),
  icon_url: z.xor([z.null(), z.string().min(1)]),
  post_quantum: z.string().regex(SUI_TRANSACTION_DIGEST_PATTERN).optional(),
  verified_team: z
      .boolean()
      .describe(
        "R3-23: Blast checked who is behind the coin (social_sale_trust for a sale, social_coin_trust for a bonding-curve coin); sent only when true.",
      )
      .optional(),
  decimals: homeIntegerSchema.min(0).max(18),
  lifecycle: z.string().min(1),
  venue: z.string(),
  tradable: z.boolean(),
  opened_ms: z.xor([z.null(), feedItemDefinitions.millis]),
  launched_ms: z.xor([z.null(), feedItemDefinitions.millis]),
  launch_id: z
    .string()
    .regex(SUI_OBJECT_ID_PATTERN)
    .nullable()
    .describe("A curve coin's launch, the key of its coin page; null for a sale's coin."),
  curve: z
    .strictObject({
      lifecycle: z.enum(["opening_round", "live", "migration_ready", "migrated"]),
      progress_bps: homeIntegerSchema.min(0).max(10000).nullable(),
      quote_remaining: z.string().regex(/^(0|[1-9][0-9]*)$/).nullable(),
    })
    .nullable()
    .optional()
    .describe("A Blast bonding curve coin's curve: its lifecycle, its progress toward graduation in basis points (10000 once ready to migrate or migrated), and the quote atoms left to its target; progress and remaining are null while the target is unknown. Null for any other coin. Present only when the read asks for it (`curve=1`)."),
  graduated_ms: z
    .xor([z.null(), feedItemDefinitions.millis])
    .optional()
    .describe("When a curve coin graduated: its first DEX pool's creation. Null for a curve still filling and for any other coin. Present only with `curve=1`."),
  quote: z.strictObject({
    type: z.string().min(1),
    symbol: z.string().min(1),
    decimals: homeIntegerSchema.min(0).max(18),
  }),
  price_usd: z.xor([
    z.null(),
    z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
  ]),
  price_as_of_ms: z.xor([z.null(), feedItemDefinitions.millis]),
  change_24h_bps: z.xor([z.null(), homeIntegerSchema]),
  change_24h_from_ms: feedItemDefinitions.millis.describe("First priced observation when the comparison covers less than 24 hours.").optional(),
  live_inputs: z.strictObject({
    price_checkpoint: homeIntegerSchema.min(0).optional(),
    total_supply: z.string().regex(/^\d+$/).nullable(),
    circulating_supply: z.string().regex(/^\d+$/).nullable(),
    open_1h_usd: z.string().regex(/^\d+(?:\.\d+)?$/).nullable(),
    open_24h_usd: z.string().regex(/^\d+(?:\.\d+)?$/).nullable(),
    open_window_usd: z.string().regex(/^\d+(?:\.\d+)?$/).nullable().optional(),
    baselines_until_ms: feedItemDefinitions.millis,
    open_24h_until_ms: feedItemDefinitions.millis.optional(),
  }).optional(),
  mobile_market: z.strictObject({
    market_cap_usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/).nullable(),
    change_1m_bps: homeIntegerSchema.nullable().optional(),
    change_1h_bps: homeIntegerSchema.nullable(),
  }).optional(),
  spark: z
    .array(
      z.tuple([
        feedItemDefinitions.millis,
        z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
      ]),
    )
    .max(292)
    .describe(
      "The 24 h USD price line a sparkline draws, oldest first: [the price's own time in ms, its USD price]. Empty without two points; a presale has none.",
    ),
  past_line: homePastLineSchema.optional().describe("The chart of a coin nobody traded lately. Only a Discover or by-ids read that asks with past_line=1 returns it; App Home always does."),
  holders: z.xor([z.null(), homeIntegerSchema.min(0)]),
  holders_as_of_ms: z.xor([z.null(), feedItemDefinitions.millis]),
  pool_key: z.string().regex(POOL_KEY).nullable().optional().describe("The current market's subscription key. Discover returns it with live_metrics=1."),
  recorded_high: z.strictObject({
    usd: z.string().regex(/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
    at_ms: feedItemDefinitions.millis,
    all_stamped: z.boolean(),
  }).optional().describe("Highest recorded post-trade USD market cap. all_stamped covers only indexed trades. Omitted on truncated reads or without USD observations."),
  pool_liquidity: z.strictObject({
    chain: z.literal("sui"),
    pool_key: z.string().regex(MIGRATOR_POOL_KEY),
    usd: z.string().regex(/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
    reserves_as_of_ms: feedItemDefinitions.millis,
  }).optional().describe("USD value of both indexed reserves of this DEX pool. Absent when a reserve or USD price is unavailable."),
  curve_liquidity: z.strictObject({ usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/) }).optional()
    .describe("Real quote coin held by a filling bonding curve, in USD. The curve's virtual reserve is never counted. Discover and by-ids reads return it with mobile_market=1, live_metrics=1 and curve_liquidity=1; absent off a curve or without a quote price."),
  holder_observation: z.strictObject({
    holders: homeIntegerSchema.nonnegative().nullable(),
    market_checkpoint: homeIntegerSchema.nonnegative(),
    as_of_ms: feedItemDefinitions.millis,
  }).optional().describe("The indexed holder count at this market checkpoint before a five-minute comparison is available. Null means no holder snapshot."),
  holder_baseline_5m: z.strictObject({
    holders: homeIntegerSchema.min(0),
    holders_at_start: homeIntegerSchema.min(0),
    market_checkpoint: homeIntegerSchema.min(0),
    as_of_ms: feedItemDefinitions.millis,
    valid_until_ms: feedItemDefinitions.millis,
  }).optional().describe("Indexed holder count and its five-minute baseline. A newer dated holder count can reuse the starting count strictly before valid_until_ms. App Home and Discover return it with live_metrics=1 where indexed history covers the window."),
  fdv_usd: z.xor([z.null(), z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
  activity: homeActivitySchema,
  dex_volume: homeDexVolumeSchema
    .describe("Gross Cetus and Bluefin swap volume in the activity window. For each total, usd_complete requires full coverage and prices for all swaps. Otherwise a USD sum is a lower bound and null means unknown.")
    .optional(),
  dex_swaps: homeDexSwapsSchema.optional().describe("Every trade over the selected duration, from its first whole minute through to_ms: the coin's Blast curve trades plus its physical Cetus and Bluefin swaps. `scope` names the DEX coverage the count rests on. The count includes unpriced trades and is null with incomplete DEX coverage. App Home and Discover return it with dex_swaps=1 when the DEX projection is available."),
  trader_stats: homeTraderStatsSchema.optional().describe("Last-known holder health and the window's net flow, as of the read's market checkpoint, so Trending shows Net, Top 10 and Dev before the coin's next live frame. Only a Discover read that asks with trader_stats=1 returns it; live `coin_stats` frames replace it."),
  dex_swaps_1h: homeDexSwapsSchema.optional().describe("The same count over the last hour, only on a 24h Discover read (`/api/social/home`) that asks with dex_swaps=1&dex_hour=1; App Home never sends it. Trending shows the hour beside the day, and this tells a traded hour from a quiet one. The count starts at the first whole minute at or after to_ms − 1 h, so a zero can miss a trade in the hour's first seconds: it proves a quiet hour only when that minute covers the hour's start."),
  volume_5m: homeRecentVolumeSchema.optional().describe("Trading volume from the first whole minute in the last five minutes through the committed market checkpoint, in any window. Only a Discover or by-ids read that asks with recent_volume=1 returns it. Check usd_complete before treating a partial sum as a total."),
  discussion: z.strictObject({
    posts: homeIntegerSchema.min(0),
  }),
  rank: z.strictObject({
    score: homeIntegerSchema.min(0),
    why: z.string().min(1),
  }),
  qualified: z.enum(["activity", "discussion"]).optional(),
  sale: z
    .strictObject({
      start_ms: homeIntegerSchema.min(0),
      end_ms: homeIntegerSchema.min(0),
      raise_target: z.string().regex(/^(0|[1-9][0-9]*)$/),
      raised: z.string().regex(/^(0|[1-9][0-9]*)$/),
      participants: homeIntegerSchema.min(0),
      savers: homeIntegerSchema
        .min(0)
        .optional()
        .describe("Accounts with a verified X link that have the sale saved now. Present only on a Discover read that asks for presales (`presales=1`)."),
    })
    .nullable(),
  top_holders: z.strictObject({
    holders: z.array(homeHolderSchema).max(100),
    share_bps: homeIntegerSchema.min(0).max(10000).nullable(),
  }),
});

/** Older documents retain this unused definition; live coins include market spark and holders. */
export const homePublishedCoinSchema = homeCoinSchema
  .omit({ spark: true, top_holders: true, launch_id: true, live_inputs: true, dex_volume: true, dex_swaps: true, dex_swaps_1h: true, volume_5m: true, trader_stats: true, past_line: true })
  .extend({
    presale_id: homeCoinSchema.shape.presale_id.unwrap(),
    sale: homeCoinSchema.shape.sale.unwrap(),
  });

/** The published Following contract names every listed coin (a presale's or one without, as Discover does) and caps its holder preview at ten. */
export const homeFollowingCoinSchema = homeCoinSchema.omit({ dex_swaps: true, dex_swaps_1h: true, volume_5m: true, trader_stats: true, past_line: true }).extend({
  top_holders: homeCoinSchema.shape.top_holders.extend({
    holders: z.array(homeHolderSchema).max(10),
  }),
});

export const homeFollowingTapeEventSchema = homeEventSchema.extend({
  actor: feedItemDefinitions.accountActor,
  coin: z.strictObject({
    presale_id: z
      .xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)])
      .describe("The coin's presale, or null for a coin launched without one (a launch vault coin, a live curve or a tracked pool)."),
    coin_type: z.string().min(1),
    symbol: z.string().min(1),
    name: z.string(),
    icon_url: z.xor([z.null(), z.string()]),
    post_quantum: z.string().regex(SUI_TRANSACTION_DIGEST_PATTERN).optional(),
    verified_team: z
        .boolean()
        .describe(
          "R3-23: Blast checked who is behind the coin (social_sale_trust for a sale, social_coin_trust for a coin without one); sent only when true.",
        )
        .optional(),
    lifecycle: z.string().min(1),
  }),
  market_cap_usd: z
    .xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)])
    .describe("A trade's coin market cap in USD right after it, to the cent; null for a commit, a claim or an unknown cap."),
});

export const homeTraderCoinSchema = z.strictObject({
  presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  symbol: z.string().min(1),
  icon_url: z.string().nullable(),
  decimals: homeIntegerSchema.min(0).max(38),
  buys: homeSideSchema,
  sells: homeSideSchema,
  commits: homeSideSchema,
  claims: homeSideSchema,
  latest_ms: feedItemDefinitions.millis,
});

export const homeMarketWindowSchema = z.strictObject({
  from_ms: homeIntegerSchema.min(0),
  to_ms: homeIntegerSchema.min(0),
  open_usd: z.xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/)]),
  open_as_of_ms: homeIntegerSchema.min(0).nullable(),
  change_bps: homeIntegerSchema.nullable(),
  change_usd: z.xor([
    z.null(),
    z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/),
  ]),
  buys: homeIntegerSchema.min(0),
  sells: homeIntegerSchema.min(0),
  bought_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
  sold_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
  bought_usd: z.xor([
    z.null(),
    z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/),
  ]),
  sold_usd: z.xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
  unpriced_buys: homeIntegerSchema.min(0),
  unpriced_sells: homeIntegerSchema.min(0),
  buyers: homeIntegerSchema.min(0),
  sellers: homeIntegerSchema.min(0),
});

export const homePositionHolderSchema = z.strictObject({
  actor: z.xor([
    feedItemDefinitions.accountActor,
    feedItemDefinitions.addressActor,
  ]),
  balance: z.string().regex(/^(0|[1-9][0-9]*)$/),
  share_bps: homeIntegerSchema.min(0).max(10000).nullable(),
  service: z.strictObject({
    kind: z.string().regex(/^[a-z0-9_]{1,64}$/),
    name: z.string().min(1).max(64),
  }).optional().describe("Set only on a wallet blast-infra lists as a service (Blast's own wallets, burn addresses, routers, exchanges): its kind and name. It holds the coin; the Top 10 figure leaves it out."),
  value_usd: z.xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
  holder_wallet: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
  average_buy_usd: z.xor([
    z.null(),
    z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
  ]).optional(),
  average_entry_usd: z.xor([
    z.null(),
    z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
  ]),
  why: z
    .xor([z.null(), z.string().min(1).max(2000)])
    .describe(
      "A named holder's latest active why on its own post about the coin; null without one or for an unnamed wallet.",
    ),
  /*
   * The three below answer the why above: which post it is, when it was written and how many
   * rockets it has, so the holder's thesis can be opened and reacted to from the holders list.
   * Optional because they are opt-in (`why=1`): absent, not null, for a caller that did not ask,
   * since this object is strict and an older tab would refuse the whole page over an unknown key.
   */
  why_entry_id: z
    .xor([z.null(), z.string().min(1).max(128)])
    .describe("The activity entry the why was written on; null without a why.")
    .optional(),
  why_at_ms: z
    .xor([z.null(), homeIntegerSchema.min(0)])
    .describe("When the why was written, in milliseconds; null without a why.")
    .optional(),
  why_rockets: z
    .xor([z.null(), homeIntegerSchema.min(0)])
    .describe("Rockets on the why's post; null without a why.")
    .optional(),
  sold_atoms: z
    .xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)$/)])
    .describe("With exits=1: every token atom the holder sold; \"0\" when it never sold, null when any sale is unknown.")
    .optional(),
  proceeds_usd: z
    .xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)])
    .describe("With exits=1: the dollars those sales brought, each at its own time; null exactly when sold_atoms is.")
    .optional(),
  bought_usd: z
    .xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)])
    .describe("With buys=1: the dollars the holder paid for every buy and presale claim, each at its own time; \"0.00\" when it never bought, null when any buy is unpriced or its history cannot be read.")
    .optional(),
  first_buy_ms: z
    .xor([z.null(), homeIntegerSchema.min(0)])
    .describe("With buys=1: when the holder first bought or claimed the coin, in milliseconds; null when it never did or bought_usd is null.")
    .optional(),
  received_atoms: portfolioReceivedAtomsSchema.optional(),
  basis_usd: portfolioBasisUsdSchema,
  basis_complete: portfolioBasisCompleteSchema,
  pnl_usd: portfolioPnlUsdSchema,
  pnl_multiple: portfolioPnlMultipleSchema,
});

export const homeChartTradeSchema = z.strictObject({
  entry_id: z
    .string()
    .regex(/^a:[0-9]{1,18}:[0-9]{1,10}:[0-9]{1,10}:[0-9]{1,10}$/),
  digest: z.string().min(1),
  timestamp_ms: homeIntegerSchema.min(0),
  side: z.enum(["buy", "sell"]),
  coin_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
  quote_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
  usd: z.xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
  actor: z.xor([
    feedItemDefinitions.accountActor,
    feedItemDefinitions.addressActor,
  ]),
});

export const happeningPresaleSchema = z.strictObject({
  presale: feedItemDefinitions.presale,
  interested: homeIntegerSchema
    .min(0)
    .describe("Accounts following the presale."),
  window_raised: feedItemDefinitions.atoms.describe(
    "Quote atoms committed in the velocity window before clock_ms.",
  ),
  launched_ms: z
    .xor([z.null(), feedItemDefinitions.millis])
    .describe("When the presale migrated, or null."),
  cover: socialSaleMetadataSchema.shape.cover
    .describe(
      "Public creator cover for admin pins; optional for older responses.",
    )
    .optional(),
});

export const happeningTapeEventSchema = z.strictObject({
  activity_id: z.string().regex(/^[0-9]+:[0-9]+:[0-9]+:[0-9]+$/),
  kind: z.enum(["presale_commit", "presale_claim", "trade_buy", "trade_sell"]),
  occurred_at_ms: feedItemDefinitions.millis,
  actor: z
    .xor([feedItemDefinitions.accountActor, feedItemDefinitions.addressActor])
    .describe("Named by the naming rule at the event, else the wallet only."),
  presale_id: z.xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)]),
  symbol: z.string(),
  usd: z.xor([z.null(), feedItemDefinitions.usd]),
  tokens: z
    .xor([
      z.null(),
      z
        .string()
        .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/)
        .describe("A non-negative plain decimal."),
    ])
    .describe("A claim's sale tokens in whole tokens."),
  refund: z
    .xor([
      z.null(),
      z
        .string()
        .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/)
        .describe("A non-negative plain decimal."),
    ])
    .describe("A claim's refund in whole Quote units."),
  quote_symbol: z
    .xor([z.null(), z.string().min(1)])
    .describe(
      "R3-40: the sale's quote symbol, so a SUI sale's refund reads in SUI; null for a row of no sale.",
    ),
});

export const happeningTopCoinSchema = z.strictObject({
  coin_type: z.string(),
  presale_id: z.xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)]),
  name: z.string(),
  symbol: z.string(),
  icon_url: z.xor([z.null(), z.string()]),
  verified_team: z
      .boolean()
      .describe(
        "R3-23: Blast checked who is behind the sale (social_sale_trust); sent only when true.",
      )
      .optional(),
  price_usd: z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
  change_24h_bps: z.xor([z.null(), homeIntegerSchema]),
  buyers_24h: z
    .xor([z.null(), homeIntegerSchema.min(0)])
    .describe(
      `Holders, as \`holders\` counts them, whose buys of the coin in the last 24 hours less their sells come to at least $${TOP_COIN_MIN_USD}. Buys under $0.01 are left out; every sell counts, one without a dollar value at the price \`holders\` uses. Counted with \`holders\`. Null for SUI and for a coin not counted yet.`,
    ),
  holders: z
    .xor([z.null(), homeIntegerSchema.min(0)])
    .describe(
      `Holders with at least $${TOP_COIN_MIN_USD} of the coin at its price when counted, about once a minute and never over ten minutes ago: a publicly named account's wallets together, any other wallet on its own. Null for SUI and for a coin not counted yet.`,
    ),
});

export const homeTraderSchema = homeParticipantSchema.extend({
  events_total: homeIntegerSchema.min(0),
  coins: z.array(homeTraderCoinSchema).max(12),
  coins_total: homeIntegerSchema.min(0),
  portfolio: z.strictObject({
    public: z.boolean(),
    value_usd: z
      .string()
      .regex(/^[0-9]+\.[0-9]{2}$/)
      .nullable(),
    pnl_usd: z
      .string()
      .regex(/^-?[0-9]+\.[0-9]{2}$/)
      .nullable(),
  }),
  holdings_public: z.boolean().optional(),
  performance_public: z.boolean().optional(),
  holdings_total: homeIntegerSchema.min(0).optional(),
  rank: homeIntegerSchema.min(1).nullable().optional(),
  pnl_as_of_ms: feedItemDefinitions.millis
    .describe(
      "When `portfolio.pnl_usd` was computed: the leaderboard serves each account's last complete all-time figure, so an account whose figure cannot be computed right now keeps its last one. Absent on older responses.",
    )
    .optional(),
  holdings: z
    .array(
      z
        .strictObject({
          presale_id: z.string().nullable(),
          symbol: z.string(),
          icon_url: z.string().nullable(),
          decimals: homeIntegerSchema,
          balance: z.string(),
          value_usd: z.string().nullable(),
          share_bps: homeIntegerSchema.min(0).max(10000).nullable(),
          pnl_usd: z.string().nullable(),
          post_quantum: z.string().regex(SUI_TRANSACTION_DIGEST_PATTERN).optional(),
          verified_team: z
              .boolean()
              .describe(
                "R3-23: Blast checked who is behind the coin (social_sale_trust for a sale, social_coin_trust for a bonding-curve coin); sent only when true.",
              )
              .optional(),
          launch_id: z
            .string()
            .regex(SUI_OBJECT_ID_PATTERN)
            .optional(),
          coin_type: z
            .string()
            .min(1)
            .describe(
              "Canonical launch coin type; optional for older cached responses.",
            )
            .optional(),
        })
        .refine(
          (holding) =>
            holding.presale_id !== null || holding.launch_id !== undefined,
        )
        .meta({
          anyOf: [
            { properties: { presale_id: { type: "string" } } },
            {
              required: ["launch_id"],
              properties: { launch_id: { type: "string" } },
            },
          ],
        }),
    )
    .max(10)
    .optional(),
});

export const poolLiquiditySchema = z.strictObject({
  chain: z.literal("sui"),
  pool_key: z.string().regex(MIGRATOR_POOL_KEY),
  usd: z.string().regex(/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
  reserves_as_of_ms: feedItemDefinitions.millis,
}).optional().describe("USD value of both indexed reserves of this DEX pool. Absent when a reserve or USD price is unavailable.");

const homePageCoinSchema = homeCoinSchema.extend({
  pool_liquidity: poolLiquiditySchema,
  curve_liquidity: z.strictObject({ usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/) }).optional()
    .describe("Real quote coin held by a filling bonding curve, in USD. The curve's virtual reserve is never counted. Discover and by-ids reads return it with mobile_market=1, live_metrics=1 and curve_liquidity=1; absent off a curve or without a quote price."),
  recorded_high: z.strictObject({
    usd: z.string().regex(/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
    at_ms: feedItemDefinitions.millis,
    all_stamped: z.boolean(),
  }).optional().describe("Highest recorded post-trade USD market cap. all_stamped covers only indexed trades. Omitted on truncated reads or without USD observations."),
});

export const homeCoinsPageContractSchema = z
  .strictObject({
    coins: z.array(homePageCoinSchema).max(50),
    missing: z.array(z.union([z.string().regex(SUI_OBJECT_ID_PATTERN), z.string().regex(COIN_TYPE)])).optional(),
    next_cursor: z.xor([z.null(), z.string().min(1).max(600)]).optional(),
    window: z.enum(HOME_TRENDING_WINDOWS),
    clock_ms: feedItemDefinitions.millis,
    excluded: z.array(z.union([z.string().regex(SUI_OBJECT_ID_PATTERN), z.string().regex(COIN_TYPE)])).max(50).optional()
      .describe("Only with by_coin=1 and visibility=1. Requested missing keys confirmed as test markets."),
    row_clocks: z.record(z.string(), z.strictObject({
      as_of: socialAsOfSchema,
      clock_ms: feedItemDefinitions.millis,
    })).optional().describe("Only on by_coin=1 list reads. Each requested key's own source clock. The page carries the oldest observation."),
    as_of: socialAsOfSchema,
    page: homeIntegerSchema.min(1).optional(),
    pages: homeIntegerSchema.min(1).optional(),
    total: homeIntegerSchema.min(0).optional(),
    ranked: homeIntegerSchema
      .min(0)
      .optional()
      .describe("Discover, only when the request has `ranked=1`: how many of `total` have data on the sort's keys (Trending: window volume, breadth, activity or recency). They lead the order, so the rest start at this position."),
    pool_volumes: z
      .record(z.string(), z.xor([z.null(), z.array(homeAmountSchema)]))
      .optional(),
  })
  .describe(
    "GET /api/social/home and GET /api/social/home/coins 200 (public, s-maxage=10): one page of coin items with their window's participation grouped by identity, bounded by the watermark. The same for every caller; no viewer field.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-coins-page.schema.json",
    title: "Home coins",
  });

export const homeThreadPageSchema = z
  .strictObject({
    presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(),
    coin_type: z
      .string()
      .min(1)
      .nullable()
      .describe("The curve coin the thread is under when it was asked by `coin`; null when asked by `presale`."),
    participants: z.array(homeParticipantSchema).max(20),
    totals: homeTotalsSchema,
    next_cursor: z.xor([z.null(), z.string().min(1).max(600)]),
    window: z.enum(HOME_V1_WINDOWS),
    clock_ms: feedItemDefinitions.millis,
    as_of: socialAsOfSchema,
  })
  .describe(
    "GET /api/social/home/activity 200 (public, s-maxage=10): one page of a coin's participants in the window, newest first, each with its totals per direction and its newest events; the whole window's totals beside them.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-thread-page.schema.json",
    title: "Home activity thread",
  });

export const homeFollowingRequestContractSchema = z
  .strictObject({
    mode: z.enum(["coins", "preview", "thread", "tape"]),
    window: z.enum(HOME_V1_WINDOWS),
    cursor: z.xor([z.null(), z.string().min(1).max(600)]).optional(),
    limit: homeIntegerSchema.min(1).max(30).optional(),
    presale_ids: z
      .array(z.union([z.string().regex(SUI_OBJECT_ID_PATTERN), z.string().regex(COIN_TYPE)]))
      .describe("Preview mode: each coin's key, its presale id or, for a coin without a presale, its coin type.")
      .min(1)
      .max(50)
      .optional(),
    presale_id: z
      .string()
      .regex(SUI_OBJECT_ID_PATTERN)
      .optional(),
  })
  .describe(
    "POST /api/social/me/home/following body: the viewer's Following coins, the followed participation of sales on screen, one sale's followed-only thread, or the tape of the newest followed events.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-following-request.schema.json",
    title: "Home following request",
  });

export const homeFollowingResponseContractSchema = z
  .strictObject({
    mode: z.enum(["coins", "preview", "thread", "tape"]),
    following: homeIntegerSchema.min(0).optional(),
    coins: z.array(homeFollowingCoinSchema).max(30).optional(),
    previews: z.record(z.string(), homeActivitySchema).optional(),
    presale_id: z
      .string()
      .regex(SUI_OBJECT_ID_PATTERN)
      .optional(),
    participants: z.array(homeParticipantSchema).max(20).optional(),
    events: z
      .array(homeFollowingTapeEventSchema)
      .max(12)
      .describe(
        "Tape mode: the newest events by followed accounts across every coin, newest first.",
      )
      .optional(),
    totals: homeTotalsSchema.optional(),
    next_cursor: z.xor([z.null(), z.string().min(1).max(600)]).optional(),
    window: z.enum(HOME_V1_WINDOWS),
    clock_ms: feedItemDefinitions.millis,
    as_of: socialAsOfSchema,
    page: homeIntegerSchema.min(1).optional(),
    pages: homeIntegerSchema.min(1).optional(),
    total: homeIntegerSchema.min(0).optional(),
  })
  .describe(
    "POST /api/social/me/home/following 200 (private, no-store): by mode, a coins page with the number of accounts followed, the previews keyed by sale, or a thread page.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-following-response.schema.json",
    title: "Home following response",
  });

export const homeDiscussionPageSchema = z
  .strictObject({
    presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
    items: z.array(socialFeedItemSchema).max(50),
    total: homeIntegerSchema.min(0),
    next_cursor: z.xor([z.null(), z.string().min(1).max(600)]),
    as_of: socialAsOfSchema,
  })
  .describe(
    "GET /api/social/home/discussion 200 (public, s-maxage=10): the sale's posts that carry an authored why, newest first, as feed items.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-discussion-page.schema.json",
    title: "Home discussion",
  });

export const homeTradersPageSchema = z
  .strictObject({
    window: z.enum(HOME_V1_WINDOWS),
    clock_ms: feedItemDefinitions.millis,
    traders: z.array(homeTraderSchema).max(50),
    as_of: socialAsOfSchema,
    search: z.string().max(128),
    page: homeIntegerSchema.min(1),
    limit: homeIntegerSchema.min(1).max(50),
    total: homeIntegerSchema.min(0),
    global_total: homeIntegerSchema.min(0),
  })
  .describe(
    "Every listed account (live, with a callsign) ranked by its last complete all-time USD P&L (realized plus unrealized across linked wallets), ties sharing a rank, before identity/wallet search and pagination. The window only scopes row details (coins and sides).",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-traders-page.schema.json",
    title: "Home traders page",
  });

export const homeActivityStreamEventSchema = homeEventSchema.extend({
  kind: z.enum(["trade_buy", "trade_sell", "presale_commit"]),
  actor: z.xor([
    feedItemDefinitions.accountActor,
    feedItemDefinitions.addressActor,
  ]),
  coin: z.strictObject({
    chain: z.literal("sui"),
    network: z.enum(["mainnet", "testnet", "devnet", "localnet"]),
    coin_type: z.string().min(1),
    presale_id: z.xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)]),
    lifecycle: z.string().min(1),
    decimals: homeIntegerSchema.min(0).max(18),
    symbol: z.string().min(1),
    name: z.string().min(1),
    icon_url: z.xor([z.null(), z.string()]),
  }),
  market_cap_usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/).optional()
    .describe("The coin's market cap in USD right after this trade, as recorded with it, to the cent. Only with `market_caps=1`, and absent then for a commit and for a trade recorded without one."),
});

export const homeActivityStreamPageSchema = z
  .strictObject({
    window: z.enum(HOME_V1_WINDOWS),
    from_ms: homeIntegerSchema,
    to_ms: homeIntegerSchema.min(0),
    clock_ms: homeIntegerSchema.min(0),
    events: z.array(homeActivityStreamEventSchema).max(50),
    next_cursor: z.xor([z.null(), z.string().min(1).max(600)]),
    as_of: socialAsOfSchema,
  })
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-activity-stream-page.schema.json",
    title: "Public indexed Activity",
  });

export const homeCoinMarketSchema = z
  .strictObject({
    coin_type: z.string().min(8).max(512),
    presale_id: z.xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)]),
    decimals: homeIntegerSchema.min(0),
    quote: z.strictObject({
      type: z.string().min(8).max(512),
      symbol: z.string().min(1),
      decimals: homeIntegerSchema.min(0),
    }),
    clock_ms: homeIntegerSchema.min(0),
    price_usd: z.xor([
      z.null(),
      z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
    ]),
    price_as_of_ms: homeIntegerSchema.min(0).nullable(),
    windows: z.strictObject({
      "5m": homeMarketWindowSchema,
      "1h": homeMarketWindowSchema,
      "4h": homeMarketWindowSchema,
      "24h": homeMarketWindowSchema,
    }),
    supply: z.xor([
      z.null(),
      z.strictObject({
        total: z.string().regex(/^(0|[1-9][0-9]*)$/),
        escrowed: z.string().regex(/^(0|[1-9][0-9]*)$/),
        circulating: z.string().regex(/^(0|[1-9][0-9]*)$/),
      }),
    ]),
    fdv_usd: z.xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)]),
    market_cap_usd: z.xor([
      z.null(),
      z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/),
    ]),
    pool: z.xor([
      z.null(),
      z.strictObject({
        id: z.string().regex(SUI_OBJECT_ID_PATTERN),
        venue: z.enum(["cetus", "bluefin", "aftermath"]),
        coin_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
        quote_atoms: z.string().regex(/^(0|[1-9][0-9]*)$/),
        as_of_ms: homeIntegerSchema.min(0),
      }),
    ]),
    liquidity_usd: z.xor([
      z.null(),
      z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/),
    ]),
    as_of: socialAsOfSchema,
  })
  .describe(
    "Redesign gaps 1, 2, 8 and 10 (contracts/coin-market.ts HomeCoinMarket): one coin's price, its move and buy/sell pressure over 5m, 1h, 4h and 24h in its Blast pool, and its FDV and market cap.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-coin-market.schema.json",
    title: "Home coin market",
  });

/** Indexed pool venues are open strings in the read model; the partner contract lists supported venues. */
export const homeCoinMarketReadModelSchema = homeCoinMarketSchema.extend({
  // Only requested by the Coin return strip. Older market payloads omit these keys.
  change_6h_bps: homeIntegerSchema.nullable().optional(),
  change_7d_bps: homeIntegerSchema.nullable().optional(),
  change_launch_bps: homeIntegerSchema.nullable().optional(),
  open_6h_usd: homeMarketWindowSchema.shape.open_usd.optional(),
  open_7d_usd: homeMarketWindowSchema.shape.open_usd.optional(),
  launch_usd: homeMarketWindowSchema.shape.open_usd.optional(),
  pool: z.xor([
    z.null(),
    homeCoinMarketSchema.shape.pool.options[1].extend({
      venue: z.string(),
      // Only sent for pool_price=1: a tab loaded before it existed refuses keys it does not know.
      price: z.string().regex(/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/).nullable().optional(),
    }),
  ]),
});

const coinDollars = z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/);
export const coinInsightsSchema = z.strictObject({
  through_ms: homeIntegerSchema.min(0),
  buyers_today: z.strictObject({
    since_ms: homeIntegerSchema.min(0),
    wallets: homeIntegerSchema.min(0),
    new_to_blast: homeIntegerSchema.min(0),
  }).nullable(),
  public_traders: z.array(z.strictObject({
    // An address only with `all_traders=1`: a reader from before it parses an account and refuses the page.
    actor: z.xor([feedItemDefinitions.accountActor, feedItemDefinitions.addressActor]),
    bought_usd: coinDollars,
    sold_usd: coinDollars,
    holding_usd: coinDollars,
    pnl_usd: z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/),
  })).max(20).nullable(),
});

export const homeHoldersPageSchema = z
  .strictObject({
    coin_type: z.string().min(8).max(512),
    presale_id: z.xor([z.null(), z.string().regex(SUI_OBJECT_ID_PATTERN)]),
    decimals: homeIntegerSchema.min(0),
    price_usd: z.xor([
      z.null(),
      z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/),
    ]),
    price_as_of_ms: homeIntegerSchema.min(0).nullable(),
    holders: z.array(homePositionHolderSchema).max(100),
    next_rank: homeIntegerSchema.min(1).max(999).nullable().optional(),
    insights: coinInsightsSchema.nullable().optional(),
    as_of: socialAsOfSchema,
  })
  .describe(
    "Redesign gap 3 (contracts/coin-market.ts HomeHoldersPage): the coin's largest holders with each one's cost basis by the portfolio's rule (R3-32); every holder's figures, a holder named only when its account shares its portfolio.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-holders-page.schema.json",
    title: "Home holders page",
  });

export const homeChartTradesPageSchema = z
  .strictObject({
    coin_type: z.string().min(8).max(512),
    from_ms: homeIntegerSchema.min(0),
    to_ms: homeIntegerSchema.min(0),
    min_usd: homeIntegerSchema.min(1000).nullable(),
    trades: z.array(homeChartTradeSchema).max(200),
    signals: z.array(z.strictObject({
      kind: z.enum(["vest", "transfer"]),
      timestamp_ms: homeIntegerSchema.min(0),
      digest: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,64}$/),
      schedule_id: z.string().regex(/^0x[a-f0-9]{64}$/).nullable(),
    })).max(200).optional(),
    truncated: z.boolean(),
    as_of: socialAsOfSchema,
  })
  .describe(
    "Redesign gap 7 (contracts/coin-market.ts HomeChartTradesPage): the chart's big trades (GET /api/social/home/trades) or the viewer's own (GET /api/social/me/home/trades), newest first.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/home-chart-trades-page.schema.json",
    title: "Home chart trades page",
  });

export const socialHappeningResponseSchema = z
  .strictObject({
    clock_ms: feedItemDefinitions.millis.describe(
      "The chain clock the windows end at: the earlier of the presale pipeline's committed time and the server's clock.",
    ),
    last_hour: z.strictObject({
      wallets: homeIntegerSchema.min(0),
      usd: feedItemDefinitions.usd,
      usd_complete: z
        .boolean()
        .describe(
          "False when any commitment in the window lacks a USD value; usd is then only the priced portion.",
        )
        .optional(),
    }),
    tape: z.array(happeningTapeEventSchema).max(8),
    fastest: z.array(happeningPresaleSchema).max(5),
    opening_soon: z.array(happeningPresaleSchema).max(5),
    recent_presales: z
      .array(z.strictObject({
        presale: feedItemDefinitions.presale,
        last_commit_ms: feedItemDefinitions.millis,
        backers_1h: homeIntegerSchema.min(1).optional(),
        committed_1h: z.string().regex(/^[0-9]+$/).optional(),
      }))
      .max(10)
      .describe("Open presales with a confirmed commit in the last hour, newest commit first.")
      .optional(),
    active_curves: z.array(z.strictObject({
      coin_type: z.string().min(1),
      name: z.string().min(1),
      symbol: z.string().min(1),
      icon_url: z.string().nullable(),
      verified_team: z.boolean(),
      created_ms: feedItemDefinitions.millis,
      last_action_ms: feedItemDefinitions.millis,
      participants: homeIntegerSchema.min(1),
      volume_usd: z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/),
    })).max(20).describe("Live curves with confirmed economic activity in the last hour, shared Home Discover candidates.").optional(),
    today: z
      .array(happeningPresaleSchema)
      .max(8)
      .describe(
        "Admin-pinned shown presales, newest pin first; empty without pins.",
      ),
    as_of: socialAsOfSchema,
    top_coins: z
      .xor([
        z.null(),
        z.strictObject({
          trending: z.array(happeningTopCoinSchema).max(50),
          gainers: z.array(happeningTopCoinSchema).max(50),
        }),
      ])
      .optional(),
  })
  .describe(
    "GET /api/social/happening 200 (Cache-Control: public, s-maxage=10, stale-while-revalidate=20): the last hour's commit totals, the live activity tape, the fastest filling and opening-soon presales and the Today on Blast recap, bounded by the watermark. The same for every caller; no viewer field.",
  )
  .meta({
    $id: "https://blast-v2.invalid/social/contracts/happening-response.schema.json",
    title: "Home's live public reads",
  });

/** Named definitions retain published local references, including older unused definitions. */
export const homePublishedContracts = {
  "home-coins-page": {
    schema: homeCoinsPageContractSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      participant: homeParticipantSchema,
      activity: homeActivitySchema,
      coin: homePageCoinSchema,
      totals: homeTotalsSchema,
      holder: homeHolderSchema,
    },
  },
  "home-thread-page": {
    schema: homeThreadPageSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      participant: homeParticipantSchema,
      activity: homeActivitySchema,
      coin: homePublishedCoinSchema,
      totals: homeTotalsSchema,
    },
  },
  "home-following-request": {
    schema: homeFollowingRequestContractSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      participant: homeParticipantSchema,
      activity: homeActivitySchema,
      coin: homePublishedCoinSchema,
      totals: homeTotalsSchema,
    },
  },
  "home-following-response": {
    schema: homeFollowingResponseContractSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      tapeEvent: homeFollowingTapeEventSchema,
      participant: homeParticipantSchema,
      activity: homeActivitySchema,
      coin: homeFollowingCoinSchema,
      totals: homeTotalsSchema,
      holder: homeHolderSchema,
    },
  },
  "home-discussion-page": {
    schema: homeDiscussionPageSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      participant: homeParticipantSchema,
      activity: homeActivitySchema,
      coin: homePublishedCoinSchema,
      totals: homeTotalsSchema,
    },
  },
  "home-traders-page": {
    schema: homeTradersPageSchema,
    definitions: {
      amount: homeAmountSchema,
      side: homeSideSchema,
      event: homeEventSchema,
      participant: homeParticipantSchema,
      trader: homeTraderSchema,
      traderCoin: homeTraderCoinSchema,
    },
  },
  "home-activity-stream-page": {
    schema: homeActivityStreamPageSchema,
    definitions: {},
  },
  "home-coin-market": {
    schema: homeCoinMarketSchema,
    definitions: { window: homeMarketWindowSchema },
  },
  "home-holders-page": {
    schema: homeHoldersPageSchema,
    definitions: { holder: homePositionHolderSchema },
  },
  "home-chart-trades-page": {
    schema: homeChartTradesPageSchema,
    definitions: { trade: homeChartTradeSchema },
  },
  "happening-response": {
    schema: socialHappeningResponseSchema,
    definitions: {
      presale: happeningPresaleSchema,
      tapeEvent: happeningTapeEventSchema,
      topCoin: happeningTopCoinSchema,
    },
  },
} as const;

/** Discover and by-ID reads share the published envelope but guarantee different fields. */
export const homeCoinsPageSchema = homeCoinsPageContractSchema.required({
  page: true,
  pages: true,
  total: true,
  next_cursor: true,
}).extend({
  recent_buys: z.array(z.strictObject({
    coin_key: z.string().min(1),
    activity_id: z.string().regex(EVENT_CURSOR),
    occurred_at_ms: feedItemDefinitions.millis,
    quote_atoms: z.string().regex(/^[1-9][0-9]{0,19}$/),
    quote_symbol: z.string().min(1),
    quote_decimals: z.number().int().min(0).max(255),
    /** The buy's dollar value when the indexer priced it. */
    usd: z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/).optional(),
  })).max(50).optional(),
});
export const homeCoinsByIdsSchema = homeCoinsPageContractSchema.required({
  missing: true,
});
export const homeTapeEventSchema = homeFollowingTapeEventSchema.extend({
  actor: homeParticipantSchema.shape.actor,
});

export const homeFollowingResponseSchema = z.discriminatedUnion("mode", [
  homeCoinsPageSchema.extend({
    mode: z.literal("coins"),
    following: homeIntegerSchema.min(0),
  }),
  z.strictObject({
    mode: z.literal("preview"),
    window: homeCoinsPageSchema.shape.window,
    clock_ms: feedItemDefinitions.millis,
    previews: z.record(z.string(), homeActivitySchema),
    as_of: socialAsOfSchema,
  }),
  // Following threads stay a presale's only (the other modes cover every listed coin), so the published body keeps its shape.
  homeThreadPageSchema.omit({ coin_type: true }).extend({ mode: z.literal("thread"), presale_id: homeThreadPageSchema.shape.presale_id.unwrap() }),
  z.strictObject({
    mode: z.literal("tape"),
    window: homeCoinsPageSchema.shape.window,
    clock_ms: feedItemDefinitions.millis,
    events: z.array(homeTapeEventSchema).max(12),
    as_of: socialAsOfSchema,
  }),
]);

/** The first-party paged request predates the published body; do not change that partner contract. */
export const homeFollowingRequestSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("coins"),
    window: z.enum(HOME_V1_WINDOWS),
    cursor: homeFollowingRequestContractSchema.shape.cursor,
    limit: homeIntegerSchema.min(1).max(50).optional(),
    page: homeIntegerSchema.min(1).max(9999).optional(),
  }),
  z.strictObject({
    mode: z.literal("preview"),
    window: z.enum(HOME_V1_WINDOWS),
    presale_ids: homeFollowingRequestContractSchema.shape.presale_ids.unwrap(),
  }),
  z.strictObject({
    mode: z.literal("thread"),
    window: z.enum(HOME_V1_WINDOWS),
    presale_id: homeFollowingRequestContractSchema.shape.presale_id.unwrap(),
    cursor: homeFollowingRequestContractSchema.shape.cursor,
  }),
  z.strictObject({
    mode: z.literal("tape"),
    window: z.enum(HOME_V1_WINDOWS),
  }),
]);

/** Existing in-memory UI fixtures may omit the thesis; the published response requires it. */
export const homeHolderPositionSchema = homePositionHolderSchema.partial({
  why: true,
});
export const homeHoldersReadModelSchema = homeHoldersPageSchema.extend({
  holders: z.array(homeHolderPositionSchema).max(100),
});
