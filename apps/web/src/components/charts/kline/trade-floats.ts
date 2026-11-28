// The chart's floating trades: each real streamed trade's dollar size rises up a column at the plot's left
// and fades. Pure rules here; `TradeFloats.tsx` draws them.

export type FloatSide = "buy" | "sell";
/** The shared heat ladder (Home's buy cues): under $100, $100+, $1,000+. Sells stay plain. */
export type FloatTier = "small" | "big" | "huge";

export type TradeFloat = Readonly<{
  key: string;
  side: FloatSide;
  usd: number;
  /** Trades merged into this row. */
  count: number;
  tier: FloatTier;
  bornAt: number;
  lastAt: number;
}>;

export type FloatState = Readonly<{ floats: readonly TradeFloat[]; lastHugeAt: number }>;

export const FLOATS = {
  /** A same-side trade this soon after a row joins it (`▲ $1.2K ×3`)... */
  mergeMs: 400,
  /** ...while that row is this young, so a long run still starts fresh rows instead of feeding a fading one. */
  joinAgeMs: 1_000,
  /** New rows a second, buys and sells together; more join the newest row of their side. */
  perSecond: 3,
  /** Rows showing; the oldest leaves first. */
  shown: 5,
  /** A row's life: full for 1.5 s, then fading to nothing by 6 s (the CSS animation). */
  lifeMs: 6_000,
  /** At most one $1,000+ celebration in this window; others show at the $100+ size. */
  hugeEveryMs: 10_000,
  /** Trades under a dollar never float (they take no row in the lists either). */
  minUsd: 1,
  /** Ours, not the stream's: a trade older than this by the device clock when it arrives is not news. The hub
   * already sends observers live frames only; this guards a stalled tab. A clock this far off floats nothing. */
  staleMs: 15_000,
} as const;

export const NO_FLOATS: FloatState = { floats: [], lastHugeAt: Number.NEGATIVE_INFINITY };

function tierOf(side: FloatSide, usd: number, hugeFree: boolean): FloatTier {
  if (side === "sell" || usd < 100) return "small";
  return usd >= 1_000 && hugeFree ? "huge" : "big";
}

/** The state after one streamed trade at `now` (its arrival); `at` is when it happened. */
export function addTrade(state: FloatState, trade: Readonly<{ id: string; side: FloatSide; usd: number; at: number }>, now: number): FloatState {
  if (!(trade.usd >= FLOATS.minUsd) || now - trade.at > FLOATS.staleMs) return state;
  const live = state.floats.filter((row) => now - row.bornAt < FLOATS.lifeMs);
  const hugeFree = now - state.lastHugeAt >= FLOATS.hugeEveryMs;
  const newest = live.at(-1);
  const join = (row: TradeFloat): FloatState => {
    const usd = row.usd + trade.usd;
    const tier = row.tier === "huge" ? "huge" : tierOf(row.side, usd, hugeFree);
    const merged = { ...row, usd, count: row.count + 1, tier, lastAt: now };
    return { floats: live.map((other) => (other === row ? merged : other)), lastHugeAt: tier === "huge" && row.tier !== "huge" ? now : state.lastHugeAt };
  };
  const young = (row: TradeFloat) => now - row.bornAt <= FLOATS.joinAgeMs;
  if (newest && newest.side === trade.side && young(newest) && now - newest.lastAt <= FLOATS.mergeMs) return join(newest);
  if (live.filter((row) => now - row.bornAt < 1_000).length >= FLOATS.perSecond) {
    const sameSide = live.findLast((row) => row.side === trade.side && young(row));
    return sameSide ? join(sameSide) : { ...state, floats: live };
  }
  const tier = tierOf(trade.side, trade.usd, hugeFree);
  const born: TradeFloat = { key: trade.id, side: trade.side, usd: trade.usd, count: 1, tier, bornAt: now, lastAt: now };
  return { floats: [...live, born].slice(-FLOATS.shown), lastHugeAt: tier === "huge" ? now : state.lastHugeAt };
}

/** The rows still alive at `now`. */
export function liveFloats(state: FloatState, now: number): FloatState {
  const floats = state.floats.filter((row) => now - row.bornAt < FLOATS.lifeMs);
  return floats.length === state.floats.length ? state : { ...state, floats };
}
