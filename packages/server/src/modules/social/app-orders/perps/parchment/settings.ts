import { z } from "zod";

/**
 * Parchment's own switch. It stops new trades only: closing and taking money back work whenever this code runs, so nobody
 * is locked in when it goes off. `builder` is Blast's number there and its share of a win. Null takes no fee.
 * A position keeps the fee it opened with, so to stop the fee set `newTrades` to false and leave the rest: what people see
 * for their open positions still counts it. One that opened later, without the fee, then pays a little more than it says.
 */
export const parchmentSettingsSchema = z.strictObject({
  open: z.boolean().default(false),
  builder: z.strictObject({ id: z.number().int().min(0).max(4_294_967_295), feeBps: z.number().int().min(1).max(100), newTrades: z.boolean() }).nullable().default(null),
});
export type ParchmentSettings = Readonly<z.infer<typeof parchmentSettingsSchema>>;
