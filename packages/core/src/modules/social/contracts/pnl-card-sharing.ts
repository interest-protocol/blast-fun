import { z } from "zod";

import { PNL_REPLAY_TRADES, pnlFiguresSchema, pnlReplaySchema, pnlUsdSchema } from "@blast/core/modules/social/contracts/pnl.ts";
import { referralCallsign, referralPath } from "@blast/core/modules/social/referrals/contracts.ts";

export const PNL_CARD_SHARE_PATH = "/api/social/me/pnl/card";
export const PNL_CARD_SHARE_MAX_BYTES = 4 * 1_024 * 1_024;
export const PNL_CARD_SHARE_ID = /^[a-f0-9]{64}$/;

/** What a shared card may keep beside its picture, and the page's answer with it. A coin's icon can be a whole image. */
export const SHARED_REPLAY_MAX_BYTES = 160 * 1_024;
export const PNL_CARD_PAGE_MAX_BYTES = 176 * 1_024;

/**
 * What a shared card plays, stored beside its picture: the trades and the line are the server's own read when the card
 * was shared. The figures are the ones its picture shows.
 */
export const sharedPnlReplaySchema = z.strictObject({
  callsign: z.string().min(1).max(64),
  avatar_url: z.string().max(2_048).nullable(),
  figures: pnlFiguresSchema,
  /** What a coin's position cost. */
  cost_usd: pnlUsdSchema,
  /** The card's return, in hundredths of a percent. */
  return_points: z.number().int().nullable(),
  closed: z.boolean(),
  /** One wallet's card, not the account's. */
  wallet: z.boolean(),
  trade: z.enum(PNL_REPLAY_TRADES).nullable(),
  /** The coins of the trades, each once, with the name and icon of our own records. */
  coins: z.array(z.strictObject({ coin_type: z.string(), symbol: z.string(), icon_url: z.string().nullable() })).max(100),
  read: pnlReplaySchema,
});
export type SharedPnlReplay = z.infer<typeof sharedPnlReplaySchema>;

export type PnlCardPage = Readonly<{ id: string; exists: boolean; replay: SharedPnlReplay | null }>;

/** A replay that does not read as one leaves the picture. */
const pnlCardPageSchema = z.strictObject({
  id: z.string(), exists: z.boolean(), replay: sharedPnlReplaySchema.nullable().catch(null).default(null),
});

export function parsePnlCardPage(
  text: string,
  expectedId: string,
): PnlCardPage {
  if (new TextEncoder().encode(text).byteLength > PNL_CARD_PAGE_MAX_BYTES)
    throw new Error("PnL card page unavailable");
  const page = pnlCardPageSchema.safeParse(JSON.parse(text));
  if (!page.success || page.data.id !== expectedId || (page.data.exists && !PNL_CARD_SHARE_ID.test(expectedId)))
    throw new Error("PnL card page unavailable");
  return page.data;
}

export function pnlCardSharePath(id: string, callsign?: string): string {
  return `/card/pnl/${id}${callsign ? referralPath(callsign).slice(1) : ""}`;
}

export const pnlCardShareSchema = z.object({
  path: z.string().regex(/^\/card\/pnl\/[a-f0-9]{64}(?:\?ref=([a-z0-9_]+))?$/).refine((path) => {
    const callsign = path.split("?ref=")[1];
    return callsign === undefined || referralCallsign(callsign) === callsign;
  }),
});

export function isPnlCardShare(value: unknown): value is { path: string } {
  return pnlCardShareSchema.safeParse(value).success;
}
