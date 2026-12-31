import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * The coins one wallet launched, and what it did with its own part of each, as blast-infra answers it (its docs/api.md,
 * "Every launchpad's coins"). Only the fields the Dev tab draws are named. Null is a figure nobody knows, never a zero.
 */
const usd = z.string().regex(/^[0-9]+(\.[0-9]+)?$/).nullable().default(null);
const bps = z.string().regex(/^[0-9]+$/).nullable().default(null);
const millis = z.number().int().nonnegative().nullable().default(null);

const padDevCoinSchema = z.object({
  pad: z.string(),
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  coin_type: z.string(),
  symbol: z.string(),
  icon_url: z.string().nullable().default(null),
  status: z.string(),
  launched_ms: millis,
  market_cap_usd: usd,
  /** Never below what it is worth now. */
  ath_market_cap_usd: usd,
  dev: z.object({
    share_bps: bps,
    sold_bps: bps,
    last_sell_ms: millis,
    /** Null when the wallet neither holds nor sold any, and from a server that does not say. */
    status: z.enum(["holds", "sold_part", "sold_all"]).nullable().catch(null).default(null),
  }).nullable().default(null),
});
export type PadDevCoin = Readonly<z.infer<typeof padDevCoinSchema>>;

export const padDevCoinsSchema = z.object({ coins: z.array(padDevCoinSchema), next_offset: z.number().int().positive().nullable().default(null) });
