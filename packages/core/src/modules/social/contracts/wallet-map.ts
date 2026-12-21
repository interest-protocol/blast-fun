import { z } from "zod";
import { addressSchema, digestSchema, uintSchema } from "../../presale/contracts/primitives.ts";

export const walletMapCursor = z.string().min(1).max(320).regex(/^[A-Za-z0-9+/_-]+={0,2}$/);
export const walletMapBalance = z.object({ balance: uintSchema });
export const walletMapPage = z.object({
  rows: z.array(z.object({
    from: addressSchema, to: addressSchema, amount: uintSchema, coinType: z.string().min(1),
    digest: digestSchema, checkpoint: z.number().int().nonnegative(), timestampMs: z.number().int().nonnegative(),
  })),
  next: walletMapCursor.nullable(),
});
export type WalletMapPage = z.infer<typeof walletMapPage>;
