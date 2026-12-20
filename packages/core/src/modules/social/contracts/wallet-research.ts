import { z } from "zod";
import { socialAddressSchema } from "./primitives.ts";
import { pnlFiguresSchema, socialPnlSchema } from "./pnl.ts";

/** One address, (start, receipt time]. Unrealized is the change since the opening mark. */
export const walletIntervalSchema = z.strictObject({
  address: socialAddressSchema,
  period: z.enum(["1w", "1m"]),
  start_ms: z.number().int().nonnegative().nullable(),
  pnl: socialPnlSchema.extend({ period: z.enum(["1w", "1m"]) }),
  daily_usd: z.array(pnlFiguresSchema.shape.total_usd).max(31),
});
export type WalletInterval = z.infer<typeof walletIntervalSchema>;

export const walletLaunchesSchema = z.strictObject({
  address: socialAddressSchema,
  launches: z.array(z.strictObject({
    coin_type: z.string().min(1),
    symbol: z.string(),
    role: z.enum(["launcher", "presale_creator"]),
    at_ms: z.string().regex(/^\d+$/).nullable(),
  })).max(50),
  more: z.boolean(),
});
