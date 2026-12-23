import type { PayCoin } from "../../../kit/icons-coin.tsx";
import type { QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import type { AvatarTone } from "../../../kit/AvatarBall.tsx";
import type { Move } from "../../../kit/Delta.tsx";
import type { OpeningCoin } from "../../../opening-coin.ts";
import type { QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import type { Standouts } from "../desktop/coin.ts";

/**
 * One post as the Posts tab draws it (the board's `hp` card), every string already in the board's
 * words. The wiring builds it from a feed item (`social/app-home/posts/posts-model.ts`).
 */
export type PostAuthor =
  /** A person: their picture or initial on a round ball. */
  | Readonly<{ kind: "person"; name: string; handle: string | null; verified: boolean; avatar: string | null; toneKey: string; tone?: AvatarTone }>
  /** A coin's team: the coin's art on a rounded square. */
  | Readonly<{ kind: "team"; name: string; handle: string | null; verified: boolean; logo: string | null; symbol: string; toneKey: string; tone?: AvatarTone }>;

/** The headline's colour: a buy green, a sell red, a call pink, news plain. */
export type PostHeadKind = "up" | "down" | "call" | "";

/** The coin the post is about: the well under the text (desktop) or the coin line (phone). */
export type PostCoin = Readonly<{
  symbol: string;
  name: string;
  logo: string | null;
  /** Picks the art or tint; the coin type, so two coins with one ticker differ. */
  toneKey: string;
  tone?: AvatarTone;
  href: string;
  /** Market cap as shown ("$48.2K"); null hides it. */
  marketCap: string | null;
  /** Price as shown, only when the market cap is unknown (a coin without a known supply). */
  price: string | null;
  change: Move | null;
  /** The live update count: its parity replays the digits' roll. */
  tick?: number;
  /** The figures shown before this update; their changed digits roll in. */
  before?: Readonly<{ marketCap?: string; change?: string }>;
  /** The day's line; null or fewer than two points hides it. */
  spark: readonly number[] | null;
  /** The sale while it fills, 0–100 (a post is about a presale or its coin); null hides the bar. */
  curve: number | null;
  /** Figures at the top of the posts' coins: pink (`laneStandouts`). */
  standout?: Standouts | undefined;
}>;

/** A reply under an open post. */
export type PostReply = Readonly<{ id: string; who: string; ago: string; text: string; toneKey: string; tone?: AvatarTone; avatar?: string | null }>;

/** The open post's replies: the newest few, the field and "See all". Null when replies are not available. */
export type PostReplies = Readonly<{
  /** Every reply the post has (the count on the reply button). */
  count: number;
  shown: readonly PostReply[];
  /** "See all" goes here. */
  allHref: string;
  draft: string;
  sending?: boolean;
}>;

export type PostView = Readonly<{
  id: string;
  author: PostAuthor;
  /** "2m", "1h". */
  ago: string;
  /** "Bought $578", "Called at $46K", "The curve is 92% filled"; null draws the text alone. */
  head: string | null;
  headKind: PostHeadKind;
  /** A call's multiple since the call ("3.2×"). */
  multiple: string | null;
  text: string | null;
  coin: PostCoin | null;
  /** Null hides the reply button and the replies region (no replies backend). */
  replies: PostReplies | null;
  rockets: Readonly<{ count: number; pressed: boolean }>;
  /** The share button shows its check for a moment after the link is copied. */
  shared: boolean;
  /** The one-tap buy; null hides it (no route to buy, or the pay coin's own post). */
  quickSell?: QuickSellControl;
  quickBuy: Readonly<{ label: string; busy: boolean; amount?: string; coin?: PayCoin; routed?: boolean; disabled?: boolean; signs?: boolean; tip?: QuickBuyTip }> | null;
  /**
   * Additional consecutive trades for this coin, excluding the visible lead trade. `total` is set while the run can go on
   * past what is loaded: `waiting` for the page that may end it, or `floor`, at least this many.
   */
  moreTrades?: Readonly<{ count: number; buys: number; open: boolean; total?: "waiting" | "floor" }>;
  /** The text is shown in full and the replies (when available) are open. */
  open: boolean;
  /** Arrived with the new-posts pill: fades in once. */
  fresh?: boolean;
  /** Spoken name of the body button: "Post by Kai: Called at $46K". */
  label: string;
}>;

export type PostHandlers = Readonly<{
  onToggle: (id: string) => void;
  onRocket: (id: string) => void;
  onShare: (id: string) => void;
  onBuy: (id: string, dialog?: boolean) => void;
  onToggleTrades?: (id: string) => void;
  onDraft?: (id: string, text: string) => void;
  onSend?: (id: string) => void;
}>;

/** The rail's "Most traded" row: a coin on Launches and how many trades it had in the window. */
export type RailCoin = Readonly<{ key: string; symbol: string; name: string; logo: string | null; toneKey: string; href: string; kind?: OpeningCoin["kind"]; trades: number; window: string; marketCap: string | null; change: Move | null; standout?: Standouts | undefined; label: string }>;

/** "Rocket, 41". */
export function rocketWords(count: number): string {
  return count ? `Rocket, ${count}` : "Rocket";
}

/** The reply button's name: "Reply, 6" on desktop, "Replies, 6" on the phone (the boards' words). */
export function replyWords(count: number, form: "desktop" | "phone" = "desktop"): string {
  const word = form === "desktop" ? "Reply" : "Replies";
  return count ? `${word}, ${count}` : word;
}

/**
 * The coin link's spoken name. Desktop: "STONE, market cap $48.2K, +12.4% in 24 hours"; phone:
 * "Stone Cut, STONE, market cap $48.2K, +12.4%". A coin without a market cap says its price.
 */
export function coinWords(coin: PostCoin, form: "desktop" | "phone", tickerFirst = false): string {
  const figure = coin.marketCap ? `market cap ${coin.marketCap}` : coin.price ? `price ${coin.price}` : null;
  const change = coin.change ? (form === "desktop" || tickerFirst ? `${coin.change.text} in ${coin.change.period ?? "24 hours"}` : coin.change.text) : null;
  const names = tickerFirst ? [coin.symbol, coin.name] : [form === "phone" ? coin.name : null, coin.symbol];
  return [...names, figure, change].filter(Boolean).join(", ");
}

/** "1 reply", "6 replies". */
export function repliesWords(count: number): string {
  return `${count} ${count === 1 ? "reply" : "replies"}`;
}

/** "1 new thesis", "4 new theses". */
export function newPostsWords(count: number, more = false): string {
  return `${count}${more ? "+" : ""} new ${count === 1 && !more ? "thesis" : "theses"}`;
}

/** "1 trade", "39 trades". */
export function tradesWords(count: number, window?: string): string {
  const words = `${count.toLocaleString("en-US")} ${count === 1 ? "trade" : "trades"}`;
  return window ? `${words} · ${window}` : words;
}
