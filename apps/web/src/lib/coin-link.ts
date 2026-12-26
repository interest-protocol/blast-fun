import { coinPagePath, shortCoinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { SITE_ORIGIN } from "./site.ts";

/** What stands before a coin's name where a page writes its address out: "blast.fun/coin/", or the site this one is. */
export const COIN_ADDRESS = `${SITE_ORIGIN.replace(/^https?:\/\/(www\.)?/u, "")}/coin/`;

/** The link of a name somebody bought for a coin (`docs/social/coin-names.md`). */
export function coinNameUrl(name: string): string {
  return `${SITE_ORIGIN}/coin/${name}`;
}

/**
 * The design of a coin's link picture; a new design takes the next number. X keeps the preview it once read under an
 * address, so both the picture's address and the links we hand out carry it.
 */
export const COIN_CARD_VERSION = "3";

/**
 * The one link a coin is shared by, wherever a page copies, sends or draws it: the name bought for it while that is
 * paid for (`useBoughtName`), else `page`, the coin's own address. A name stays bare, as its owner writes it; any
 * other address that carries nothing yet names the picture's design.
 */
export function coinLink(name: string | null, page: string): string {
  if (name) return coinNameUrl(name);
  const url = new URL(page, SITE_ORIGIN);
  if (!url.search) url.searchParams.set("v", COIN_CARD_VERSION);
  return url.href;
}

/** `coinLink` for a coin launched on Blast, whose own address is the short one of its launch. */
export function launchLink(name: string | null, launchId: string, coinType: string | null): string {
  return coinLink(name, shortCoinPagePath(launchId) ?? coinPagePath(coinType ?? launchId));
}
