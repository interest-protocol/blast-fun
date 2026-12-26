import type { PayCoin } from "../../../kit/icons-coin.tsx";
import type { QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import type { TileTone } from "../../../kit/Tile.tsx";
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
  | Readonly<{ kind: "person"; name: string; handle: string | null; verified: boolean; avatar: string | null; /** The callsign, or a wallet's whole address: `personTone` of it is their one colour. */ toneKey: string }>
  /** A coin's team: the coin's art on a rounded square. */
  | Readonly<{ kind: "team"; name: string; handle: string | null; verified: boolean; logo: string | null; symbol: string; toneKey: string; tone?: TileTone }>;

export type PostPerson = Extract<PostAuthor, { kind: "person" }>;

/** The headline's colour: a buy green, a sell red, a call pink, news plain. */
export type PostHeadKind = "up" | "down" | "call" | "";

/** The coin the post is about: the well under the text (desktop) or the coin line (phone). */
export type PostCoin = Readonly<{
  symbol: string;
  name: string;
  logo: string | null;
  /** Picks the art or tint; the coin type, so two coins with one ticker differ. */
  toneKey: string;
  tone?: TileTone;
  href: string;
  /** The full coin type and where the coin is in its life, for its page's loading picture (`OpeningCoin`). */
  address?: string;
  kind?: OpeningCoin["kind"];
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
export type PostReply = Readonly<{ id: string; who: string; ago: string; text: string; toneKey: string; avatar?: string | null }>;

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

/** One trade of a run, as the trades window lists it. */
export type PostTrade = Readonly<{
  id: string;
  side: "buy" | "sell";
  who: PostPerson;
  /** Their profile, or their wallet's page. */
  href: string;
  /** "$170"; null when nothing prices it. */
  amount: string | null;
  usd: number | null;
  at: number;
  digest: string | null;
}>;

/** Consecutive trades of one coin, told by one card: what they came to and who made them. */
export type PostRun = Readonly<{
  /** Every one, newest first. */
  trades: readonly PostTrade[];
  /** Who made them, once each, the newest first. */
  people: readonly PostPerson[];
  /** "Bought $170", or "14 buys" when none has a price; null without one. */
  bought: string | null;
  sold: string | null;
  /** Set while the run can go on past what is loaded: `waiting` for the page that may end it, or `floor`, at least these. */
  total?: "waiting" | "floor";
}>;

export type PostView = Readonly<{
  id: string;
  author: PostAuthor;
  /** "2m", "1h"; a run says when it happened, "last 3 hours" or "Dec 19 – 24". */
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
  /** The card stands for these trades: it says what they came to, and a press lists them in a window. */
  run?: PostRun;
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
  return `${count}${more ? "+" : ""} new ${count === 1 && !more ? "trade" : "trades"}`;
}

/** "1 trade", "39 trades". */
export function tradesWords(count: number, window?: string): string {
  const words = `${count.toLocaleString("en-US")} ${count === 1 ? "trade" : "trades"}`;
  return window ? `${words} · ${window}` : words;
}

/**
 * The card that tells a pressed run now: it grows with its run. When its trades are dealt out to other cards, by a page
 * read since or by a newer trade over a full card, the run stays as it was, with its coin's buttons.
 */
export function pressedRun(posts: readonly PostView[], pressed: PostView): PostView {
  const { id, run } = pressed;
  if (!run) return pressed;
  const card = posts.find((post) => post.id === id || post.run?.trades.some((trade) => trade.id === id));
  const now = new Set(card?.run?.trades.map((trade) => trade.id));
  if (card && run.trades.every((trade) => now.has(trade.id))) return card;
  return { ...(card ?? { ...pressed, quickBuy: null, quickSell: undefined }), run: { ...run, ...(run.total ? { total: "floor" } : {}) } };
}

/** Whether a card tells the trades of several people: it is about their coin, not about one of them. */
export function isCoinCard({ run }: Pick<PostView, "run">): boolean {
  return run !== undefined && run.people.length > 1;
}

/** "6 trades", or "35 trades by 12 people"; with a "+" on each count while older trades may join. */
export function runWords({ trades, people, total }: Pick<PostRun, "trades" | "people" | "total">): string {
  const more = total ? "+" : "";
  const count = `${trades.length}${more} trades`;
  return people.length > 1 ? `${count} by ${people.length}${more} people` : count;
}
