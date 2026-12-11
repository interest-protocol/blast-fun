import { z } from "zod";
import { isSocialCallsign } from "./accounts.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

export const TRADER_PROFILES_PATH = "/api/social/home/trader-profiles";
/**
 * One wallet's public identity at one moment: `/api/social/home/trader/<address>/<atMs>`.
 *
 * The batch read above is a list's: a tab asks about the four traders it is showing, so its URL is
 * that tab's own and no two tabs share an answer. The live tape asks about one wallet the instant its
 * trade lands, from every tab at once, so the URL carries one wallet and the trade's own chain time —
 * the same URL in every tab, cached `public, s-maxage=10`. One stranger's fill then costs the
 * origin one read per region however many tabs are watching.
 *
 * `atMs` is the time the naming rule is evaluated at, as `namedOwnerSql` evaluates it. A chain time
 * may lead this server's clock, so a time in the future is read as now rather than refused.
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
export const RECENT_TRADES_LIMIT = 4;

const trader = z.object({
  address: z.string().regex(SUI_OBJECT_ID_PATTERN),
  timestampMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
const request = z.array(trader).min(1).max(RECENT_TRADES_LIMIT);
const profile = z.object({ callsign: z.string().refine(isSocialCallsign), avatarUrl: z.string().nullable() }).strict();
export const traderProfilesSchema = z.record(z.string(), profile.nullable());
/** One wallet's answer: the person, or `null` when the naming rule names nobody. */
export const traderProfileSchema = profile.nullable();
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
 * One trade per URL, so the URL is the same in every tab watching that fill and the answer is shared
 * at the edge: the origin reads a fill once, however many tabs are open.
 */
export function tradeTraderPath(activityId: string): string {
  return `${TRADE_TRADER_PREFIX}${encodeURIComponent(activityId)}${TRADE_TRADER_SUFFIX}`;
}

/** The activity id of such a path, or `null` when it is not one. */
export function parseTradeTraderRequest(url: URL): string | null {
  if (url.search !== "" || !url.pathname.startsWith(TRADE_TRADER_PREFIX) || !url.pathname.endsWith(TRADE_TRADER_SUFFIX)) return null;
  const raw = url.pathname.slice(TRADE_TRADER_PREFIX.length, -TRADE_TRADER_SUFFIX.length);
  let activityId: string;
  try {
    activityId = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return ACTIVITY_ID_PATTERN.test(activityId) ? activityId : null;
}

export function parseTraderProfilesRequest(url: URL, nowMs: number): readonly TraderProfileRequest[] | null {
  const values = url.searchParams.getAll("traders");
  if (values.length !== 1 || [...url.searchParams.keys()].some((key) => key !== "traders")) return null;
  try {
    const parsed = request.safeParse(JSON.parse(values[0]!));
    if (!parsed.success || parsed.data.some(({ timestampMs }) => timestampMs > nowMs)) return null;
    return [...new Map(parsed.data.map((row) => [traderProfileKey(row), row])).values()];
  } catch {
    return null;
  }
}
