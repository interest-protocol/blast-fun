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
 * the same URL in every tab, cached `public, s-maxage=10` like a buy alert's card. One stranger's
 * fill then costs the origin one read however many tabs are watching.
 *
 * `atMs` is the time the naming rule is evaluated at, as `namedOwnerSql` evaluates it. A chain time
 * may lead this server's clock, so a time in the future is read as now rather than refused.
 */
export const TRADER_PROFILE_PATH = "/api/social/home/trader";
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

export function traderProfilePath({ address, timestampMs }: TraderProfileRequest): string {
  return `${TRADER_PROFILE_PATH}/${address}/${timestampMs}`;
}

/**
 * The `<address>/<atMs>` of a single-wallet path, or `null`. A time ahead of this server's clock is
 * read as now: the caller's is the chain's, and the rule has the same answer for a fill this recent.
 */
export function parseTraderProfileRequest(url: URL, nowMs: number): TraderProfileRequest | null {
  const match = /^\/api\/social\/home\/trader\/(0x[0-9a-f]{64})\/(0|[1-9][0-9]{0,15})$/.exec(url.pathname);
  if (!match || url.search !== "") return null;
  const parsed = trader.safeParse({ address: match[1], timestampMs: Number(match[2]) });
  return parsed.success ? { ...parsed.data, timestampMs: Math.min(parsed.data.timestampMs, nowMs) } : null;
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
