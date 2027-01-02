import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * A launchpad coin as blast-infra saves it (its `src/committed_reads/cards.rs`): everything a list shows of the coin that
 * stays true until the coin changes or its `next_ms` comes. What moves with a quote's dollars or with the clock is left
 * to whoever serves it. Unknown fields are dropped, so a new one never reaches the app by itself.
 */
const atoms = z.string().regex(/^(0|[1-9][0-9]*)$/);
const decimal = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const decimals = z.string().regex(/^[0-9]{1,3}$/).nullable();
const ms = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const windowSchema = z.object({ volume: atoms, buys: count, sells: count, traders: count });

export const padCardSchema = z.object({
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  pad: z.string(),
  coin_type: z.string(),
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  icon_url: z.string().nullable(),
  decimals,
  creator: z.string().nullable(),
  status: z.enum(["bonding", "graduated"]),
  launched_ms: ms,
  opens_ms: ms.nullable(),
  graduated_ms: ms.nullable(),
  /** A curve whose sales were read and some of whose buys were not can be below zero. */
  raised: z.string().regex(/^-?[0-9]+$/).nullable(),
  target: atoms.nullable(),
  supply: atoms.nullable(),
  /** Quote atoms for one atom of the coin. */
  price: decimal.nullable(),
  last_trade_ms: ms.nullable(),
  holders: count.nullable(),
  top10_bps: z.unknown(),
  dev: z.unknown(),
  pools: z.unknown(),
  special: z.unknown(),
  quote: z.object({ coin_type: z.string(), symbol: z.string().nullable(), decimals }),
  /** The atoms that the market cap counts. */
  valued_supply: atoms.nullable(),
  /** The last price at least 24 hours old. */
  price_day_ago: decimal.nullable(),
  price_usd_start: decimal.nullable(),
  windows: z.object({ "5m": windowSchema, "1h": windowSchema, "24h": windowSchema }),
  liquidity: z.object({ quote: atoms.nullable(), coin: atoms.nullable() }),
  /** When the card is wrong even if nothing happens: a trade leaves a window, or the coin's first day ends. */
  next_ms: ms.nullable(),
  /** The last price of each 45 minutes of the day, `[timestamp_ms, price_usd]`. */
  closes: z.array(z.tuple([ms, decimal.nullable()])).max(100),
  past_line: z.unknown(),
});
export type PadCard = Readonly<z.infer<typeof padCardSchema>>;

/** The dollars of one whole quote coin, as blast-infra writes them. */
export type PadQuoteRate = Readonly<{ usd: string | null; usd_day_ago: string | null }>;

/** Saved coins, and the dollars of their quotes by coin type. A quote that is missing has no dollars. */
export type SavedPadCoins = Readonly<{ cards: readonly PadCard[]; rates: ReadonlyMap<string, PadQuoteRate> }>;

/**
 * Every saved coin at one moment, which comes before the `next_ms` of each. The two groups are read apart: other
 * launchpads' coins up to `pads_timestamp_ms`, and Blast's own up to `provenance`'s time.
 */
export type SavedPads = Readonly<{
  pads: SavedPadCoins;
  blast: SavedPadCoins;
  pads_checkpoint: number | null;
  pads_timestamp_ms: number | null;
  provenance: Readonly<{ checkpoint: number | null; timestamp_ms: number | null }>;
}>;
/** Where saved coins come from. Nothing provides it yet. */
export type SavedPadsReader = () => Promise<SavedPads>;
