import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

/**
 * The trader's own one-tap trades, from the press to the answer, for the coin that shows them. The trade itself never
 * waits for this, and nothing here decides one.
 */

/** `unknown`: nobody could say how it ended. */
export type TradeEnd = "confirmed" | "failed" | "unknown";
/**
 * Says how the shown trade ended, and for a failure why; before that, that it waits for the wallet's trades before it and
 * that its turn has come. `money` is what a sale brought in, or what a buy paid when that
 * was not its `amount`. Only the first word counts, but the money may still come after it.
 */
export type TradeShow = (now: TradeEnd | "waiting" | "going", why?: string, money?: string) => void;

/** What a trade is called on its way and done, wherever it is said. */
export const TRADE_VERBS = {
  buy: { waiting: "Waiting to buy", pending: "Buying", confirmed: "Bought" },
  sell: { waiting: "Waiting to sell", pending: "Selling", confirmed: "Sold" },
} as const;

/** On the box of a coin that shows its trades, with the trade's `coin` as its value: money flies there. */
export const TRADE_COIN = "data-trade-coin";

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
  /** A buy paid with other coins than `amount` says. */
  routed?: boolean;
  iconUrl?: string | null;
}>;

/** One trade as it stands. `end` is null while it is on its way; `waiting` while the wallet's trades before it are; `late` once that takes long enough to say so; `at` counts up with every news of any trade. */
export type OwnTrade = ShownTrade & Readonly<{ id: number; at: number; end: TradeEnd | null; why?: string; money?: string; waiting?: boolean; late: boolean; /** The same end, for whoever waits for it: also when the coin no longer shows it. */ ended: Promise<TradeEnd> }>;

/** A trade slower than this says "Still buying". */
export const LATE_MS = 5_000;
/** Still open after this, the coin says so and is free again. The answer is shown on it when it comes. */
export const LONGEST_MS = 90_000;
/** What it says then. */
export const NOT_FINISHED = "Not finished yet. We keep looking.";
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

/** The trade of these with the newest news, whichever began first. */
export function latestNews(trades: readonly OwnTrade[]): OwnTrade | undefined {
  return trades.reduce<OwnTrade | undefined>((latest, trade) => latest && latest.at > trade.at ? latest : trade, undefined);
}

/** When each coin was last bought here, until it is sold here: the wallet as it was read may not show it yet. */
const bought = createStore<ReadonlyMap<string, number>>()(() => new Map());

/** When the last buy of the coin here was confirmed, 0 for none since its last sale. */
export function boughtAt(wallet: string, coin: string, coins: ReadonlyMap<string, number> = bought.getState()): number {
  return coins.get(keyOf(wallet, coin)) ?? 0;
}

/** `boughtAt`, followed as it changes. */
export function useBoughtAt(wallet: string, coin: string): number {
  return useStore(bought, (coins) => boughtAt(wallet, coin, coins));
}

function rememberTraded({ side, wallet, coin }: ShownTrade): void {
  const coins = new Map(bought.getState());
  if (side === "buy") coins.set(keyOf(wallet, coin), Date.now());
  else coins.delete(keyOf(wallet, coin));
  bought.setState(coins, true);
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
let news = 0;

/** Changes a trade on its coin, or with null takes it off. A newer trade that stands there stays as it is. */
function changeShown(begun: OwnTrade, next: Partial<OwnTrade> | null): void {
  const key = keyOf(begun.wallet, begun.coin);
  const now = ownTrades.getState().get(key);
  // Gone from its coin, only an end brings it back.
  if (now ? now.id !== begun.id : !next?.end) return;
  const trades = new Map(ownTrades.getState());
  if (next) trades.set(key, { ...(now ?? begun), ...next });
  else trades.delete(key);
  ownTrades.setState(trades, true);
}

/**
 * Shows a trade on its coin until the returned function says how it ended. A newer one takes its place. An end nobody
 * could say at first (`unknown`) may still be followed by the real one.
 */
export function showTrade(shown: ShownTrade): TradeShow {
  const key = keyOf(shown.wallet, shown.coin);
  const id = ++last;
  let settle!: (end: TradeEnd) => void;
  const ended = new Promise<TradeEnd>((resolve) => { settle = resolve; });
  const begun: OwnTrade = { ...shown, id, at: ++news, end: null, late: false, ended };
  const change = (next: Partial<OwnTrade> | null) => changeShown(begun, next);
  const trades = new Map(ownTrades.getState());
  trades.delete(key);
  ownTrades.setState(trades.set(key, begun), true);

  let over: TradeEnd | null = null;
  let traded = false;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const setTimers = (next: typeof timers) => {
    for (const timer of timers) clearTimeout(timer);
    timers = next;
  };
  const watch = () => setTimers([setTimeout(() => change({ late: true, at: ++news }), LATE_MS), setTimeout(() => end("unknown", NOT_FINISHED), LONGEST_MS)]);
  const turn = (waiting: boolean) => {
    if (over) return;
    // It is slow from its turn on, not from the press.
    watch();
    change({ waiting, late: false, at: ++news });
  };
  const end: TradeShow = (how, why, money) => {
    if (how === "waiting" || how === "going") return turn(how === "waiting");
    // It counts however late it comes: also long after the coin stopped showing it.
    if (how === "confirmed" && !traded) {
      traded = true;
      rememberTraded(shown);
    }
    if (over === "unknown" ? how === "unknown" : over) return money ? change({ money }) : undefined;
    over = how;
    settle(how);
    if (how === "confirmed") change({ end: how, why: undefined, money, late: false, at: ++news });
    else change(why ? { end: how, why, late: false, at: ++news } : null);
    setTimers([setTimeout(() => change(null), how === "confirmed" ? DONE_MS : REASON_MS)]);
  };
  watch();
  return end;
}
