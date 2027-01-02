// The chart's floating trades: each real streamed trade's dollar size rises up a column at the plot's left,
// or beside Live's newest candle, and fades. Pure rules here; `TradeFloats.tsx` draws them.

export type FloatSide = "buy" | "sell";
/** The shared heat ladder (Home's buy cues): under $100, $100+, $1,000+. Sells stay plain. */
export type FloatTier = "small" | "big" | "huge";

export type TradeFloat = Readonly<{
  key: string;
  side: FloatSide;
  usd: number;
  /** Where it traded: beside a candle stands only what its chart draws. */
  pool?: string;
  /** Trades merged into this row. */
  count: number;
  tier: FloatTier;
  bornAt: number;
  lastAt: number;
}>;

/** `heard`: the newest trades taken, by cursor, so one told twice adds nothing. */
export type FloatState = Readonly<{ floats: readonly TradeFloat[]; lastHugeAt: number; heard: readonly string[] }>;

export const FLOATS = {
  /** A same-side trade this soon after a row joins it (`▲ $1.2K ×3`)... */
  mergeMs: 400,
  /** ...while that row is this young, so a long run still starts fresh rows instead of feeding a fading one. */
  joinAgeMs: 1_000,
  /** New rows a second, buys and sells together; more join the newest row of their side, once it has one. */
  perSecond: 3,
  /** Rows showing; the oldest leaves first. */
  shown: 5,
  /** A row's life: full for 1.5 s, then fading to nothing by 6 s (the CSS animation). */
  lifeMs: 6_000,
  /** At most one $1,000+ celebration in this window; others show at the $100+ size. */
  hugeEveryMs: 10_000,
  /** Trades under a dollar never float (they take no row in the lists either). */
  minUsd: 1,
  /** Ours, not the stream's: a trade older than this by the device clock when it arrives is not news. The caller
   * leaves out replayed frames; this guards a stalled tab. A clock this far off floats nothing. */
  staleMs: 15_000,
  /** How many trades back one told again is known. */
  heard: 50,
} as const;

/** One streamed trade; `at` is when it happened. */
export type FloatTrade = Readonly<{ id: string; side: FloatSide; usd: number; at: number; pool?: string; trader?: string | null }>;
/** `waiting`: trades in a pool the chart does not draw yet. Beside a candle stands only what is in it. `drawn` null: any pool. */
export type HeldFloatState = Readonly<{ state: FloatState; waiting: readonly FloatTrade[]; drawn: readonly string[] | null }>;

export const NO_FLOATS: FloatState = { floats: [], lastHugeAt: Number.NEGATIVE_INFINITY, heard: [] };

function tierOf(side: FloatSide, usd: number, hugeFree: boolean): FloatTier {
  if (side === "sell" || usd < 100) return "small";
  return usd >= 1_000 && hugeFree ? "huge" : "big";
}

/** The state after one streamed trade at `now` (its arrival); `at` is when it happened. */
export function addTrade(known: FloatState, trade: FloatTrade, now: number): FloatState {
  if (!(trade.usd >= FLOATS.minUsd) || now - trade.at > FLOATS.staleMs || known.heard.includes(trade.id)) return known;
  const state = { ...known, heard: [...known.heard, trade.id].slice(-FLOATS.heard) };
  const live = state.floats.filter((row) => now - row.bornAt < FLOATS.lifeMs);
  const hugeFree = now - state.lastHugeAt >= FLOATS.hugeEveryMs;
  const newest = live.at(-1);
  const ofPool = (row: TradeFloat) => row.pool === trade.pool;
  const join = (row: TradeFloat): FloatState => {
    const usd = row.usd + trade.usd;
    const tier = row.tier === "huge" ? "huge" : tierOf(row.side, usd, hugeFree);
    const merged = { ...row, usd, count: row.count + 1, tier, lastAt: now };
    return { ...state, floats: live.map((other) => (other === row ? merged : other)), lastHugeAt: tier === "huge" && row.tier !== "huge" ? now : state.lastHugeAt };
  };
  const young = (row: TradeFloat) => now - row.bornAt <= FLOATS.joinAgeMs;
  if (newest && newest.side === trade.side && ofPool(newest) && young(newest) && now - newest.lastAt <= FLOATS.mergeMs) return join(newest);
  if (live.filter((row) => now - row.bornAt < 1_000).length >= FLOATS.perSecond) {
    const sameSide = live.findLast((row) => row.side === trade.side && ofPool(row) && young(row));
    // A side with no row yet gets one: a run of buys never hides the first sell.
    if (sameSide) return join(sameSide);
  }
  const tier = tierOf(trade.side, trade.usd, hugeFree);
  const born: TradeFloat = { key: trade.id, side: trade.side, usd: trade.usd, count: 1, tier, bornAt: now, lastAt: now, ...(trade.pool && { pool: trade.pool }) };
  return { ...state, floats: [...live, born].slice(-FLOATS.shown), lastHugeAt: tier === "huge" ? now : state.lastHugeAt };
}

/** How far each row stands from the newest of its column, 0 being the newest. `sides`: buys and sells have one each. */
export function floatSlots(floats: readonly TradeFloat[], sides: boolean): number[] {
  return floats.map((row, index) => floats.slice(index + 1).filter(({ side }) => !sides || side === row.side).length);
}

/** Rem from the price to the far side of the first row beside a candle, with 2 px to spare, and from one row to the next: the module's `.beside` rules. */
const FIRST_ROW = 1.875, NEXT_ROW = 1.5;

/** The point the rows beside a candle stand from, at least one row off both ends of a `height` px pane, and how many fit over and under it. */
export function floatRoom(y: number, height: number, rem: number) {
  const first = FIRST_ROW * rem;
  const at = Math.round(Math.max(first, Math.min(y, height - first)));
  const rows = (space: number) => Math.max(1, 1 + Math.floor((space - first) / (NEXT_ROW * rem)));
  return { y: at, above: rows(at), below: rows(height - at) };
}

/** The rows still alive at `now`. */
export function liveFloats(state: FloatState, now: number): FloatState {
  const floats = state.floats.filter((row) => now - row.bornAt < FLOATS.lifeMs);
  return floats.length === state.floats.length ? state : { ...state, floats };
}

/** A trade as it lands: its row starts now, or once its pool is drawn. */
export function landTrade(held: HeldFloatState, trade: FloatTrade, now: number): HeldFloatState {
  if (!held.drawn || !trade.pool || held.drawn.includes(trade.pool)) return { ...held, state: addTrade(held.state, trade, now) };
  if (!(trade.usd >= FLOATS.minUsd)) return held;
  // They join as rows once drawn, by the same rules.
  return { ...held, waiting: [...held.waiting.filter(({ id }) => id !== trade.id), trade].slice(-FLOATS.heard) };
}

/** The pools the chart draws from now on. What waited for one starts its time here, unless it is no news any more or `hides` its trader by now. */
export function drawPools(held: HeldFloatState, drawn: readonly string[], now: number, hides: (trader: string | null) => boolean): HeldFloatState {
  // A pool taken off the chart takes its rows along: back on it, they are no news.
  const visible = new Set(drawn);
  const state = { ...held.state, floats: held.state.floats.filter(({ pool }) => !pool || visible.has(pool)) };
  return held.waiting.filter(({ trader }) => !hides(trader ?? null)).reduce<HeldFloatState>((next, trade) => landTrade(next, trade, now), { state, drawn, waiting: [] });
}
