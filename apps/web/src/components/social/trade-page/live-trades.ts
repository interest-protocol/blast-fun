/* The live trades in the wallet's own coins: which one the page's line tells, and which tiles light up. Plain rules; `use-live-trades.ts` follows the stream. */
import { FLOATS, type FloatSide } from "#web/components/charts/kline/trade-floats.ts";

export type LiveTrade = Readonly<{ id: string; coinType: string; side: FloatSide; usd: number; trader: string | null; at: number }>;
/** A new `id` lights the tile again. */
export type Glow = Readonly<{ id: string; side: FloatSide; at: number }>;
export type LiveState = Readonly<{ trade: LiveTrade | null; since: number; glows: ReadonlyMap<string, Glow> }>;

export const NO_TRADES: LiveState = { trade: null, since: -Infinity, glows: new Map() };

/** Long enough to read a trade before the next one takes its place. A bigger one does not wait. */
const READ_MS = 2_500;
/** The size the chart calls big too. */
export const BIG_USD = 100;
/** A tile rests this long between two glows. */
const REST_MS = 3_000;

/** The state after one trade from the stream at `now`. */
export function takeTrade(state: LiveState, trade: LiveTrade, now: number): LiveState {
  if (!(trade.usd >= FLOATS.minUsd) || now - trade.at > FLOATS.staleMs) return state;
  const shows = now - state.since >= READ_MS || trade.usd > (state.trade?.usd ?? 0);
  const last = state.glows.get(trade.coinType);
  const glows = trade.usd >= BIG_USD && now - (last?.at ?? -Infinity) >= REST_MS
    ? new Map(state.glows).set(trade.coinType, { id: trade.id, side: trade.side, at: now }) : state.glows;
  if (!shows && glows === state.glows) return state;
  return { ...(shows ? { trade, since: now } : { trade: state.trade, since: state.since }), glows };
}
