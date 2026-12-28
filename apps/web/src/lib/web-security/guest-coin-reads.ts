import { SUI_OBJECT_ID_SOURCE } from "@blast/core/lib/sui/ids.ts";
import { requestGateIssuedAt } from "@blast/core/lib/web-security/gate-cookie.ts";
import { PAD_COINS_QUERY, PAD_PAGE_QUERY } from "@blast/core/modules/launchpad-contract/pads.ts";

import type { GateConfig } from "../web-config.ts";

/**
 * The coin reads that the iPhone app may make before sign-in. It loads no page, so it has no gate cookie yet. They are
 * public chain data. A guest gets a narrower question than a reader with a cookie, because each new question misses the
 * cache: no deep pages, no long searches, and candles only with a
 * limit (the indexer looks for that many candles, however long the asked range is). Anything else needs the cookie as before.
 */
export const GUEST_COIN_PATH = new RegExp(`^/api/launchpad/market/pads/coins(?:/${SUI_OBJECT_ID_SOURCE}(?:/(candles|trades|holders))?)?$`);

const ROWS_MAX = 100;
const CANDLES_MAX = 500;
const OFFSET_MAX = 500;
const SEARCH_BYTES_MAX = 32;
const WHOLE = /^(0|[1-9][0-9]{0,3})$/;

const upTo = (value: string | null, most: number): boolean => value !== null && WHOLE.test(value) && Number(value) <= most;
const absentOr = (value: string | null, most: number): boolean => value === null || upTo(value, most);

type Question = Readonly<{ names: ReadonlySet<string>; bounded: (params: URLSearchParams) => boolean }>;
const COIN: Question = { names: new Set(), bounded: () => true };
const LIST: Question = {
  names: new Set(PAD_COINS_QUERY),
  bounded: (params) => absentOr(params.get("limit"), ROWS_MAX) && absentOr(params.get("offset"), OFFSET_MAX)
    && Buffer.byteLength(params.get("q") ?? "") <= SEARCH_BYTES_MAX,
};
const OF_COIN: Readonly<Record<string, Question>> = {
  candles: { names: new Set(["interval", "from", "to", "limit"]), bounded: (params) => upTo(params.get("limit"), CANDLES_MAX) },
  trades: { names: new Set(PAD_PAGE_QUERY), bounded: (params) => absentOr(params.get("limit"), ROWS_MAX) },
  holders: { names: new Set(["limit"]), bounded: (params) => absentOr(params.get("limit"), ROWS_MAX) },
};

/** Whether a guest may ask this. Only the address is read; the route still checks every value. */
export function guestCoinRead(url: URL): boolean {
  const match = GUEST_COIN_PATH.exec(url.pathname);
  if (!match) return false;
  const { names, bounded } = match[1] ? OF_COIN[match[1]]! : url.pathname.endsWith("/coins") ? LIST : COIN;
  const asked = [...url.searchParams.keys()];
  return new Set(asked).size === asked.length && asked.every((name) => names.has(name)) && bounded(url.searchParams);
}

/** A coin read that passed the gate without a valid cookie. */
export function isGuestCoinRead(request: Request, gate: GateConfig): boolean {
  if (!gate.guestCoinReads || request.method !== "GET" || !guestCoinRead(new URL(request.url))) return false;
  return gate.keys === null || requestGateIssuedAt(request, gate.keys) === null;
}
