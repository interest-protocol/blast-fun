import { z } from "zod";
import { isSocialCallsign } from "./accounts.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

export const TRADER_PROFILES_PATH = "/api/social/home/trader-profiles";
/**
 * Who made one trade: `/api/social/home/trade/<activity_id>/trader`.
 *
 * The batch read above is a list's: a tab asks about the four traders it is showing, so its URL is
 * that tab's own and no two tabs share an answer. The live tape asks about one fill the instant it
 * lands, from every tab at once, so the URL is the fill's own cursor — the same URL in every tab,
 * cached `public, s-maxage=10`, and coalesced to one load per cursor per process behind that.
 *
 * The cursor, and not the wallet, because the trade already holds both the wallet and the moment. So
 * **no wallet address goes into the path**, which every CDN and proxy on the way records, and which
 * `T-009-AC-2` forbids for a social route. It also means no clock is sent: the naming rule is
 * evaluated at the trade's own time, so there is no skew between a tab and this server to resolve.
 *
 * `null` is an answer — this trade is one the tape shows and nobody is named — and is cached.
 * `404 not_found` means the reader has no row at that cursor yet, which is not an answer and is never
 * cached, so a tab that asked during replica lag can ask again. See `readTradeTrader`.
 */
export const TRADE_TRADER_PREFIX = "/api/social/home/trade/";
export const TRADE_TRADER_SUFFIX = "/trader";
export const TRADE_TRADER_ROUTE = `GET ${TRADE_TRADER_PREFIX}{activity_id}${TRADE_TRADER_SUFFIX}`;
/**
 * `checkpoint:tx_slot:event_slot:part`: one activity row's key, as a trade's cursor carries it
 * (`EVENT_CURSOR` in `launchpad-contract/cursor.ts`). The bounds are tighter than that pattern's
 * twenty digits a part, because each one is read as a Postgres `bigint` and nineteen digits is where
 * that overflows; a cursor outside this is not a row any reader holds.
 */
export const ACTIVITY_ID_PATTERN = /^(0|[1-9][0-9]{0,17}):(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,9})$/;
/** The newest trades a list names together, and the sell results one read computes. */
export const RECENT_TRADES_LIMIT = 4;
/** Traders one read names at most: every face on a chart's view. */
export const TRADER_PROFILES_LIMIT = 20;

const trader = z.object({
  position: z.string().regex(ACTIVITY_ID_PATTERN).optional(),
  address: z.string().regex(SUI_OBJECT_ID_PATTERN),
  timestampMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
const request = z.array(trader).min(1).max(TRADER_PROFILES_LIMIT)
  // A trade's own id asks for its sell result, a second and heavier read.
  .refine((traders) => traders.filter(({ position }) => position).length <= RECENT_TRADES_LIMIT);
/**
 * Not `.strict()`: a response schema rejects a *wrong* field, never an unknown one. The server
 * deploys from `main` ahead of the web, so a strict parse here would make a tab already open throw on
 * the first field we add and drop every name on the tape.
 */
const profile = z.object({
  callsign: z.string().refine(isSocialCallsign), avatarUrl: z.string().nullable(),
  /**
   * The account shows its portfolio too. Without it this name is for a trade alone: never put it beside what the wallet
   * holds or made. Left out, nobody said: an older server never does, nor does the answer about one trade, which a shared
   * cache keeps.
   */
  sharesPortfolio: z.boolean().optional(),
});
export const traderProfilesSchema = z.record(z.string(), profile.nullable());
/** One trade's answer: the person who made it, or `null` when the naming rule names nobody. */
export const traderProfileSchema = profile.nullable();
/** Net quote received and average cost of just the sold tokens, both in the curve's quote atoms. */
export const sellReturnSchema = z.object({
  costAtoms: z.string().regex(/^[1-9][0-9]{0,77}$/),
  proceedsAtoms: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
});
export type SellReturn = z.infer<typeof sellReturnSchema>;
export const tradeTraderWithReturnSchema = z.object({
  profile: traderProfileSchema,
  sellReturn: sellReturnSchema.optional(),
});
export type TradeTraderWithReturn = z.infer<typeof tradeTraderWithReturnSchema>;
export const traderProfilesWithReturnsSchema = z.object({
  profiles: traderProfilesSchema,
  sellReturns: z.record(z.string().regex(ACTIVITY_ID_PATTERN), sellReturnSchema),
});
export type TraderProfilesWithReturns = z.infer<typeof traderProfilesWithReturnsSchema>;
export type TraderProfileRequest = z.infer<typeof trader>;
export type TraderProfile = z.infer<typeof profile>;
export type TraderProfiles = z.infer<typeof traderProfilesSchema>;

export const traderProfileKey = ({ address, timestampMs }: TraderProfileRequest) => `${address}:${timestampMs}`;

export function traderProfilesPath(traders: readonly TraderProfileRequest[]): string {
  return `${TRADER_PROFILES_PATH}?${new URLSearchParams({ traders: JSON.stringify(traders) })}`;
}

/**
 * Who made one trade, asked for by that trade.
 *
 * The trade's id and nothing else: no wallet address rides in a URL, which no social route's path
 * carries (`apps/web/src/modules/social/follows/routes.test.ts`, T-009-AC-2). The server reads the
 * trade's own actor and time from its row, so there is no clock to agree with either — a tab cannot
 * ask about a moment the trade did not happen at.
 *
 * One trade per URL, so the URL is the same in every tab watching that fill: the answer is shared at
 * the edge and coalesced per cursor at the origin, which is one read per fill per region and process
 * rather than one per tab. Measured fleet-wide numbers are not in hand; the PR says so.
 *
 * Ask only about a fill the indexer holds a row for. `404` is left uncached so that a hint which has
 * outrun the replica can be asked again, which makes a cursor with no row at all — a venue swap's —
 * a retry with no end. The board only asks about activity-hint fills for that reason.
 */
/**
 * One URL per response shape. A client opts into { profile, sellReturn? } with ?return=1.
 * The id is spelled out, not percent-encoded: `ACTIVITY_ID_PATTERN` allows
 * only digits and colons, both of which a path segment carries as they are, and `%3A` for a colon
 * would be a second cache key for one answer. `parseTradeTraderRequest` accepts only this spelling.
 */
export function tradeTraderPath(activityId: string, withReturn = false): string {
  return `${TRADE_TRADER_PREFIX}${activityId}${TRADE_TRADER_SUFFIX}${withReturn ? "?return=1" : ""}`;
}

/** The activity id of such a path, or `null` when it is not one. */
export function parseTradeTraderRequest(url: URL): string | null {
  if ((url.search !== "" && url.search !== "?return=1") || !url.pathname.startsWith(TRADE_TRADER_PREFIX) || !url.pathname.endsWith(TRADE_TRADER_SUFFIX)) return null;
  const raw = url.pathname.slice(TRADE_TRADER_PREFIX.length, -TRADE_TRADER_SUFFIX.length);
  let activityId: string;
  try {
    activityId = decodeURIComponent(raw);
  } catch {
    return null;
  }
  // One spelling per response shape: `150%3A2%3A3%3A1` is the same fill as `150:2:3:1` but a second
  // cache key for it, so only the spelling `tradeTraderPath` produces is an ask.
  if (raw !== activityId) return null;
  return ACTIVITY_ID_PATTERN.test(activityId) ? activityId : null;
}

export function parseTraderProfilesRequest(url: URL, nowMs: number): readonly TraderProfileRequest[] | null {
  const values = url.searchParams.getAll("traders");
  if (values.length !== 1 || [...url.searchParams.keys()].some((key) => key !== "traders")) return null;
  try {
    const parsed = request.safeParse(JSON.parse(values[0]!));
    if (!parsed.success || parsed.data.some(({ timestampMs }) => timestampMs > nowMs)) return null;
    // Several fills by the same wallet can share a timestamp. Only the identity is shared.
    return [...new Map(parsed.data.map((row) => [`${traderProfileKey(row)}:${row.position ?? ""}`, row])).values()];
  } catch {
    return null;
  }
}
