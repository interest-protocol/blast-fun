/*
 * Which coins get a square. There is only room for a few, so every filter ranks the coins its own way: the best ones are
 * on the board, the next ones are one swipe away, the rest wait.
 */
import type { StageIconStage } from "../StageIcon.tsx";

export const BOARD_FILTERS = ["all", "new", "graduating", "graduated", "mine"] as const;
export type BoardFilter = (typeof BOARD_FILTERS)[number];

/** What traded over a time: dollars, and how many people bought. */
export type BoardFlow = Readonly<{ usd: number; buyers: number }>;

/** What the board needs to know to rank a coin and to size its square. */
export type BoardRankCoin = Readonly<{
  key: string;
  stage: StageIconStage;
  /** Its market cap in real dollars, without the curve's virtual liquidity. Null while nobody knows. */
  cap: number | null;
  /** How full its curve is, from 0 to 1. */
  full: number;
  launchedMs: number | null;
  /** What you hold of it, in dollars: 0 while it has no price. Null when you hold none. */
  mine: number | null;
  /** An hour of its trades. */
  hour: BoardFlow;
  /** Its last five minutes. */
  minutes: BoardFlow;
}>;

const MINUTE = 60_000;
/** What a coin must be worth to be in All or New. */
const WORTH_USD = 10;
/** From here on what you hold brings a coin into All, before the others. Crumbs of old trades do not. */
const OWN_USD = 1;
/** How long a launch may take to get there. */
const LAUNCH_GRACE = { all: 10 * MINUTE, new: 60 * MINUTE };
/** A launch keeps the first place this long, however busy the board is. */
const LAUNCH_FIRST_MS = 20_000;
/** A coin passes another one only when it is this much better, so squares do not flicker. */
const EDGE = 1.15;

const half = (ageMs: number, lifeMs: number) => 2 ** (-Math.max(0, ageMs) / lifeMs);
const log = (value: number) => Math.log2(1 + Math.max(0, value));
/** How busy it is: people first, then dollars. */
const heat = ({ usd, buyers }: BoardFlow) => 10 * log(usd / 50) + 14 * log(buyers);
const holds = ({ mine }: BoardRankCoin) => (mine ?? 0) >= OWN_USD;
const age = (coin: BoardRankCoin, nowMs: number) => coin.launchedMs === null ? Infinity : nowMs - coin.launchedMs;
const worth = (coin: BoardRankCoin, nowMs: number, graceMs: number) => coin.cap === null || coin.cap >= WORTH_USD || age(coin, nowMs) < graceMs;

type Rule = Readonly<{
  allows: (coin: BoardRankCoin, nowMs: number) => boolean;
  score: (coin: BoardRankCoin, nowMs: number) => number;
}>;

const RULES: Readonly<Record<BoardFilter, Rule>> = {
  // What people buy now. A launch gets a short push, a coin close to graduating a small one.
  all: {
    allows: (coin, nowMs) => holds(coin) || worth(coin, nowMs, LAUNCH_GRACE.all),
    score: (coin, nowMs) => heat(coin.hour) + 70 * half(age(coin, nowMs), 5 * MINUTE)
      + (coin.stage === "graduating" ? 25 * (coin.full * 2 - 1) ** 2 : 0),
  },
  // Age counts the most and halves every ten minutes. After that only buyers keep a coin in front.
  new: {
    allows: (coin, nowMs) => coin.stage === "new" && worth(coin, nowMs, LAUNCH_GRACE.new),
    score: (coin, nowMs) => 120 * half(age(coin, nowMs), 10 * MINUTE) + .8 * heat(coin.minutes),
  },
  graduating: {
    allows: (coin) => coin.stage === "graduating",
    score: (coin) => 100 * coin.full + .5 * heat(coin.minutes),
  },
  // Out in the open market: what trades, then what is worth the most.
  graduated: {
    allows: (coin) => coin.stage === "graduated",
    score: (coin) => heat(coin.hour) + 6 * log((coin.cap ?? 0) / 1000),
  },
  mine: { allows: (coin) => coin.mine !== null, score: (coin) => coin.mine ?? 0 },
};

export type BoardRank = Readonly<{
  filter: BoardFilter;
  /** How many squares there are at once. */
  seats: number;
  nowMs: number;
  /** The order of last time. */
  before: readonly string[];
  /** Coins that keep their turn, such as one with a trade on its way. */
  keep?: ReadonlySet<string>;
}>;

/** Your biggest coins, which come first in All on up to half of the squares. */
function ownCoins(coins: readonly BoardRankCoin[], seats: number): ReadonlySet<string> {
  return new Set(coins.filter(holds).toSorted((a, b) => (b.mine ?? 0) - (a.mine ?? 0)).slice(0, Math.floor(seats / 2)).map(({ key }) => key));
}

/** Every coin the filter lets in, the best first. `coins` comes in Home's own order, which decides between equals. */
export function rankBoard<Coin extends BoardRankCoin>(coins: readonly Coin[], { filter, seats, nowMs, before, keep }: BoardRank): readonly Coin[] {
  const { allows, score } = RULES[filter];
  const places = new Map(before.map((key, place) => [key, place] as const));
  const stays = ({ key }: Coin) => places.has(key) && (keep?.has(key) ?? false);
  const allowed = coins.filter((coin) => allows(coin, nowMs) || stays(coin));
  const own = filter === "all" ? ownCoins(allowed, seats) : new Set<string>();
  const value = (coin: Coin) => {
    if (own.has(coin.key)) return 1e8 + (coin.mine ?? 0);
    return (age(coin, nowMs) < LAUNCH_FIRST_MS ? 1e6 : 0) + score(coin, nowMs);
  };
  // In the order of last time, then the coins that were not there.
  const ranked = allowed.map((coin) => ({ coin, value: value(coin), place: places.get(coin.key) ?? before.length }))
    .toSorted((a, b) => a.place - b.place || b.value - a.value);
  const order: typeof ranked = [];
  for (const next of ranked.filter(({ coin }) => !stays(coin))) {
    const passes = ({ value: other, place }: (typeof ranked)[number]) => next.value > other * (place < before.length ? EDGE : 1);
    let at = order.length;
    while (at > 0 && passes(order[at - 1]!)) at--;
    order.splice(at, 0, next);
  }
  // The same turn is also the same board of a phone.
  for (const kept of ranked.filter(({ coin }) => stays(coin))) order.splice(kept.place, 0, kept);
  return order.map(({ coin }) => coin);
}
