import { soundTurn } from "./sound-turn.ts";
import type { HeardTrade } from "./trade-sound.ts";

/** Hands each trade over as the reader should hear it, null for one that stays silent, until the returned function runs. */
type Trades = (hear: (trade: HeardTrade | null) => void) => () => void;

export type CoinSoundSource = Readonly<{
  /** The open coin's trades while its screen streams them. */
  screen: Trades;
  /** Keeps them coming while the reader is in another tab, past the point where the screen pauses. */
  hidden: Trades;
}>;

export type CoinSoundOutput = Readonly<{
  hear: (trade: HeardTrade) => void;
  /** Drops what is still to come. */
  silence: () => void;
  /** The reader left this tab or came back to it. */
  moved: () => void;
}>;

/** Trades remembered so that one reported by two sources sounds once. */
const EVENTS_KEPT = 100;

/**
 * Hears the open coin's trades. While this tab has the sound turn, the coin alone keeps streaming when the reader
 * moves to another tab.
 */
export function followCoin({ screen, hidden }: CoinSoundSource, { hear, silence, moved }: CoinSoundOutput): () => void {
  let playing = false;
  const events = new Set<string>();
  const play = (trade: HeardTrade | null) => {
    if (!playing || !trade || events.has(trade.event)) return;
    events.add(trade.event);
    if (events.size > EVENTS_KEPT) events.delete(events.values().next().value!);
    hear(trade);
  };
  let rest = () => undefined as void;
  const turn = soundTurn((mine) => {
    playing = mine;
    rest();
    rest = mine ? hidden(play) : () => undefined;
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
  const stop = screen(play);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", turned);
    window.removeEventListener("focus", looked);
    turn.stop();
    silence();
  };
}
