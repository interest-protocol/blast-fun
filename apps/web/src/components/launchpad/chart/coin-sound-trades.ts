import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import type { HeardTrade } from "#web/components/blast-feel/trade-sound.ts";
import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import type { MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { recordedTradeUsd } from "./last-trade-usd.ts";

export type SoundPage = Readonly<{
  coinType: string;
  /** The pool the page's quote rate prices, for a trade that came without its own dollar value. */
  poolKey: string | null;
  quoteDecimals: number | null;
  /** Dollars per quote coin. */
  rate: string | null;
  /** The reader's wallets. Their trades sound with their result instead. */
  own: ReadonlySet<string>;
}>;

/** A pool's frame and the coin's tape number one event differently in the last part only. */
const eventOf = (cursor: string) => cursor.replace(/:[^:]+$/, "");

function tradeUsd({ trade, poolKey }: MarketTrade, page: SoundPage): number | null {
  const recorded = recordedTradeUsd(trade.volumeUsd);
  if (recorded) return Number(recorded);
  const paid = poolKey === page.poolKey ? exactAtoms(trade.quoteAmount, page.quoteDecimals) : null;
  const rate = exactDecimal(page.rate);
  return paid && rate ? Number(exactText(multiplyExact(paid, rate))) : null;
}

/** A stream trade as the reader should hear it, or null for one that stays silent. */
export function heardTrade(frame: MarketTrade, page: SoundPage, now: number): HeardTrade | null {
  const { trade, historical, unseen, poolKey } = frame;
  // A replayed trade already happened: a reconnect never plays it.
  if ((historical && !unseen) || !solidFresh(trade.timestampMs, now) || trade.kind === "opening_round_fill") return null;
  if (trade.trader !== null && page.own.has(trade.trader)) return null;
  return { coin: page.coinType, digest: trade.digest, event: eventOf(trade.cursor), pool: poolKey, side: trade.side, usd: tradeUsd(frame, page), price: Number(trade.price) || null };
}

/** The same for a swap in any of the coin's pools. The charted pool's come as its frames. */
export function heardSwap(swap: MarketCoinSwap, page: SoundPage, now: number): HeardTrade | null {
  if (`${swap.venue}:${swap.pool_id}` === page.poolKey || !solidFresh(swap.timestamp_ms, now) || page.own.has(swap.sender)) return null;
  const usd = swap.usd_value === null ? null : Number(swap.usd_value);
  const price = usd === null ? null : usd / Number(swap.base_amount);
  return { coin: page.coinType, digest: swap.digest, event: eventOf(swap.cursor), pool: "elsewhere", side: swap.side, usd, price: price !== null && price > 0 && Number.isFinite(price) ? price : null };
}
