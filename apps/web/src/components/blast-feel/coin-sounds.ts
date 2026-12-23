import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { MarketStreamHub, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { soundTurn } from "./sound-turn.ts";
import type { HeardTrade } from "./trade-sound.ts";

export type CoinSoundSource = Readonly<{
  coinType: string;
  /** The stream the coin's screen already has. */
  hub: Pick<MarketStreamHub, "observe" | "keepWhileHidden" | "subscribe">;
  /** The trade as the reader should hear it, or null for one that stays silent. */
  read: (frame: MarketTrade) => HeardTrade | null;
  /** The same for a trade in a pool the screen does not chart, for a coin that trades in many. In view only. */
  readElsewhere: ((swap: MarketCoinSwap) => HeardTrade | null) | null;
}>;

export type CoinSoundOutput = Readonly<{
  hear: (trade: HeardTrade) => void;
  /** Drops what is still to come. */
  silence: () => void;
  /** The reader left this tab or came back to it. */
  moved: () => void;
}>;

/** Trades remembered so that one reported by both sources sounds once. */
const EVENTS_KEPT = 100;

/**
 * Hears the open coin's trades. While this tab has the sound turn, the coin alone keeps streaming when the reader
 * moves to another tab.
 */
export function followCoin({ coinType, hub, read, readElsewhere }: CoinSoundSource, { hear, silence, moved }: CoinSoundOutput): () => void {
  let playing = false;
  const events = new Set<string>();
  const play = (trade: HeardTrade | null) => {
    if (!playing || !trade || events.has(trade.event)) return;
    events.add(trade.event);
    if (events.size > EVENTS_KEPT) events.delete(events.values().next().value!);
    hear(trade);
  };
  const heard = (frame: MarketTrade) => play(read(frame));
  let rest = () => undefined as void;
  const turn = soundTurn((mine) => {
    playing = mine;
    rest();
    rest = mine ? hub.keepWhileHidden(coinType, heard) : () => undefined;
    if (!mine) silence();
  });
  const looked = () => {
    if (document.visibilityState === "hidden") turn.leave();
    else turn.take();
  };
  const turned = () => {
    moved();
    looked();
  };
  looked();
  document.addEventListener("visibilitychange", turned);
  window.addEventListener("focus", looked);
  const stop = hub.observe(coinType, { live: () => undefined, trade: heard });
  const elsewhere = readElsewhere && hub.subscribe({
    pools: [], swapCoin: coinType, expected: null,
    listener: { state: () => undefined, coinTape: (_swaps, arrival) => play(arrival && readElsewhere(arrival)) },
  });
  return () => {
    stop();
    elsewhere?.stop();
    document.removeEventListener("visibilitychange", turned);
    window.removeEventListener("focus", looked);
    turn.stop();
    silence();
  };
}
