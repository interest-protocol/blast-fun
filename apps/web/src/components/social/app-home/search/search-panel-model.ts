import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { realCoinsFirst } from "@blast/core/modules/social/trades/search-order.ts";
import { ago, shortAddress } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";
import { coinTypeStartsWith, normalizeTradeCoinQuery } from "@blast/core/web/contracts/trades.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import type { SocialPresalePerson } from "@blast/core/modules/social/contracts/presales.ts";

import { hotStart, RECENT_GROUP } from "#web/components/blast-ui/blocks/home/search/search-topics.ts";
import type { HotCoinCard, SearchPanelGroup, SearchPanelRow, SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { verifiedText } from "#web/components/blast-ui/verified-text.ts";
import type { PostView } from "../../post/post-model.ts";
import { exactCoinSearchTerm } from "../../search/search-client.ts";
import { matchesListing, rankedListing, searchCoinHref, searchedAddress, searchMarketCap, type DatedMarket, type SearchCoin, type SearchCoinListing } from "../../search/search-model.ts";
import { movePeriod, shorterPeriod } from "#web/lib/home-window.ts";
import { ownDayBps } from "../../coin-home/live-market.ts";
import { isTradeCoin } from "../../coins/swap-model.ts";
import { homeBuyRoute, tradeCoinOf } from "../../coin-home/home-model.ts";
import { changeView, openingKind, type HomeCoinView } from "../home-coin-view.ts";

/**
 * Home's search panel, as the board (V60) builds it: with nothing typed, the Hot strip (the day's
 * Trending), Recent (picked rows), People and Posts; with a term, Coins, People and Posts. All shows 4
 * coins and 3 of the rest, one topic up to 8. Empty groups drop out. Pure, so each rule is tested
 * without a DOM.
 */

/** The term as matched: trimmed, lower case, a leading `$` or `@` dropped. */
export function searchTerm(raw: string): string {
  return raw.trim().toLowerCase().replace(/^[$@]/, "");
}

/** What the coins read asks for: a whole coin type as written (the exact lookup matches its case), else the term. */
export function coinSearchQuery(raw: string): string {
  return exactCoinSearchTerm(raw) ?? searchTerm(raw);
}

const has = (text: string | null | undefined, term: string) => (text ?? "").toLowerCase().includes(term);

/** One of Home's coins, with what its Buy needs. */
export type SearchHomeCoin = HomeCoinView & Readonly<{ trade?: SocialTradeCoin }>;

export function searchHomeCoin(view: HomeCoinView, row: AppHomeCoin, nowMs: number): SearchHomeCoin {
  const home = row as unknown as HomeCoin;
  const route = homeBuyRoute(home, nowMs);
  return route ? { ...view, trade: tradeCoinOf(home, route) } : view;
}

/** Home's coins whose ticker or name holds the term (or whose type starts with a typed `0x…` of 4+), ticker-prefix first. */
export function homeCoinMatches(coins: readonly SearchHomeCoin[], term: string): SearchHomeCoin[] {
  const seen = new Set<string>();
  const unique = coins.filter((coin) => !seen.has(coin.address) && seen.add(coin.address));
  if (!term) return unique;
  const type = normalizeTradeCoinQuery(term);
  const hit = unique.filter((coin) => has(coin.symbol, term) || has(coin.name, term)
    || coinTypeStartsWith(coin.address, type));
  const lead = (coin: SearchHomeCoin) => (coin.symbol.toLowerCase().startsWith(term) ? 0 : 1);
  return hit.sort((a, b) => lead(a) - lead(b));
}

/** A matching coin: drawn from Home's live figures when Home has it, else from what the coins route found. */
export type CoinMatch = Readonly<{ home: SearchHomeCoin }> | Readonly<{ found: SearchCoinListing; href: string }>;

/**
 * One list of the coins that match, real ones first (`realCoinsFirst`). The coins route's order stands, by 24-hour
 * volume, and Home's own matches it did not name follow. A found coin with no page is left out.
 */
export function coinMatches(coins: readonly SearchHomeCoin[], found: readonly SearchCoinListing[], coinQuery: string, answered = true): CoinMatch[] {
  const term = coinQuery.toLowerCase();
  // A whole coin type names one coin, in its own letter case. `…::qsui::QSU` is a whole type too: once the service
  // answered that it names none, it is text. Until then a coin that only starts with it must not be one press away.
  const namedOnHome = coins.filter((coin) => coin.address === coinQuery);
  const namedFound = found.filter((listing) => listing.coinType === coinQuery);
  const unanswered = !answered && exactCoinSearchTerm(coinQuery) !== null;
  const whole = unanswered || namedOnHome.length > 0 || namedFound.length > 0;
  const homeMatches = whole ? namedOnHome : homeCoinMatches(coins, term);
  const onHome = new Map(coins.map((coin) => [coin.address, coin]));
  const matches = new Map<string, CoinMatch>();
  for (const listing of whole ? namedFound : found) {
    const home = onHome.get(listing.coinType);
    const href = searchCoinHref(listing);
    if (home) matches.set(listing.coinType, { home: withMarks(home, listing) });
    else if (href) matches.set(listing.coinType, { found: listing, href });
  }
  for (const coin of homeMatches) {
    if (!matches.has(coin.address)) matches.set(coin.address, { home: withMarks(coin) });
  }
  return realCoinsFirst([...matches.values()], term, rankedOf);
}

const rankedOf = (match: CoinMatch) => rankedListing("found" in match ? match.found : homeListing(match.home));
const coinOf = (match: CoinMatch) => ("home" in match ? match.home.address : match.found.coinType);

/**
 * The coins on screen for one term: each stays where it first stood, and what the answer or a live change of Home
 * brings comes below, so a tap never lands on a row that has just moved in. The best `limit` always show; past twice
 * that, the last of the others leave, and what comes for them takes their places.
 */
export function standingCoins(standing: readonly CoinMatch[], ranked: readonly CoinMatch[], limit: number, term: string): CoinMatch[] {
  const now = new Map(ranked.map((match) => [coinOf(match), match]));
  const best = new Set(ranked.slice(0, limit).map(coinOf));
  const placed = new Set(standing.map(coinOf));
  const others = [...placed].filter((coin) => !best.has(coin)).slice(0, 2 * limit - best.size);
  const kept = new Set([...best, ...others]);
  const coming = ranked.slice(0, limit).filter((match) => !placed.has(coinOf(match))).values();
  const inPlace = standing.flatMap((match) => kept.has(coinOf(match)) ? now.get(coinOf(match)) ?? offHome(match) : coming.next().value ?? []);
  return realTickerFirst([...inPlace, ...coming], term);
}

/** Whether two lists hold the same coins in the same places. */
export function sameCoins(a: readonly CoinMatch[], b: readonly CoinMatch[]): boolean {
  return a.length === b.length && a.every((match, at) => coinOf(match) === coinOf(b[at]!));
}

/**
 * The one move among rows on screen: the coins whose ticker is the typed word share their places anew, real ones first.
 * A tap meant for a copy then opens the coin it copies.
 */
function realTickerFirst(matches: readonly CoinMatch[], term: string): CoinMatch[] {
  const named = (match: CoinMatch) => ("home" in match ? match.home : match.found).symbol.toLowerCase() === term;
  const inOrder = realCoinsFirst(matches.filter(named), term, rankedOf).values();
  return matches.map((match) => named(match) ? inOrder.next().value! : match);
}

/** A coin that Home stopped listing: its figures are then read as a found coin's are. */
function offHome(match: CoinMatch): CoinMatch {
  if (!("home" in match)) return match;
  const { verified, postQuantum, href } = match.home;
  return { found: { ...pickedListing(homeCoinRow(match.home))!, verifiedTeam: verified, ...(postQuantum && { postQuantum }) }, href };
}

/**
 * Enter was pressed on the first coin before the answer, and the answer names the typed ticker better: the coin itself
 * instead of one that only holds the letters, or a checked one instead of a copy. The trader then picks between them.
 */
export function namesTickerBetter(coins: readonly SearchPanelRow[], pressed: SearchPanelRow, term: string): boolean {
  const fit = (row: SearchPanelRow) => (row.sub.toLowerCase() === term ? 2 : 0) + (row.verified || row.verifiedCommunity ? 1 : 0);
  return coins.some((row) => fit(row) >= 2 && fit(row) > fit(pressed));
}

/** Some Home rows do not know the coin's marks: the search service does. */
function withMarks(coin: SearchHomeCoin, listing?: SearchCoinListing): SearchHomeCoin {
  const postQuantum = listing?.postQuantum ?? coin.postQuantum;
  return {
    ...coin,
    ...coinMarks(coin.address, coin.verified || listing?.verifiedTeam),
    ...(postQuantum && { postQuantum }),
    ...(listing?.trade && { trade: listing.trade }),
  };
}

const homeListing = (coin: SearchHomeCoin) => ({ symbol: coin.symbol, name: coin.name, coinType: coin.address, verifiedTeam: coin.verified });

export function homeCoinRow(coin: SearchHomeCoin): SearchPanelRow {
  const value = coin.marketCap;
  return {
    key: `c:${coin.address}`,
    ...coinMarks(coin.address, coin.verified),
    ...(coin.postQuantum && { postQuantum: coin.postQuantum }),
    href: coin.href,
    face: { kind: "coin", symbol: coin.symbol, src: coin.logo, toneKey: coin.address },
    kind: coin.kind,
    name: coin.name,
    sub: coin.symbol,
    label: [coin.name, coin.symbol, value ? `market cap ${value}` : null, coin.change ? `${coin.change.text} over ${coin.changePeriod}` : null].filter(Boolean).join(", "),
    ...(value || coin.change ? { figures: { value: value ?? "", change: coin.change } } : {}),
    ...(coin.trade && { trade: coin.trade }),
  };
}

/** How many cards the Hot strip holds: what fits a scan without becoming a list. */
export const HOT_COINS_MAX = 8;

/**
 * The Hot strip's cards: Home's coins in the order Home ranks them, each with the line and
 * figures its row already carries.
 */
export function hotCoinCards(coins: readonly SearchHomeCoin[], limit: number = HOT_COINS_MAX): HotCoinCard[] {
  const seen = new Set<string>();
  return coins
    .filter((coin) => !seen.has(coin.address) && seen.add(coin.address))
    .slice(0, limit)
    .map((coin) => ({
      key: `c:${coin.address}`,
      href: coin.href,
      name: coin.name,
      symbol: coin.symbol,
      logo: coin.logo,
      toneKey: coin.address,
      kind: coin.kind,
      verified: coin.verified || !!coin.verifiedCommunity,
      ...(coin.postQuantum && { postQuantum: coin.postQuantum }),
      spark: coin.spark,
      sparkTrend: coin.sparkTrend,
      value: coin.marketCap,
      change: coin.change,
      ...(coin.trade && { trade: coin.trade }),
      label: [
        coin.name,
        coin.symbol,
        verifiedText(coin),
        coin.postQuantum ? "Post-quantum publishing" : null,
        coin.marketCap ? `market cap ${coin.marketCap}` : null,
        // The move is only meaningful with the window it covers, which Home lets the trader choose.
        coin.change ? `${coin.change.text} over ${coin.changePeriod}` : null,
      ].filter(Boolean).join(", "),
    }));
}

/**
 * Where the Hot strip shows. With a term typed the results are the answer, and on People or Posts a
 * coin card belongs to neither.
 */
export function showsHot(term: string, topic: SearchTopic): boolean {
  return term === "" && (topic === "all" || topic === "coins");
}

/** A found coin's market cap, and its move with what it covers when that is less than a day. */
export function listedFigures(market: DatedMarket | null) {
  const move = changeView(market ? ownDayBps(market) : null);
  const period = market ? shorterPeriod(market, "24h", market.readAtMs) : undefined;
  return { cap: searchMarketCap(market), change: move && { ...move, ...(period && { period }) } };
}

/** Match by immutable identifiers. A unit price never fills the market cap column. */
export function listedCoinRow(coin: SearchCoin | SearchCoinListing, href: string, market?: DatedMarket): SearchPanelRow {
  const match = market && matchesListing(coin, market) ? market : null;
  const { cap, change } = listedFigures(match);
  const type = coin.coinType ?? coin.key;
  return {
    key: `c:${type}`,
    ...coinMarks(type, coin.verifiedTeam),
    ...(coin.postQuantum && { postQuantum: coin.postQuantum }),
    href,
    face: { kind: "coin", symbol: coin.symbol, src: coin.iconUrl, toneKey: type },
    ...(match && { kind: openingKind(match) }),
    name: coin.name,
    sub: coin.symbol,
    label: [coin.name, coin.symbol, cap ? `market cap ${cap}` : null, match && change ? `${change.text} over ${movePeriod(match, "24h", match.readAtMs)}` : null].filter(Boolean).join(", "),
    ...(cap || change ? { figures: { value: cap ?? "", change } } : {}),
    ...("trade" in coin && coin.trade && { trade: coin.trade }),
  };
}

export function personRow(person: Pick<SocialPresalePerson, "callsign" | "display_name" | "avatar_url">): SearchPanelRow {
  const name = person.display_name?.trim() || person.callsign;
  return {
    key: `p:${person.callsign}`,
    href: profilePath(person.callsign),
    face: { kind: "person", name, src: person.avatar_url, toneKey: person.callsign },
    name,
    sub: `@${person.callsign}`,
    label: `${name}, @${person.callsign}`,
  };
}

const VERB = { buy: "Bought", sell: "Sold", call: "Called", blast: "Blasted", claim: "Claimed" } as const;

/** A post's line: what happened ("Bought 12M $STONE", "Called $AUG") or a news headline. */
export function postTitle(post: PostView): string {
  const body = post.body;
  if (body.kind === "news") return body.headline;
  return [VERB[body.chip], body.amount, body.presale ? `$${body.presale.symbol}` : null].filter(Boolean).join(" ");
}

function postWho(post: PostView): string {
  const header = post.header;
  return header.kind === "account" ? header.name : header.kind === "presale" ? header.presale.name : header.short;
}

/** A post someone wrote a thesis on. */
export type ThesisView = PostView & Readonly<{ why: string }>;

export function postRow(post: ThesisView, nowMs: number): SearchPanelRow {
  const who = postWho(post);
  const title = postTitle(post);
  const when = ago(post.occurredAtMs, nowMs);
  const lead = post.lead;
  const face: SearchPanelRow["face"] = lead.kind === "account"
    ? { kind: "person", name: lead.name || lead.callsign, src: lead.avatarUrl, toneKey: lead.callsign }
    : lead.kind === "presale"
      ? { kind: "coin", symbol: lead.presale.symbol, src: lead.presale.icon_url, toneKey: lead.presale.coin_type ?? lead.presale.presale_id }
      : { kind: "person", name: lead.short, toneKey: lead.short };
  return { key: `q:${post.entryId}`, href: postPath(post.entryId), face, name: who, sub: title, text: post.why, ago: when, label: `Thesis by ${who}, ${title}: ${post.why}, ${when}` };
}

/** Written theses whose author, line, coin or words hold the term. A trade with no words is not a thesis. */
export function postMatches(posts: readonly PostView[], term: string): ThesisView[] {
  return posts.filter((post): post is ThesisView => {
    if (!post.why?.trim()) return false;
    if (!term) return true;
    const presale = post.body.kind === "action" ? post.body.presale : null;
    return has(postWho(post), term) || has(postTitle(post), term) || has(presale?.name, term) || has(presale?.symbol, term) || has(post.why, term);
  });
}

export type PanelInput = Readonly<{
  raw: string;
  topic: SearchTopic;
  recents: readonly SearchPanelRow[];
  coins: readonly SearchPanelRow[];
  people: readonly SearchPanelRow[];
  posts: readonly SearchPanelRow[];
  /** The coins and people the term asks for are read, or could not be. */
  answered: boolean;
}>;

/** Match the original input before searchTerm strips a leading @ or $. Wallets stay out of saved picks. */
function withWallet(raw: string, people: readonly SearchPanelRow[]): readonly SearchPanelRow[] {
  const address = searchedAddress(raw);
  if (!address) return people;
  const name = shortAddress(address);
  return [{
    key: `w:${address}`,
    href: walletPagePath(address),
    prefetch: true,
    face: { kind: "person", name, toneKey: address },
    name,
    sub: "Wallet profile",
    label: `Wallet profile, ${address}`,
  }, ...people];
}

/** How many coins a topic lists. */
export function coinRowLimit(topic: SearchTopic): number {
  return topic === "all" ? 4 : 8;
}

/** The picked rows a topic shows. */
export function recentRows(picks: readonly SearchPanelRow[], topic: SearchTopic): SearchPanelRow[] {
  return topic === "all" || topic === "coins" ? picks.slice(0, 3) : [];
}

/**
 * The groups in the board's order and sizes. Coins answer a term; with none typed the Hot strip shows them. In All,
 * people and theses wait for the answer: whatever stood there before it would be pushed away from under a finger. A
 * pasted address is known at once, so its wallet stands first and the coins that come in later go below it.
 */
export function panelGroups({ raw, topic, recents, coins, people, posts, answered }: PanelInput): SearchPanelGroup[] {
  const term = searchTerm(raw);
  const all = topic === "all";
  const limit = coinRowLimit(topic);
  const groups: SearchPanelGroup[] = [];
  if (!term) groups.push({ id: RECENT_GROUP, title: "Recent", rows: recentRows(recents, topic) });
  const below = answered || !all;
  const coinGroup = { id: "coins", title: "Coins", rows: term && (all || topic === "coins") ? coins : [] };
  const peopleGroup = { id: "people", title: "People", rows: all || topic === "people" ? withWallet(raw, below ? people : []).slice(0, all ? 3 : limit) : [] };
  groups.push(...(searchedAddress(raw) ? [peopleGroup, coinGroup] : [coinGroup, peopleGroup]));
  if (below && (all || topic === "posts")) groups.push({ id: "posts", title: "Theses", rows: posts.slice(0, all ? 3 : limit) });
  return groups.filter((group) => group.rows.length);
}

/**
 * Each option's id ("group/key"), in the order the highlight walks them: Recent, the Hot cards
 * where they show, then the other rows. A coin can sit under Hot and Recent at once, so the group
 * is part of the id.
 */
export function panelRowIds(groups: readonly SearchPanelGroup[], hot: readonly HotCoinCard[] = []): string[] {
  const rows = groups.flatMap((group) => group.rows.map((row) => `${group.id}/${row.key}`));
  return rows.toSpliced(hotStart(groups), 0, ...hot.map((coin) => `${HOT_GROUP}/${coin.key}`));
}

/** The group id the Hot cards are numbered under. */
export const HOT_GROUP = "hot";

/** Alt+1..4 picks All, Coins, People, Posts (read from `code`, so a Mac's Option symbols count); null for any other key. */
export function topicKey(event: Readonly<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; code: string }>): SearchTopic | null {
  if (!event.altKey || event.ctrlKey || event.metaKey) return null;
  const match = /^Digit([1-4])$/.exec(event.code);
  return match ? (["all", "coins", "people", "posts"] as const)[Number(match[1]) - 1]! : null;
}

/**
 * The picked coins, newest first. A person is never kept: they can go private later, and this device can change hands.
 * Older versions kept people too.
 */
export const PICKS_KEY = "blast.srRecent";
export const PICKS_MAX = 5;

type PickStorage = Pick<Storage, "getItem" | "setItem">;

function isRow(value: unknown): value is SearchPanelRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  const face = row.face as Record<string, unknown> | undefined;
  return typeof row.key === "string" && row.key.startsWith("c:") && typeof row.href === "string" && row.href.startsWith("/")
    && typeof row.name === "string" && typeof row.sub === "string" && typeof row.label === "string"
    && typeof face === "object" && face !== null && face.kind === "coin";
}

/** A kept coin's Buy stands only when it reads whole and names that coin. */
function keptTrade({ trade, ...row }: SearchPanelRow): SearchPanelRow {
  return isTradeCoin(trade) && row.key === `c:${trade.coin_type}` ? { ...row, trade } : row;
}

/** The picks kept on this device. Anything else found there is dropped, from the device too. */
export function readPicks(storage: PickStorage | null): SearchPanelRow[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(PICKS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const picks = parsed.filter(isRow);
    if (picks.length < parsed.length) storage?.setItem(PICKS_KEY, JSON.stringify(picks));
    return picks.slice(0, PICKS_MAX).map(keptTrade);
  } catch {
    return [];
  }
}

/** Puts `row` first (once) and keeps five. Figures are not kept: they are read live. */
export function rememberPick(storage: PickStorage | null, picks: readonly SearchPanelRow[], row: SearchPanelRow): SearchPanelRow[] {
  if (!row.key.startsWith("c:")) return [...picks];
  const kept: SearchPanelRow = { key: row.key, href: row.href, face: row.face, name: row.name, sub: row.sub, label: `${row.name}, ${row.sub}`,
    // The one stage that never changes.
    ...(row.kind === "graduated" && { kind: row.kind }),
    ...(row.trade && { trade: { ...row.trade, usd_price: null } }) };
  const next = [kept, ...picks.filter((pick) => pick.key !== row.key)].slice(0, PICKS_MAX);
  try {
    storage?.setItem(PICKS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the pick lasts this visit only.
  }
  return next;
}

const SALE_PAGE = presalePath("");

/**
 * A picked coin as the coins route lists one, so its figures are read and matched the same way. A pick does not say
 * whether only our catalog knew the coin, so its market is always asked for.
 */
export function pickedListing(pick: SearchPanelRow): SearchCoinListing | null {
  if (pick.face.kind !== "coin") return null;
  const coinType = pick.key.slice(2);
  return {
    key: coinType, coinType, name: pick.name, symbol: pick.sub, iconUrl: pick.face.src ?? null, usdPrice: null,
    // A sale coin's page is its sale's, and its market is read by that id.
    presaleId: pick.href.startsWith(SALE_PAGE) ? pick.href.slice(SALE_PAGE.length) : null,
    ...(pick.trade && { trade: pick.trade }),
  };
}

/** Recent rows with a coin's live figures: Home's when it shows the coin, else from the market read. */
export function livePicks(
  picks: readonly SearchPanelRow[],
  homeRows: readonly SearchPanelRow[],
  marketFor: (coin: SearchCoinListing) => DatedMarket | undefined,
): SearchPanelRow[] {
  const live = new Map(homeRows.map((row) => [row.key, row]));
  return picks.map((pick) => {
    const onHome = live.get(pick.key);
    if (onHome) return onHome;
    const listing = pickedListing(pick);
    if (listing) return { ...listedCoinRow(listing, pick.href, marketFor(listing)), ...(pick.kind && { kind: pick.kind }) };
    return { ...pick, verified: false, verifiedCommunity: false, postQuantum: undefined };
  });
}
