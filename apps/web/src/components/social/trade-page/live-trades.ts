/* The live trades in the wallet's own coins: which one the page's line tells, and which tiles light up. Plain rules; `use-live-trades.ts` follows the stream. */
import { FLOATS, type FloatSide } from "#web/components/charts/kline/trade-floats.ts";

export type LiveTrade = Readonly<{ id: string; coinType: string; side: FloatSide; usd: number; trader: string | null; at: number }>;
/** A new `id` lights the tile again. */
export type Glow = Readonly<{ id: string; side: FloatSide; at: number }>;
export type LiveState = Readonly<{ trade: LiveTrade | null; since: number; glows: ReadonlyMap<string, Glow>; /** When each tile last lit up. */ lit: ReadonlyMap<string, number> }>;

export const NO_TRADES: LiveState = { trade: null, since: -Infinity, glows: new Map(), lit: new Map() };

/** Long enough to read a trade before the next one takes its place. A bigger one does not wait. */
const READ_MS = 2_500;
/** The size the chart calls big too. */
export const BIG_USD = 100;
/** A tile rests this long between two glows. */
const REST_MS = 3_000;
/** A flash is over by then. A tile that is drawn again later must not play it again. */
const GLOW_MS = 1_000;

/** The state after one trade from the stream at `now`. */
export function takeTrade(state: LiveState, trade: LiveTrade, now: number): LiveState {
  if (!(trade.usd >= FLOATS.minUsd) || now - trade.at > FLOATS.staleMs) return state;
  const shows = now - state.since >= READ_MS || trade.usd > (state.trade?.usd ?? 0);
  const lights = trade.usd >= BIG_USD && now - (state.lit.get(trade.coinType) ?? -Infinity) >= REST_MS;
  if (!shows && !lights) return state;
  return {
    ...(shows ? { trade, since: now } : { trade: state.trade, since: state.since }),
    ...(lights ? { glows: new Map(state.glows).set(trade.coinType, { id: trade.id, side: trade.side, at: now }), lit: new Map(state.lit).set(trade.coinType, now) } : { glows: state.glows, lit: state.lit }),
  };
}

/** How long until the first flash is over; null without one. */
export const nextOut = ({ glows }: LiveState, now: number): number | null => glows.size ? Math.max(0, Math.min(...[...glows.values()].map(({ at }) => at)) + GLOW_MS - now) : null;

/** The state without the flashes that are over. */
export function putOut(state: LiveState, now: number): LiveState {
  const glows = new Map([...state.glows].filter(([, { at }]) => now - at < GLOW_MS));
  return glows.size === state.glows.size ? state : { ...state, glows };
}
