import type { MarketStreamHub, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { soundTurn } from "./sound-turn.ts";
import type { HeardTrade } from "./trade-sound.ts";

export type CoinSoundSource = Readonly<{
  coinType: string;
  /** The stream the coin's screen already has. */
  hub: Pick<MarketStreamHub, "observe" | "keepWhileHidden">;
  /** The trade as the reader should hear it, or null for one that stays silent. */
  read: (frame: MarketTrade) => HeardTrade | null;
}>;

/**
 * Hears the open coin's trades. While this tab has the sound turn, the coin alone keeps streaming when the reader
 * moves to another tab.
 */
export function followCoin({ coinType, hub, read }: CoinSoundSource, hear: (trade: HeardTrade) => void): () => void {
  let playing = false;
  let rest = () => undefined as void;
  const turn = soundTurn((mine) => {
    playing = mine;
    rest();
    rest = mine ? hub.keepWhileHidden(coinType) : () => undefined;
  });
  const take = () => {
    if (document.visibilityState !== "hidden") turn.take();
  };
  take();
  document.addEventListener("visibilitychange", take);
  window.addEventListener("focus", take);
  const stop = hub.observe(coinType, {
    live: () => undefined,
    trade: (frame) => {
      const trade = playing ? read(frame) : null;
      if (trade) hear(trade);
    },
  });
  return () => {
    stop();
    document.removeEventListener("visibilitychange", take);
    window.removeEventListener("focus", take);
    turn.stop();
  };
}
