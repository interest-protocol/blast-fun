import type { PadAmong } from "../../launchpad-contract/pads.ts";

/**
 * One coin's trades, holders or top traders with only the people the caller follows, in the shape and with the query of
 * the same list for everybody (`/api/launchpad/market/pads/coins/{launch_id}/…`).
 */
export const FOLLOWING_PAD_PATHS = {
  trades: "/api/social/me/following/pads/coins/:launch_id/trades",
  holders: "/api/social/me/following/pads/coins/:launch_id/holders",
  traders: "/api/social/me/following/pads/coins/:launch_id/traders",
} as const satisfies Record<PadAmong, string>;

/** The same coin's trades of every wallet the caller linked, in one list, newest first. */
export const MY_PAD_TRADES_PATH = "/api/social/me/pads/coins/:launch_id/trades";
