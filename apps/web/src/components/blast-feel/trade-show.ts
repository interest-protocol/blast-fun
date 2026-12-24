import { useStore } from "zustand";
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
  /** What a sale pays out in: "SUI". */
  into?: string;
  iconUrl?: string | null;
}>;

/** One trade as it stands. `end` is null while it is on its way; `late` once that takes long enough to say so. */
export type OwnTrade = ShownTrade & Readonly<{ id: number; end: TradeEnd | null; why?: string; late: boolean }>;

/** A trade slower than this says "Still buying". */
export const LATE_MS = 5_000;
/** Still open after this, nobody is waiting for the answer any more: the toast has it. */
export const LONGEST_MS = 90_000;
/** How long "Bought 2 SUI" stays on the coin. */
export const DONE_MS = 2_600;
/** How long a reason does: there is more to read. */
export const REASON_MS = 5_000;

type Trades = ReadonlyMap<string, OwnTrade>;

/** The latest trade of each coin, the newest last. */
export const ownTrades = createStore<Trades>()(() => new Map());

const keyOf = (wallet: string, coin: string) => `${wallet} ${coin}`;

export function ownTradeOf(trades: Trades, wallet: string, coin: string): OwnTrade | undefined {
  return trades.get(keyOf(wallet, coin));
}

/** The trade a coin shows now. */
export function useOwnTrade(wallet: string, coin: string): OwnTrade | undefined {
  return useStore(ownTrades, (trades) => ownTradeOf(trades, wallet, coin));
}

/** Every trade of the wallet still shown, the newest last. */
export function useOwnTrades(wallet: string): readonly OwnTrade[] {
  const trades = useStore(ownTrades, (all) => all);
  return [...trades.values()].filter((trade) => trade.wallet === wallet);
}

/** The wallet has been read again by then. */
export const READ_AGAIN_MS = 60_000;

/** What a trade just did to a coin: bought is held, sold to the last one is not. The wallet as it was read may not know yet. */
const justTraded = createStore<ReadonlyMap<string, Readonly<{ id: number; held: boolean }>>>()(() => new Map());

/** Whether the wallet holds the coin by its last confirmed trade, null when no trade of the last moments says so. */
export function useJustTraded(wallet: string, coin: string): boolean | null {
  return useStore(justTraded, (coins) => coins.get(keyOf(wallet, coin))?.held ?? null);
}

function rememberTraded({ side, amount }: ShownTrade, key: string, id: number): void {
  if (side === "sell" && amount !== "100%") return;
  justTraded.setState(new Map(justTraded.getState()).set(key, { id, held: side === "buy" }), true);
  setTimeout(() => {
    const coins = new Map(justTraded.getState());
    if (coins.get(key)?.id === id && coins.delete(key)) justTraded.setState(coins, true);
  }, READ_AGAIN_MS);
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
    if (how === "confirmed") {
      rememberTraded(shown, key, id);
      change({ end: how, late: false });
    } else change(why ? { end: how, why, late: false } : null);
    setTimeout(() => change(null), how === "confirmed" ? DONE_MS : REASON_MS);
  };
  const timers = [setTimeout(() => change({ late: true }), LATE_MS), setTimeout(() => end("unknown"), LONGEST_MS)];
  return end;
}
