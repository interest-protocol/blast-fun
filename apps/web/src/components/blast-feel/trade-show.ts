import { createStore } from "zustand/vanilla";

/**
 * The trader's own one-tap trades, from the press to the answer, for the coin that shows them. The trade itself never
 * waits for this, and nothing here decides one.
 */

/** `unknown`: nobody could say how it ended. */
export type TradeEnd = "confirmed" | "failed" | "unknown";
/** Says how the shown trade ended, and for a failure why. Only the first word counts. */
export type TradeShow = (end: TradeEnd, why?: string) => void;

export type ShownTrade = Readonly<{
  side: "buy" | "sell";
  /** The coin's type as `coinKey` writes it. Not a row's key: Home and the portfolio have their own for one coin. */
  coin: string;
  symbol: string;
  /** The wallet that trades. */
  wallet: string;
  /** How much, in the button's own words: "2 SUI", "25%". */
  amount: string;
}>;

/** One trade as it stands. `end` is null while it is on its way; `late` once that takes long enough to give the coin its face back. */
export type OwnTrade = ShownTrade & Readonly<{ id: number; end: TradeEnd | null; why?: string; late: boolean }>;

/** A trade slower than this leaves only its light on the coin. */
export const LATE_MS = 8_000;
/** Still open after this, nobody is waiting for the answer any more: the toast has it. */
export const LONGEST_MS = 90_000;
/** How long "Bought 2 SUI" stays on the coin. */
export const DONE_MS = 1_600;
/** How long a reason does: there is more to read. */
export const REASON_MS = 5_000;

type Trades = ReadonlyMap<string, OwnTrade>;

/** The latest trade of each coin, the newest last. */
export const ownTrades = createStore<Trades>()(() => new Map());

const keyOf = (wallet: string, coin: string) => `${wallet} ${coin}`;

export function ownTradeOf(trades: Trades, wallet: string, coin: string): OwnTrade | undefined {
  return trades.get(keyOf(wallet, coin));
}

/** The wallet's newest trade still shown. */
export function newestTradeOf(trades: Trades, wallet: string): OwnTrade | undefined {
  return [...trades.values()].findLast((trade) => trade.wallet === wallet);
}

/** Takes a trade off its coin, unless a newer one stands there. */
export function forgetTrade({ wallet, coin, id }: OwnTrade): void {
  const key = keyOf(wallet, coin);
  const trades = new Map(ownTrades.getState());
  if (trades.get(key)?.id !== id) return;
  trades.delete(key);
  ownTrades.setState(trades, true);
}

let last = 0;

/** Shows a trade on its coin until the returned function says how it ended. A newer one takes its place. */
export function showTrade(shown: ShownTrade): TradeShow {
  const key = keyOf(shown.wallet, shown.coin);
  const id = ++last;
  const change = (next: Partial<OwnTrade> | null) => {
    const now = ownTrades.getState().get(key);
    if (now?.id !== id) return;
    const trades = new Map(ownTrades.getState());
    if (next) trades.set(key, { ...now, ...next });
    else trades.delete(key);
    ownTrades.setState(trades, true);
  };
  const trades = new Map(ownTrades.getState());
  trades.delete(key);
  ownTrades.setState(trades.set(key, { ...shown, id, end: null, late: false }), true);

  let over = false;
  const end: TradeShow = (how, why) => {
    if (over) return;
    over = true;
    for (const timer of timers) clearTimeout(timer);
    if (how === "confirmed") change({ end: how, late: false });
    else change(why ? { end: how, why, late: false } : null);
    setTimeout(() => change(null), how === "confirmed" ? DONE_MS : REASON_MS);
  };
  const timers = [setTimeout(() => change({ late: true }), LATE_MS), setTimeout(() => end("unknown"), LONGEST_MS)];
  return end;
}
