import { z } from "zod";

/**
 * Parchment's own switch. It stops new trades only: closing and taking money back work whenever this code runs, so nobody
 * is locked in when it goes off. `builder` is Blast's number there and its share of a win. Null takes no fee.
 */
export const parchmentSettingsSchema = z.strictObject({
  open: z.boolean().default(false),
  builder: z.strictObject({ id: z.number().int().min(0).max(4_294_967_295), feeBps: z.number().int().min(1).max(100) }).nullable().default(null),
});
export type ParchmentSettings = Readonly<z.infer<typeof parchmentSettingsSchema>>;
