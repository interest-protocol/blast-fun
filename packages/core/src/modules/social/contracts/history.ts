import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "../../../lib/sui/ids.ts";
import { SOCIAL_CALLSIGN_PATTERN } from "./accounts.ts";
import { SOCIAL_ENTRY_ID_PATTERN } from "./viewer-state.ts";

export const HISTORY_API = "/api/social/me/browsing-history";
export const HISTORY_LIKES_WITH_ARTWORK = HISTORY_API + "/likes?artwork=1";
export const HISTORY_LIMIT = 50;
const ticker = z.string().trim().min(1).max(64);
const key = z.string().max(512);
const usd = z.string().max(100).regex(/^\d+(?:\.\d+)?$/).nullable();
const at = z.int().positive();
export const visitSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("coin"), key: key.regex(COIN_TYPE), symbol: ticker,
    presaleId: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(), price: usd }),
  z.strictObject({ kind: z.literal("wallet"), key: key.regex(SUI_OBJECT_ID_PATTERN) }),
  z.strictObject({ kind: z.literal("profile"), key: key.regex(SOCIAL_CALLSIGN_PATTERN) }),
]);
export type Visit = z.infer<typeof visitSchema>;
export const recordSchema = z.strictObject({ visit: visitSchema, at });
export type HistoryRecord = z.infer<typeof recordSchema>;
export const historyActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("visit"), visit: visitSchema }),
  z.strictObject({ action: z.literal("remove"), key }),
  z.strictObject({ action: z.literal("clear") }),
]);
export type HistoryAction = z.infer<typeof historyActionSchema>;
export const writeHistorySchema = z.strictObject({ owner: z.uuid(), change: historyActionSchema });
export const historySchema = z.strictObject({ owner: z.uuid(), records: z.array(recordSchema).max(HISTORY_LIMIT * 2) });
export const likeSchema = z.strictObject({ at, id: z.string().regex(SOCIAL_ENTRY_ID_PATTERN),
  author: z.string().nullable(), text: z.string(), symbol: z.string().nullable(),
  artwork: z.strictObject({
    presaleId: z.string().regex(SUI_OBJECT_ID_PATTERN), coinType: z.string().nullable(), iconUrl: z.string().nullable(),
  }).optional(),
});
export type HistoryLike = z.infer<typeof likeSchema>;
export const likesSchema = z.strictObject({ owner: z.uuid(), likes: z.array(likeSchema) });
export const savedSchema = z.strictObject({ saved: z.literal(true) });
