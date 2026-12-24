/*
 * The Posts tab's view model: a feed item as the board's post card shows it (`PostView`), the
 * desktop rail's rows, and the sort. Pure, so every variant is tested without a DOM. The words and
 * figures come from the canonical post model (`post/post-model.ts`); live coin figures come in
 * from Home's own read of the coin, when Home has one.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { countWords, lineDollars, localDays, NO_VALUE, sumDollars } from "@blast/core/web/format.ts";
import { isPinnablePresale } from "@blast/core/web/contracts/presales.ts";
import type { FeedItem, FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import type { Standouts } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { isCoinCard, type PostAuthor, type PostCoin, type PostHeadKind, type PostRun, type PostTrade, type PostView } from "#web/components/blast-ui/blocks/home/posts/post.ts";

import { walletPagePath } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { followingColumn, homeRow } from "../app-home-following";
import { statKey } from "../app-home-live";
import { liveFigures } from "../app-home-model";
import { homeCoinKey } from "../../coin-home/home-model";
import { windowTrades } from "../home-coin-view";
import { presaleHref } from "../../feed-ui/shell-bridge-model";
import { ago, decimal, multiple, px, transactionDigest } from "../../post/post-format";
import { itemDollars, postView as canonicalPost, rocketCount, type PostView as CanonicalPost } from "../../post/post-model";

/** A coin's figures from Home's live read, and its one-tap buy when it has one. */
export type LiveCoin = Readonly<{
  marketCap: string | null;
  price: string | null;
  change: Move | null;
  spark: readonly number[] | null;
  /** The curve's fill, 0–100, while it fills. */
  curve: number | null;
  tick?: number;
  /** Figures at the top of the coins on screen: pink. */
  standout?: Standouts | undefined;
  /** Null: nothing to buy now (trading off, sale closed, or a pay coin other than SUI or USDC). */
  buy: PostView["quickBuy"];
  sell?: PostView["quickSell"];
}>;

/** What a post shows beyond its feed item: the viewer, the clock, the presses and Home's live coins. */
export type PostContext = Readonly<{
  viewerCallsign: string | null;
  nowMs: number;
  open: string | null;
  shared: string | null;
  /** Whether the post's public count includes the viewer's rocket, and whether they have one now (undefined while unknown). */
  rocket: (entryId: string, publicCount: number) => Readonly<{ atRead: boolean; now: boolean | undefined }>;
  /** Home's live figures for a sale's coin; undefined when Home has no read of it. */
  live: (sale: FeedItemPresale) => LiveCoin | undefined;
  /** Entries that arrived with the new-posts pill. */
  fresh: ReadonlySet<string>;
}>;

/** A post on the tab, with what the rail and the sort read from it. */
export type HomePost = Readonly<{
  view: PostView;
  atMs: number;
  /** The sale its coin is, for the rail's "Talked about"; null without a coin. */
  presaleId: string | null;
  /** A person's buy or sell without a written post: a run of them is one card. */
  trade: PostTrade | null;
  /** A call's multiple since the call (1.0 = flat); null on any other post. */
  callMultiple: number | null;
  /** A call's entry price as said ("$0.0012"); null without one. */
  callFrom: string | null;
}>;

/** The feed's rows the tab shows: a pinned sale only while it may still be pinned (as `FeedList`). */
export function shownItems(items: readonly FeedItem[], nowMs: number): readonly FeedItem[] {
  return items.filter((item) => !item.pinned || (item.presale !== null && isPinnablePresale(item.presale, nowMs)))
    .sort((a, b) => b.occurred_at_ms - a.occurred_at_ms);
}

/** The newest time among unpinned rows (a pin can be old): what `/feed/new?since=` counts from. */
export function newestAt(items: readonly FeedItem[]): number | null {
  let newest: number | null = null;
  for (const item of items) if (!item.pinned && (newest === null || item.occurred_at_ms > newest)) newest = item.occurred_at_ms;
  return newest;
}

function authorOf(post: CanonicalPost): PostAuthor {
  const { header, lead } = post;
  if (header.kind === "account") {
    return {
      kind: "person", name: header.name, handle: `@${header.callsign}`, verified: header.verified,
      avatar: lead.kind === "account" ? lead.avatarUrl : null, toneKey: header.callsign,
    };
  }
  if (header.kind === "presale") {
    const sale = header.presale;
    return { kind: "team", name: sale.name, handle: null, verified: sale.verified_team === true, logo: sale.icon_url || null, symbol: sale.symbol, toneKey: coinKey(sale) };
  }
  return { kind: "person", name: header.short, handle: null, verified: false, avatar: null, toneKey: header.address };
}

const TRADE_SIDES: Readonly<Record<string, PostTrade["side"]>> = { trade_buy: "buy", trade_sell: "sell" };

/** A buy or sell without words, as the trades window lists it; null for any other post. */
function tradeOf(item: FeedItem, post: CanonicalPost, who: PostAuthor): PostTrade | null {
  const side = TRADE_SIDES[item.kind];
  const { header, body } = post;
  if (!side || item.why || item.pinned || item.call || who.kind !== "person" || header.kind === "presale") return null;
  return {
    id: item.entry_id, side, who, href: header.kind === "account" ? header.path : walletPagePath(header.address),
    amount: body.kind === "action" ? body.amount : null, usd: itemDollars(item), at: item.occurred_at_ms, digest: transactionDigest(item.digest),
  };
}

/** The coin's art and tint key: its type, so two coins with one ticker differ. */
function coinKey(sale: FeedItemPresale): string {
  return sale.coin_type ?? sale.presale_id;
}

/** The headline and its colour, from the post's action: a buy green, a sell red, a call pink, news plain. */
function headOf(post: CanonicalPost, sale: FeedItemPresale | null, callFrom: string | null): Readonly<{ head: string | null; kind: PostHeadKind }> {
  const body = post.body;
  if (body.kind === "news") return { head: body.headline, kind: "" };
  const amount = body.amount ?? (sale ? `$${sale.symbol}` : null);
  switch (body.chip) {
    case "buy": return { head: amount ? `Bought ${amount}` : "Bought", kind: "up" };
    case "sell": return { head: amount ? `Sold ${amount}` : "Sold", kind: "down" };
    case "call": return { head: callFrom ? `Called at ${callFrom}` : "Called it", kind: "call" };
    case "blast": return { head: amount ? `Blasted ${amount}` : "Blasted in", kind: "up" };
    case "claim": return { head: claimHead(body.tail === "refund", body.amount, amount), kind: "" };
  }
}

/** A cancelled sale gives the money back: nothing was claimed. */
function claimHead(refund: boolean, paid: string | null, amount: string | null): string {
  if (refund && paid) return `Got ${paid} back`;
  return amount ? `Claimed ${amount}` : "Claimed";
}

/**
 * The coin when Home has no live read of it: no figure. The read carries a price but no supply, so
 * no market cap, and a bare price on a post is a run of zeros nobody can say (Jose, 2026-12-08:
 * show only what is easy to read and important). The coin's name and link still lead to it, and a
 * sale's bar stands from the first frame: added with Home's read, it would push the posts under it down.
 */
function readCoin(sale: FeedItemPresale, nowMs: number): Omit<LiveCoin, "buy"> {
  return { marketCap: null, price: null, change: null, spark: null, curve: saleFill(sale, nowMs) };
}

type Raise = Pick<FeedItemPresale, "lifecycle" | "start_ms" | "end_ms" | "raised" | "raise_target">;

/**
 * How full a raising sale is, in whole percent, rounded down; null for any other. The board's rule (`raisingSales`), so
 * its answer adds or takes no bar.
 */
export function saleFill({ lifecycle, start_ms, end_ms, raised, raise_target }: Raise, nowMs: number): number | null {
  const [paid, target] = [BigInt(raised), BigInt(raise_target)];
  const raising = lifecycle === "funded" || (lifecycle === "open" && start_ms <= nowMs && (nowMs < end_ms || paid >= target));
  if (!raising || target === 0n) return null;
  return paid >= target ? 100 : Number((paid * 100n) / target);
}

function coinOf(sale: FeedItemPresale, live: LiveCoin | undefined, nowMs: number): PostCoin {
  const figures: Omit<LiveCoin, "buy"> = live ? { marketCap: live.marketCap, price: live.price, change: live.change, spark: live.spark, curve: live.curve, ...(live.tick === undefined ? {} : { tick: live.tick }), ...(live.standout ? { standout: live.standout } : {}) } : readCoin(sale, nowMs);
  return {
    symbol: sale.symbol,
    name: sale.name,
    logo: sale.icon_url || null,
    toneKey: coinKey(sale),
    href: presaleHref(sale.presale_id),
    ...figures,
  };
}

/** A feed item as the Posts tab's card; null for an item the canonical post model does not show. */
export function homePost(item: FeedItem, ctx: PostContext): HomePost | null {
  const post = canonicalPost(item, ctx.viewerCallsign);
  if (!post) return null;
  const sale = item.presale;
  const callEntry = post.call ? decimal(sale?.market?.presale_price_usd) : null;
  const callFrom = callEntry === null ? null : px(callEntry);
  const callResult = post.call ? callMultiple(sale) : null;
  const { head, kind } = headOf(post, sale, callFrom);
  const author = authorOf(post);
  const live = sale ? ctx.live(sale) : undefined;
  const text = post.why ?? (post.body.kind === "news" ? post.body.sub : null);
  const mine = ctx.rocket(item.entry_id, post.rockets);
  const pressed = mine.now ?? mine.atRead;
  const id = item.entry_id;
  return {
    view: {
      id,
      author,
      ago: ago(item.occurred_at_ms, ctx.nowMs),
      head,
      headKind: kind,
      multiple: callResult === null ? null : multiple(callResult),
      text,
      coin: sale ? coinOf(sale, live, ctx.nowMs) : null,
      // Not yet: no replies read or write exists (needs GET/POST /api/social/items/{entry_id}/replies).
      replies: null,
      rockets: { count: rocketCount(post.rockets, mine.atRead, pressed), pressed },
      shared: ctx.shared === id,
      quickBuy: live?.buy ?? null,
      ...(live?.sell?.held ? { quickSell: live.sell } : {}),
      open: ctx.open === id,
      ...(ctx.fresh.has(id) ? { fresh: true } : {}),
      label: `Post by ${author.name}: ${head ?? text ?? ""}`.trim(),
    },
    atMs: item.occurred_at_ms,
    presaleId: sale?.presale_id ?? null,
    trade: tradeOf(item, post, author),
    callMultiple: callResult,
    callFrom,
  };
}

/** Price now over the presale price; without both, the read's own multiple. */
function callMultiple(sale: FeedItemPresale | null): number | null {
  const market = sale?.market;
  const now = decimal(market?.price_usd);
  const entry = decimal(market?.presale_price_usd);
  if (now !== null && entry !== null && entry > 0) return now / entry;
  return decimal(market?.multiple);
}

// A busy coin can fill many 20-trade pages. Start another card after two full
// pages so the end of the list advances even before the next coin appears.
const TRADES_PER_CARD = 40;

/** Where the loaded part of a feed with older pages ends. */
export type FeedTail = Readonly<{
  /** Older pages bring only posts from this time or before. */
  untilMs: number;
  /** The posts its last page brought. */
  lastPage: ReadonlySet<string>;
  /** The next page comes by itself once the end is near the screen. */
  loading: boolean;
}>;

/** With no more posts than this under it, a run on screen has the feed's end near, and the next page on its way. */
const NEAR_END = 2;

/**
 * Whether a run is all here, `under` being the posts under it. An older page can add to the run while the next of them
 * is older than that page: nothing yet, or a pinned or raised post. A full card ends with its own last trade. A run
 * waits only for a page that comes without another scroll.
 */
function runEnd(trades: readonly PostTrade[], under: readonly HomePost[], tail: FeedTail | undefined): Pick<PostRun, "total"> {
  const end = trades.length === TRADES_PER_CARD ? trades.at(-1)!.at : under[0]?.atMs;
  if (!tail || (end !== undefined && end >= tail.untilMs)) return {};
  return { total: tail.loading && under.length <= NEAR_END && trades.every(({ id }) => tail.lastPage.has(id)) ? "waiting" : "floor" };
}

/** What one side of a run came to: "Bought $170", "Bought $170+" while more may join it, or "14 buys" when no price says it. */
function sideTotal(trades: readonly PostTrade[], side: PostTrade["side"], open: boolean): string | null {
  const own = trades.filter((trade) => trade.side === side);
  if (!own.length) return null;
  const total = sumDollars(own, lineDollars, open);
  return total === NO_VALUE ? countWords(own.length, side, `${side}s`) : `${side === "buy" ? "Bought" : "Sold"} ${total}`;
}

/** The clock a feed is told by: now, and the zone of its days (the reader's own without one). */
export type FeedClock = Readonly<{ nowMs: number; timeZone?: string }>;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** When a run happened: "last 20 min", "last 3 hours" while its first trade is under a day old, then its days, "Dec 19 – 24". */
function runSpan(trades: readonly PostTrade[], { nowMs, timeZone }: FeedClock): string {
  const [first, last] = [trades.at(-1)!.at, trades[0]!.at];
  const sinceFirst = nowMs - first;
  if (sinceFirst >= DAY_MS) return localDays(first, last, timeZone);
  const minutes = Math.max(1, Math.ceil(sinceFirst / MINUTE_MS));
  if (minutes < 60) return `last ${minutes} min`;
  const hours = Math.ceil(sinceFirst / HOUR_MS);
  return hours === 1 ? "last hour" : `last ${hours} hours`;
}

/** The newest trade's card, speaking for the whole run: when it was, who is in it, and what they bought and sold. With several people it is the coin's. */
function runView(view: PostView, trades: readonly PostTrade[], end: Pick<PostRun, "total">, clock: FeedClock): PostView {
  const people = [...new Map(trades.map(({ who }) => [who.toneKey, who])).values()];
  const open = end.total !== undefined;
  const run: PostRun = { trades, people, bought: sideTotal(trades, "buy", open), sold: sideTotal(trades, "sell", open), ...end };
  const { coin } = view;
  const author: PostAuthor = coin && isCoinCard({ run })
    ? { kind: "team", name: `$${coin.symbol} trades`, handle: null, verified: false, logo: coin.logo, symbol: coin.symbol, toneKey: coin.toneKey }
    : view.author;
  return { ...view, author, ago: runSpan(trades, clock), run };
}

/**
 * Adjacent automatic trades of one coin in the selected order are one card, across page boundaries. While older pages
 * follow (`tail`), the run at the end can go on: its figures wait for the page after the one it began on, and are a
 * floor from then.
 */
export function groupTrades(posts: readonly HomePost[], clock: FeedClock, tail?: FeedTail): PostView[] {
  const rows: PostView[] = [];
  for (let index = 0; index < posts.length;) {
    const first = posts[index++]!;
    const trades = first.trade ? [first.trade] : [];
    while (first.presaleId && trades.length && trades.length < TRADES_PER_CARD) {
      const next = posts[index];
      if (!next?.trade || next.presaleId !== first.presaleId) break;
      trades.push(next.trade);
      index++;
    }
    rows.push(trades.length > 1 ? runView(first.view, trades, runEnd(trades, posts.slice(index), tail), clock) : first.view);
  }
  return rows;
}

/** A coin on Home's board, and the column it stands in. One read by its sale has the raise beside it, which the board gives as a share. */
export type BoardCoin = Readonly<{ row: AppHomeCoin; column: AppHomeColumn; raise?: Raise }>;

/** The board's coins by coin type and, for a coin with a sale, by its sale too: one object under both names. */
export function boardCoins(columns: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>>): ReadonlyMap<string, BoardCoin> {
  const coins = new Map<string, BoardCoin>();
  for (const column of ["new", "graduating", "graduated"] as const) {
    for (const row of columns[column]) {
      const coin = { row, column };
      coins.set(statKey(row.coin_type), coin);
      if (row.presale_id !== null) coins.set(row.presale_id, coin);
    }
  }
  return coins;
}

/**
 * A sale's coin: by its sale, else by its coin type when that row names no sale. A row of another sale of the same coin
 * trades through that sale, so it never answers here, and a cancelled sale has no coin to buy.
 * Coin types meet in their normalized form, as the live stream's do: the feed and the board can
 * spell one address differently, and a miss leaves the post with no market cap.
 */
export function boardCoinOf(coins: ReadonlyMap<string, BoardCoin>, sale: FeedItemPresale | null | undefined): BoardCoin | undefined {
  if (!sale || sale.lifecycle === "cancelled") return undefined;
  const byType = sale.coin_type ? coins.get(statKey(sale.coin_type)) : undefined;
  return coins.get(sale.presale_id) ?? (byType?.row.presale_id === null ? byType : undefined);
}

/** The sales the posts are about whose coin the board does not list, once each, newest first. */
export function salesOffBoard(coins: ReadonlyMap<string, BoardCoin>, items: readonly FeedItem[]): readonly string[] {
  return [...new Set(items.flatMap(({ presale }) => presale && presale.lifecycle !== "cancelled" && !boardCoinOf(coins, presale) ? [presale.presale_id] : []))];
}

/** What each coin last said, `now` being the newest answers: a coin they leave out stands as it was, unless they say it is gone. */
export function lastSaid(before: readonly HomeCoin[], now: readonly HomeCoin[], gone: readonly string[]): readonly HomeCoin[] {
  const answered = new Set([...now.map(homeCoinKey), ...gone]);
  return [...now, ...before.filter((coin) => !answered.has(homeCoinKey(coin)))];
}

/** What a coin stands under in these maps: its sale, else its type. */
export function boardCoinKey({ presale_id, coin_type }: Readonly<{ presale_id: string | null; coin_type: string }>): string {
  return presale_id ?? statKey(coin_type);
}

/** The board's coins and those read by id beside them. The board's own row stands. */
export function withReadCoins(board: ReadonlyMap<string, BoardCoin>, read: readonly HomeCoin[]): ReadonlyMap<string, BoardCoin> {
  const coins = new Map(board);
  for (const coin of read) {
    const key = boardCoinKey(coin);
    if (coins.has(key)) continue;
    const row = homeRow(coin);
    coins.set(key, { row, column: followingColumn(row), ...(coin.sale ? { raise: { ...coin.sale, lifecycle: coin.lifecycle } } : {}) });
  }
  return coins.size === board.size ? board : coins;
}

const TRADED_ROWS = 4;

/**
 * The rail's "Most traded": the coins with the most trades in the day, on their curve and on Cetus and Bluefin,
 * most first (at most four), each coin once. Order and count come from the board's own read, so they never disagree.
 */
export function mostTraded(coins: ReadonlyMap<string, BoardCoin>): readonly (BoardCoin & Readonly<{ trades: number }>)[] {
  return [...new Set(coins.values())].map((coin) => ({ ...coin, trades: windowTrades(coin.row, liveFigures(coin.row), HOME_DEFAULT_WINDOW)?.total ?? 0 }))
    .filter(({ trades }) => trades > 0)
    .sort((a, b) => b.trades - a.trades)
    .slice(0, TRADED_ROWS);
}
