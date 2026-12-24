import { z } from "zod";

import { socialAddressSchema } from "./primitives.ts";

/** Null means incomplete acquisition costs, history, or USD pricing. */
export const pnlUsdSchema = z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/).nullable();

export const pnlFiguresSchema = z.strictObject({
  realized_usd: pnlUsdSchema,
  unrealized_usd: pnlUsdSchema,
  total_usd: pnlUsdSchema,
});

export type PnlFigures = Readonly<z.infer<typeof pnlFiguresSchema>>;

export const pnlAssetSchema = pnlFiguresSchema.extend({
  presale_id: socialAddressSchema.nullable(),
  launch_id: socialAddressSchema.optional(),
  coin_type: z.string(),
  symbol: z.string(),
  icon_url: z.string().nullable(),
  tracked_balance: z.string().regex(/^(0|[1-9][0-9]*)$/),
  basis_usd: pnlUsdSchema,
}).refine((asset) => asset.presale_id !== null || asset.launch_id !== undefined).meta({
  anyOf: [
    { properties: { presale_id: { type: "string" } } },
    { properties: { launch_id: { type: "string" } }, required: ["launch_id"] },
  ],
});

// Wallet-only. A full exit ends a trade. A subsequent buy starts a new one.
const tradeSchema = z.strictObject({
  invested_usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/),
  realized_usd: pnlUsdSchema.unwrap(),
  // Ordered execution prices in USD per atom. Only plotted, never used for accounting.
  prices: z.array(z.number().nonnegative()).max(44).readonly().optional(),
  bought: z.boolean().optional(),
});
const portfolioAssetSchema = pnlAssetSchema.safeExtend({ invested_usd: tradeSchema.shape.invested_usd.optional() });
const walletAssetSchema = portfolioAssetSchema.safeExtend({
  open_trade: tradeSchema.optional(),
  last_closed_trade: tradeSchema.optional(),
});
export type PnlAsset = Readonly<z.infer<typeof walletAssetSchema>>;

export const pnlWalletSyncSchema = z.strictObject({
  status: z.enum(["ready", "syncing", "stale"]),
  checkpoint: z.string().regex(/^[0-9]+$/).nullable(),
  as_of_ms: z.number().nonnegative().refine(Number.isInteger).meta({ type: "integer" }).nullable(),
});

/**
 * GET /api/social/me/pnl and GET /api/social/profiles/{callsign}/pnl.
 * Every linked wallet: indexed trades of Blast-launched coins since the launch checkpoint,
 * across all venues, valued from confirmed chain activity rather than
 * submitted quotes. Wallet kind and transaction submission route do not
 * change eligibility. Prelaunch trades are excluded; opening holdings have unknown cost.
 * Includes presale and bonding-curve origins and closed positions; gas is excluded.
 * Public access uses the existing portfolio opt-in and account privacy gate.
 */
export const socialPnlSchema = z.strictObject({
  scope: z.literal("indexed_sale_coins"),
  period: z.literal("since_launch"),
  totals: pnlFiguresSchema,
  assets: z.array(pnlAssetSchema),
  history_complete: z.boolean(),
  wallet_sync: pnlWalletSyncSchema,
});

/** Owner-only card and wallet reads echo their scopes so older responses fail closed. */
export const portfolioPnlSchema = socialPnlSchema.extend({ card: z.literal("portfolio"), assets: z.array(portfolioAssetSchema) });
export const walletPnlSchema = socialPnlSchema.extend({ wallet: socialAddressSchema, assets: z.array(walletAssetSchema) });

export type SocialPnl = Readonly<Omit<z.infer<typeof socialPnlSchema>, "assets"> & {
  assets: readonly PnlAsset[];
}>;

// The generator keeps the published local references and allOf presentation.
export const pnlSchemaDefinitions = { usd: pnlUsdSchema, figures: pnlFiguresSchema };

/** Owner-only. Open profit is the change in unrealized profit over the selected interval. */
export const periodPnlSchema = z.strictObject({
  period: z.enum(["1w", "1m"]),
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().nonnegative(),
  realized_usd: pnlUsdSchema,
  unrealized_change_usd: pnlUsdSchema,
  total_usd: pnlUsdSchema,
  capital_usd: pnlUsdSchema,
  daily_usd: z.array(pnlUsdSchema).max(31),
});
export type PeriodPnl = z.infer<typeof periodPnlSchema>;

const knownUsdSchema = z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/);

/**
 * Requested with `estimate=1`. The interval's PnL over the coins Blast can value, so a total shows
 * even when one coin has no price. `excluded` names the coins left out ("a coin" when unnamed);
 * empty means it equals `total_usd`. Null when no coin can be valued, the wallet history is still
 * loading, or the wallet holds more coins than one read can mark.
 */
export const periodPnlEstimateSchema = z.strictObject({
  total_usd: knownUsdSchema,
  realized_usd: knownUsdSchema,
  unrealized_change_usd: knownUsdSchema,
  excluded: z.array(z.string().min(1).max(64)).max(64),
}).nullable();
export const periodPnlWithEstimateSchema = periodPnlSchema.extend({ estimate: periodPnlEstimateSchema });
export type PeriodPnlEstimate = z.infer<typeof periodPnlEstimateSchema>;

/**
 * `?replay=1w|1m|all` or `?replay=coin&coin=<type>`: what the PnL card replays, on the owner's `/me/pnl` and, for
 * anyone, on `/profiles/{callsign}/pnl` (all its wallets) and `/wallets/{address}`. The portfolio line is trading PnL
 * since the range opened; a coin's line is its USD market cap from the first buy to the last sale (or now). Display
 * only: values are JSON numbers, never accounting, and the card ends on the exact PnL figures. A null value is a cut
 * Blast could not price. On `/me/pnl`, `wallet=<linked wallet>` replays that wallet alone.
 *
 * `trade` picks which of a coin's trades: `all` since launch, the `open` position, or the last one sold out (`closed`).
 * Only then does each point say what the position had made (`pnl_usd`). It is null where that is not known, as after a
 * sale whose cost was not. A history that is not read yet, or too long to read, answers 503.
 *
 * Only `/me/pnl` names a picture per trade, and only for the portfolio.
 */
export const PNL_REPLAY_RANGES = ["1w", "1m", "all"] as const;
export type PnlReplayRange = typeof PNL_REPLAY_RANGES[number];
export const PNL_REPLAY_TRADES = ["all", "open", "closed"] as const;
export const pnlReplaySchema = z.strictObject({
  replay: z.enum(["portfolio", "coin"]),
  range: z.enum(PNL_REPLAY_RANGES).nullable(),
  coin_type: z.string().nullable(),
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().nonnegative(),
  points: z.array(z.strictObject({ at_ms: z.number().int().nonnegative(), value_usd: z.number().finite().nullable(),
    pnl_usd: z.number().finite().nullable().optional() })).max(200),
  trades: z.array(z.strictObject({
    at_ms: z.number().int().nonnegative(),
    side: z.enum(["buy", "sell"]),
    coin_type: z.string().nullable(),
    symbol: z.string().nullable(),
    icon_url: z.string().nullable(),
    usd: z.number().finite().nonnegative().nullable(),
  })).max(100),
});
export type PnlReplay = z.infer<typeof pnlReplaySchema>;

export const SOCIAL_PNL_PATH = "/api/social/me/pnl";

export function socialPublicPnlPath(callsign: string): string {
  return `/api/social/profiles/${encodeURIComponent(callsign)}/pnl`;
}
