import { z } from "zod";
import { displayPriceCoinSchema } from "./market-stream.ts";

// Unlike a holding, cumulative buys and sells can exceed the current supply.
const traded = z.string().max(80).regex(/^\d+$/);
const snapshot = z.object({
  coin: displayPriceCoinSchema,
  checkpoint: z.number().int().nonnegative(),
  dev_bps: z.string().max(5).regex(/^\d+$/).refine((value) => Number(value) <= 10_000),
  dev_sold: z.boolean(),
  dev_bought_bps: traded,
  dev_sold_meme_bps: traded,
});

export type PoolDevHealth = Readonly<z.infer<typeof snapshot>>;

/** Project just the launcher's totals. Bad or future health never invalidates a pool fence. */
export function poolDevHealth(input: unknown, asOf: number): PoolDevHealth | undefined {
  if (input == null) return undefined;
  const parsed = snapshot.safeParse(input);
  if (!parsed.success || parsed.data.checkpoint > asOf) return undefined;
  if (!parsed.data.dev_sold && /[1-9]/.test(parsed.data.dev_sold_meme_bps)) return undefined;
  return parsed.data;
}
