import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { SocialPresalePerson } from "@blast/core/web/contracts/presales.ts";
import { normalizeSearchQuery, peopleForViewer, type SocialSearchPresale, type SocialSearchResponse } from "@blast/core/web/contracts/search.ts";
import { coinTypeStartsWith, normalizeTradeCoinQuery, type SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { readableUsdWhole } from "#web/lib/market-format.ts";
import { bpsToPct } from "@blast/core/modules/social/prices/change.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { listedCoins as catalogCoins, coinMarks, coinNameMatches, indexedPoolCoin, coinDisplayAlias, coreCoin, type ListedCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { leadsLaunches, realCoinsFirst, type RankedCoin } from "@blast/core/modules/social/trades/search-order.ts";
import { SUI_COIN_TYPE, walletCoinKey } from "@blast/core/lib/sui/coin-types.ts";
import { isSuiAddress, isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { ownDayBps } from "../coin-home/live-market.ts";

/**
 * The search sheet's model (canonical UI §12), free of React: the device's
 * recent terms, the rows the sheet shows for a term and an answer, and the
 * keyboard highlight.
 */

/** The prototype's key (`store` adds `blast.`), JSON: the five latest terms, newest first. */
export const RECENTS_KEY = "blast.recents";
export const RECENTS_MAX = 5;
/** A stored term is at most this long (a sale name or a callsign is far shorter). */
const RECENT_MAX_LENGTH = 64;

type RecentStorage = Pick<Storage, "getItem" | "setItem">;

/** The stored recents; anything missing or malformed reads as none. */
export function readRecents(storage: RecentStorage | null): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(RECENTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((term): term is string => typeof term === "string" && term.trim() !== "" && term.length <= RECENT_MAX_LENGTH)
      .slice(0, RECENTS_MAX);
  } catch {
    return [];
  }
}

/** `term` first, without its older copy, at most five; storage refusing the write keeps them for the page's life. */
export function rememberRecent(storage: RecentStorage | null, recents: readonly string[], term: string): string[] {
  const next = [term, ...recents.filter((recent) => recent !== term)].slice(0, RECENTS_MAX);
  try {
    storage?.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable (a private window): kept in memory only.
  }
  return next;
}

/**
 * A coin the Coins group lists (OA-41 R3-82): SUI, which the browser adds
 * as the gate does, or a launched sale's coin from `GET
 * /api/social/trades/coins`. `presaleId` is null for SUI.
 * `catalogOnly`: only the catalog answered this coin and its entry names no
 * pool, so nothing more is read for it.
 */
export type SearchCoinListing = Readonly<{ key: string; name: string; symbol: string; coinType: string; iconUrl: string | null; presaleId: string | null; launchId?: string; usdPrice: string | null; verifiedTeam?: boolean; postQuantum?: string; catalogOnly?: true; /** The coin as its Buy names it. */ trade?: SocialTradeCoin }>;

/** A listed coin with its price and R3-20's 24-hour move, each null when unknown (the row omits it). */
export type SearchCoin = Readonly<{ coinType?: string; key: string; name: string; symbol: string; iconUrl: string | null; presaleId: string | null; launchId?: string; price: number | null; marketCap?: string; changePct: number | null; verifiedTeam?: boolean; postQuantum?: string }>;

/** The marks a listing carries. The check itself is asked again where it is drawn (`coinMarks`). */
function listingMarks(coinType: string, verifiedTeam?: boolean): Pick<SearchCoinListing, "verifiedTeam" | "postQuantum"> {
  const { verified, postQuantum } = coinMarks(coinType, verifiedTeam);
  return { ...(verified && { verifiedTeam: true }), ...(postQuantum !== undefined && { postQuantum }) };
}

/** Coins shown with nothing typed, and with a term (the gate's `slice(0, qq ? 5 : 3)`). */
export const SEARCH_COINS_SUGGESTED = 3;
export const SEARCH_COINS_LIMIT = 5;
/** Ours: coins asked for a term, more than any search shows, so real coins and copies are ranked before the cut. */
export const SEARCH_COINS_ASKED = 20;

/** SUI as the Coins group names it (the gate's `nameOf('sui')`). */
const SUI_LISTING: SearchCoinListing = { key: "sui", name: "Sui", symbol: "SUI", coinType: SUI_COIN_TYPE, iconUrl: null, presaleId: null, usdPrice: null, trade: { coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", decimals: 9, icon_url: null, usd_price: null, presale_id: null } };

/**
 * The coins listed for the term `raw` (as the read was made for it): SUI
 * when its name or ticker contains the term, the catalog's own matches, then
 * what the coins route answered, ranked by `realCoinsFirst`; three with
 * nothing typed, `limit` otherwise. Null sale coins (no read yet) list nothing.
 */
export function listedCoins(raw: string, saleCoins: readonly SocialTradeCoin[] | null, limit = SEARCH_COINS_LIMIT, answered = true): SearchCoinListing[] {
  if (saleCoins === null) return [];
  const term = normalizeSearchQuery(raw) ?? raw.trim();
  const sui = !term || "sui".includes(term) ? [SUI_LISTING] : [];
  // The route also answers SUI for a search that names it; the browser's SUI row stands for both.
  const sales = saleCoins.filter((coin) => !sui.length || coin.coin_type !== SUI_COIN_TYPE).map((coin): SearchCoinListing => ({
    key: coin.presale_id ?? walletCoinKey(coin.coin_type),
    ...searchIdentity(coin),
    coinType: coin.coin_type,
    iconUrl: coin.icon_url,
    presaleId: coin.presale_id,
    usdPrice: coin.usd_price,
    ...(coin.launch_id && { launchId: coin.launch_id }),
    ...listingMarks(coin.coin_type, coin.verified_team),
    ...(coin.post_quantum && { postQuantum: coin.post_quantum }),
    // False: a presale that has not opened yet or is over, with no market to buy in.
    ...(coin.in_presale !== false && { trade: coin }),
  }));
  // The web catalog can ship before the search service, and the service can fail. Keep exact catalog matches
  // reachable, and coins people look for here by name from their first letters, so a copy of the ticker is never the only
  // answer, and use the service's price when it has the coin. Until it has answered, the catalog names every coin of ours
  // that the service will, so a real coin stands above its copies from the first letter on.
  const type = normalizeTradeCoinQuery(raw);
  const local = catalogCoins().filter((coin) => (inCatalogAs(coin, term, answered) || coinTypeStartsWith(coin.coinType, type))
    && !(sui.length && coin.coinType === SUI_COIN_TYPE)
    && !sales.some((sale) => sale.coinType === coin.coinType),
  ).map((coin): SearchCoinListing => ({
    key: walletCoinKey(coin.coinType), coinType: coin.coinType, symbol: coin.symbol, name: coin.name,
    iconUrl: coin.logoUrl, presaleId: null, usdPrice: null,
    ...listingMarks(coin.coinType),
    trade: { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: coin.logoUrl, usd_price: null, presale_id: null },
    ...(!("poolKey" in coin) && { catalogOnly: true }),
  }));
  const listed = [...sui, ...local, ...sales];
  return realCoinsFirst(term ? inCatalogOrder(listed, term) : listed, term, rankedListing).slice(0, term ? limit : SEARCH_COINS_SUGGESTED);
}

/** Catalog coins in one order, whoever named them: a ticker that starts with the term, then the catalog's own. The rest follow as given. */
function inCatalogOrder(coins: readonly SearchCoinListing[], term: string): SearchCoinListing[] {
  const known: { coin: SearchCoinListing; starts: number; place: number }[] = [];
  const rest: SearchCoinListing[] = [];
  for (const coin of coins) {
    const listed = coreCoin(coin.coinType);
    if (listed) known.push({ coin, starts: Number(coin.symbol.toLowerCase().startsWith(term)), place: catalogCoins().indexOf(listed) });
    else rest.push(coin);
  }
  known.sort((a, b) => b.starts - a.starts || a.place - b.place);
  return [...known.map(({ coin }) => coin), ...rest];
}

/** The term is a catalog coin's ticker or name; for one people look for here by name, the start of its ticker is enough. */
function inCatalogAs(coin: ListedCoin, term: string, answered: boolean): boolean {
  const ticker = coin.symbol.toLowerCase();
  if (!answered && term !== "") return ticker.includes(term) || coinNameMatches(coin.coinType, coin.name, term);
  if (ticker === term || coin.name.toLowerCase() === term) return true;
  return term !== "" && ticker.startsWith(term) && leadsLaunches(coin);
}

/** A listed coin as `realCoinsFirst` ranks it. */
export function rankedListing(coin: Pick<SearchCoinListing, "symbol" | "name" | "coinType" | "verifiedTeam">): RankedCoin {
  return { symbol: coin.symbol, name: coin.name, coinType: coin.coinType, verified: coin.verifiedTeam };
}

function searchIdentity(coin: SocialTradeCoin) {
  const { name, symbol } = coinDisplayAlias(coin.coin_type) ?? coin;
  return { name, symbol };
}

/** What a listed coin's market is asked and matched by. */
export type ListedMarketAsk = Pick<SearchCoinListing, "coinType" | "presaleId" | "catalogOnly">;

/** One batch for off-board matches. Pre-catalog pools are exact, single-id reads. */
export function listedMarketBatches(listed: readonly ListedMarketAsk[]): string[][] {
  const ordinary = new Set<string>();
  const exact = new Set<string>();
  for (const coin of listed) {
    if (coin.catalogOnly) continue;
    const pool = indexedPoolCoin(coin.coinType);
    if (pool && "trackingStartedAtMs" in pool && !coin.presaleId) exact.add(coin.coinType);
    else ordinary.add(coin.presaleId ?? coin.coinType);
  }
  return [...(ordinary.size ? [[...ordinary].sort()] : []), ...[...exact].map(id => [id])];
}

export type SearchMarket = Partial<Pick<HomeCoin, "price_usd" | "activity" | "dex_swaps" | "past_line" | "venue">> & Pick<HomeCoin, "coin_type" | "presale_id" | "mobile_market" | "change_24h_bps" | "change_24h_from_ms">;
/** With the time its figures are from: nothing refreshes an open answer, so its move covers no more than it did then. */
export type DatedMarket = SearchMarket & Pick<HomeCoin, "launched_ms" | "lifecycle" | "venue" | "curve"> & { readonly readAtMs: number };

/** Search can show only a current, exact match. Shared Home reads can keep an
 * earlier price on a partial response, even when its timestamp is unknown. */
export function matchesListing(coin: Pick<SearchCoin, "coinType" | "presaleId">, market: SearchMarket): boolean {
  return !("retainedMarketAsOf" in market) && market.coin_type === coin.coinType && market.presale_id === coin.presaleId;
}

export function searchMarketCap(market: SearchMarket | null): string | null {
  const raw = market?.mobile_market?.market_cap_usd;
  return raw && Number(raw) > 0 ? readableUsdWhole(raw) : null;
}

/** What a listed coin's price read is asked by: its sale, or SUI's coin type. */
export const coinPriceAsk = (coin: SearchCoinListing) =>
  coin.presaleId ? ({ kind: "presale", id: coin.presaleId } as const) : ({ kind: "coin", id: coin.coinType } as const);

const usdNumber = (value: string | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

/** A move that would read `+0%` (under half a hundredth of a percent) says nothing, so the row leaves it out. */
const shownMove = (pct: number | null): number | null => (pct === null || Math.abs(pct) < 0.005 ? null : pct);

/**
 * Prefer the coins route's unit price (at most 120 s old). The matching
 * market or history supplies a fallback price and 24-hour move. Only
 * market details can supply the cap. Omit unknown figures.
 */
export function pricedCoins(coins: readonly SearchCoinListing[], prices: readonly (SearchMarket | null | undefined)[]): SearchCoin[] {
  return coins.map((coin, index) => {
    const answer = prices[index];
    const read = answer && matchesListing(coin, answer) ? answer : null;
    const marketCap = searchMarketCap(read);
    return {
      key: coin.key,
      coinType: coin.coinType,
      name: coin.name,
      symbol: coin.symbol,
      iconUrl: coin.iconUrl,
      presaleId: coin.presaleId,
      ...(marketCap && { marketCap }),
      price: usdNumber(coin.usdPrice) ?? usdNumber(read?.price_usd),
      changePct: shownMove(bpsToPct(read ? ownDayBps(read) : null)),
      ...(coin.launchId && { launchId: coin.launchId }),
      ...(coin.verifiedTeam && { verifiedTeam: true }),
      ...(coin.postQuantum && { postQuantum: coin.postQuantum }),
    };
  });
}

/** One row of the sheet, in order: what the keyboard highlight walks. */
export type SearchRow =
  | Readonly<{ kind: "recent"; key: string; term: string }>
  | Readonly<{ kind: "coin"; key: string; coin: SearchCoin; href: string | null }>
  | Readonly<{ kind: "presale"; key: string; presale: SocialSearchPresale; pick: string }>
  | Readonly<{ kind: "person"; key: string; person: SocialPresalePerson; pick: string }>
  | Readonly<{ kind: "wallet"; key: string; address: string }>;

/** The whole Sui address the term is, lowercase, or null: a pasted address opens that wallet's profile. */
export function searchedAddress(raw: string): string | null {
  const value = raw.trim();
  return isWholeSuiAddressInput(value) && isSuiAddress(value.toLowerCase()) ? value.toLowerCase() : null;
}

export type SearchGroup = Readonly<{ id: "recent" | "coins" | "presales" | "people"; title: string; rows: readonly SearchRow[] }>;

/**
 * The sheet's groups for the typed text `raw` and the answer for it (null
 * while none has arrived): Recent only while nothing is typed, then Coins
 * (`pricedCoins`, OA-41), Presales and People (the viewer left out, at most
 * five each). A pasted address leads People: it opens that wallet's profile, which is the owner's
 * profile when a public account names it. A presale remembers its name, a person its callsign (the
 * prototype's `data-pick`); a coin is not remembered (the gate's `cview`).
 */
export function searchGroups(
  raw: string,
  answer: SocialSearchResponse | null,
  recents: readonly string[],
  viewerCallsign: string | null,
  coins: readonly SearchCoin[] = [],
): SearchGroup[] {
  const groups: SearchGroup[] = [];
  if (raw.trim() === "" && recents.length) {
    groups.push({ id: "recent", title: "Recent", rows: recents.map((term) => ({ kind: "recent", key: `recent:${term}`, term })) });
  }
  if (coins.length) {
    groups.push({ id: "coins", title: "Coins", rows: coins.map((coin) => ({ kind: "coin", key: `coin:${coin.key}`, coin, href: searchCoinHref(coin) })) });
  }
  const address = searchedAddress(raw);
  const wallet: SearchRow[] = address ? [{ kind: "wallet", key: `wallet:${address}`, address }] : [];
  if (!answer) {
    if (wallet.length) groups.push({ id: "people", title: "People", rows: wallet });
    return groups;
  }
  // Coin results already link to their presale and can show its market figures.
  const coinPresaleIds = new Set(coins.map((coin) => coin.presaleId));
  // With nothing typed the list suggests what can still be bought, so a cancelled sale is left out;
  // a typed term still finds it (its contributors look it up to get their refund).
  const typed = raw.trim() !== "";
  const presales = answer.presales.filter((presale) => !coinPresaleIds.has(presale.presale_id) && (typed || presale.phase !== "cancelled"));
  if (presales.length) {
    groups.push({
      id: "presales",
      title: "Presales",
      rows: presales.map((presale) => ({ kind: "presale", key: `presale:${presale.presale_id}`, presale, pick: presale.name })),
    });
  }
  const people = peopleForViewer(answer.people, viewerCallsign);
  if (people.length || wallet.length) {
    groups.push({
      id: "people",
      title: "People",
      rows: [...wallet, ...people.map((person): SearchRow => ({ kind: "person", key: `person:${person.callsign}`, person, pick: person.callsign }))],
    });
  }
  return groups;
}

/** Whether a typed term found nothing at all (the sheet's "No coins, presales or people match …"; never when a coin matched). */
export function noMatches(raw: string, answer: SocialSearchResponse | null, groups: readonly SearchGroup[]): boolean {
  return raw.trim() !== "" && answer !== null && !groups.some((group) => group.id !== "recent" && group.rows.length);
}

/**
 * Whether a typed term matched presales or people but no coin (WS-4): the
 * sheet then says so above the other groups, so an empty coin list is not
 * mistaken for a coin search that never ran. Only once the coins read is in.
 */
export function noCoinMatches(raw: string, coinsRead: boolean, groups: readonly SearchGroup[]): boolean {
  return raw.trim() !== "" && coinsRead && searchedAddress(raw) === null
    && !groups.some((group) => group.id === "coins")
    && groups.some((group) => group.id !== "recent" && group.rows.length > 0);
}

/** The no-coin line, with the term printed as the no-match line prints it. */
export function noCoinMatchText(raw: string): string {
  return `No coins match “${raw.trim().toLowerCase()}”.`;
}

/** The no-match line, with the term as the prototype prints it (trimmed, lowercase). */
export function noMatchText(raw: string): string {
  return `No coins, presales or people match “${raw.trim().toLowerCase()}”.`;
}

export function searchEmptyTitle(raw: string, answer: SocialSearchResponse | null, groups: readonly SearchGroup[], coinOnly: boolean): string | null {
  if (coinOnly) return groups.length === 0 ? "No coin matches this address" : null;
  // Text too long to ask for has no answer to wait for.
  const unasked = answer === null && raw.trim() !== "" && groups.length === 0;
  return unasked || noMatches(raw, answer, groups) ? noMatchText(raw) : null;
}

/** ArrowDown and ArrowUp move the highlight and wrap; with no rows there is none. */
export function moveHighlight(index: number, key: "ArrowDown" | "ArrowUp", count: number): number {
  if (count === 0) return 0;
  return (index + (key === "ArrowDown" ? 1 : -1) + count) % count;
}

/** Where a picked row goes. */
export function searchHref(row: Extract<SearchRow, { kind: "presale" | "person" | "wallet" }>): string {
  if (row.kind === "wallet") return walletPagePath(row.address);
  return row.kind === "presale" ? presalePath(row.presale.presale_id) : `/@${row.person.callsign}`;
}

export function searchCoinHref(coin: Pick<SearchCoin, "coinType" | "presaleId" | "launchId">): string | null {
  if (coin.presaleId) return presalePath(coin.presaleId);
  // A catalog coin has a page with or without a market here. Leaving its row out would list only the copies of its ticker.
  if (coin.coinType && coreCoin(coin.coinType)) return coinPagePath(coin.coinType);
  return coin.launchId ? coinPagePath(coin.coinType ?? coin.launchId) : null;
}
