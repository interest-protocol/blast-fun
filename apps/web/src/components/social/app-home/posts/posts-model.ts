/*
 * The Posts tab's view model: a feed item as the board's post card shows it (`PostView`), the
 * desktop rail's rows, and the sort. Pure, so every variant is tested without a DOM. The words and
 * figures come from the canonical post model (`post/post-model.ts`); live coin figures come in
 * from Home's own read of the coin, when Home has one.
 */
import { isPinnablePresale } from "@blast/core/web/contracts/presales.ts";
import type { FeedItem, FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import type { DeltaDir } from "#web/components/blast-ui/kit/Delta.tsx";
import type { Standouts } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { PostAuthor, PostCoin, PostHeadKind, PostView, RailCall, RailTalk } from "#web/components/blast-ui/blocks/home/posts/post.ts";
import { postsWords } from "#web/components/blast-ui/blocks/home/posts/post.ts";

import { presaleHref } from "../../feed-ui/shell-bridge-model";
import { ago, decimal, multiple, px } from "../../post/post-format";
import { postView as canonicalPost, rocketCount, type PostView as CanonicalPost } from "../../post/post-model";

/** A coin's figures from Home's live read, and its one-tap buy when it has one. */
export type LiveCoin = Readonly<{
  marketCap: string | null;
  price: string | null;
  change: Readonly<{ text: string; dir: DeltaDir }> | null;
  spark: readonly number[] | null;
  /** The curve's fill, 0–100, while it fills. */
  curve: number | null;
  tick?: number;
  /** Figures at the top of the coins on screen: pink. */
  standout?: Standouts | undefined;
  /** Null: nothing to buy now (trading off, sale closed, or a pay coin other than SUI or USDC). */
  buy: PostView["quickBuy"];
}>;

/** What a post shows beyond its feed item: the viewer, the clock, the presses and Home's live coins. */
export type PostContext = Readonly<{
  viewerCallsign: string | null;
  nowMs: number;
  open: string | null;
  shared: string | null;
  /** Whether the viewer had rocketed the post at the read, and has now (undefined while unknown). */
  rocket: (entryId: string) => Readonly<{ atRead: boolean; now: boolean | undefined }>;
  /** Home's live figures for a sale's coin; undefined when Home has no read of it. */
  live: (sale: FeedItemPresale) => LiveCoin | undefined;
  /** Entries that arrived with the new-posts pill. */
  fresh: ReadonlySet<string>;
}>;

/** A post on the tab, with what the rail and the sort read from it. */
export type HomePost = Readonly<{
  view: PostView;
  /** The sale its coin is, for the rail's "Talked about"; null without a coin. */
  presaleId: string | null;
  /** An automatic buy or sell without a written post. */
  trade: "trade_buy" | "trade_sell" | null;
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
    case "claim": return { head: amount ? `Claimed ${amount}` : "Claimed", kind: "" };
  }
}

/**
 * The coin when Home has no live read of it: no figure. The read carries a price but no supply, so
 * no market cap, and a bare price on a post is a run of zeros nobody can say (Jose, 2026-12-08:
 * show only what is easy to read and important). The coin's name and link still lead to it.
 */
function readCoin(): Omit<LiveCoin, "buy"> {
  return { marketCap: null, price: null, change: null, spark: null, curve: null };
}

function coinOf(sale: FeedItemPresale, live: LiveCoin | undefined): PostCoin {
  const figures: Omit<LiveCoin, "buy"> = live ? { marketCap: live.marketCap, price: live.price, change: live.change, spark: live.spark, curve: live.curve, ...(live.tick === undefined ? {} : { tick: live.tick }), ...(live.standout ? { standout: live.standout } : {}) } : readCoin();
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
  const mine = ctx.rocket(item.entry_id);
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
      coin: sale ? coinOf(sale, live) : null,
      // Not yet: no replies read or write exists (needs GET/POST /api/social/items/{entry_id}/replies).
      replies: null,
      rockets: { count: rocketCount(post.rockets, mine.atRead, pressed), pressed },
      shared: ctx.shared === id,
      quickBuy: live?.buy ?? null,
      open: ctx.open === id,
      ...(ctx.fresh.has(id) ? { fresh: true } : {}),
      label: `Post by ${author.name}: ${head ?? text ?? ""}`.trim(),
    },
    presaleId: sale?.presale_id ?? null,
    trade: (item.kind === "trade_buy" || item.kind === "trade_sell") && !item.why && !item.pinned && !item.call ? item.kind : null,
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

/** Desktop's Sort: Latest keeps timestamp order; Top puts the most rockets first, keeping the order among equals. */
export function sortPosts(posts: readonly HomePost[], sort: "latest" | "top"): readonly HomePost[] {
  if (sort === "latest") return posts;
  return posts.map((post, index) => ({ post, index }))
    .sort((a, b) => b.post.view.rockets.count - a.post.view.rockets.count || a.index - b.index)
    .map(({ post }) => post);
}

/** Collapse only adjacent automatic trades in the selected order, across page boundaries. */
export function groupTrades(posts: readonly HomePost[], expanded: ReadonlySet<string>): PostView[] {
  const rows: PostView[] = [];
  for (let index = 0; index < posts.length;) {
    const first = posts[index++]!;
    const start = index;
    if (first.trade && first.presaleId) {
      while (posts[index]?.trade && posts[index]?.presaleId === first.presaleId) index++;
    }
    const count = index - start;
    if (!count) {
      rows.push(first.view);
      continue;
    }
    const buys = posts.slice(start - 1, index).filter((post) => post.trade === "trade_buy").length;
    const open = expanded.has(first.view.id);
    rows.push({ ...first.view, moreTrades: { count, buys, open } });
    if (open) for (let i = start; i < index; i++) rows.push(posts[i]!.view);
  }
  return rows;
}

const TALK_ROWS = 4;
const CALL_ROWS = 3;

/** The rail's "Talked about": coins two or more posts on screen are about, the most talked about first (at most four). */
export function railTalk(posts: readonly HomePost[]): readonly RailTalk[] {
  const byCoin = new Map<string, { coin: PostCoin; posts: number; trades: number; first: number }>();
  posts.forEach((post, index) => {
    const coin = post.view.coin;
    if (!post.presaleId || !coin) return;
    const seen = byCoin.get(post.presaleId);
    if (seen) {
      seen.posts += 1;
      if (post.trade) seen.trades += 1;
    } else byCoin.set(post.presaleId, { coin, posts: 1, trades: post.trade ? 1 : 0, first: index });
  });
  return [...byCoin.entries()]
    .filter(([, each]) => each.posts >= 2)
    .sort(([, a], [, b]) => b.posts - a.posts || a.first - b.first)
    .slice(0, TALK_ROWS)
    .map(([key, { coin, posts: count, trades }]) => ({
      key,
      symbol: coin.symbol,
      logo: coin.logo,
      toneKey: coin.toneKey,
      href: coin.href,
      posts: count,
      trades,
      marketCap: coin.marketCap,
      change: coin.change,
      ...(coin.standout ? { standout: coin.standout } : {}),
      label: [coin.symbol, postsWords(count, trades), coin.marketCap ? `market cap ${coin.marketCap}` : null, coin.change?.text ?? null].filter(Boolean).join(", "),
    }));
}

/** The rail's "Calls": calls on screen that went up, furthest first (at most three). A press opens the post. */
export function railCalls(posts: readonly HomePost[]): readonly RailCall[] {
  return posts
    .filter((post) => post.callMultiple !== null && post.callMultiple > 1 && post.view.coin)
    .sort((a, b) => b.callMultiple! - a.callMultiple!)
    .slice(0, CALL_ROWS)
    .map(({ view, callMultiple: times, callFrom }) => {
      const symbol = view.coin!.symbol;
      const shown = multiple(times!);
      const avatar = view.author.kind === "person" ? view.author.avatar : view.author.logo;
      return {
        id: view.id,
        who: view.author.name,
        avatar,
        toneKey: view.author.toneKey,
        symbol,
        from: callFrom,
        multiple: shown,
        label: callFrom ? `${view.author.name} called ${symbol} at ${callFrom}, now ${shown}` : `${view.author.name} called ${symbol}, now ${shown}`,
      };
    });
}
