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
  /** What a buy takes from the wallet, in the pay coin's smallest unit, when that is known. */
  pays?: Readonly<{ coin: string; atoms: bigint }>;
  iconUrl?: string | null;
}>;

/** One trade as it stands. `end` is null while it is on its way; `waiting` while the wallet's trades before it are; `late` once that takes long enough to say so; `at` counts up with every news of any trade. */
export type OwnTrade = ShownTrade & Readonly<{ id: number; at: number; end: TradeEnd | null; why?: string; money?: string; waiting?: boolean; late: boolean; /** The same end, for whoever waits for it: also when the coin no longer shows it. */ ended: Promise<TradeEnd> }>;

/** What a coin shows: its trade, or several buys as one (Jose, 2026-12-25: every click buys). `times`: how many are on their way, and after the last one how many were bought. `amount` is "" when they are not all the same. `of`: how many there were, when not all of them were bought. */
export type CoinTrade = OwnTrade & Readonly<{ times?: number; of?: number }>;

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

type Trades = ReadonlyMap<string, CoinTrade>;

/** Every trade a coin still tells of, by its id, the newest last. */
export const pressedTrades = createStore<ReadonlyMap<number, OwnTrade>>()(() => new Map());
/** What each coin shows of them, the newest last. */
export const ownTrades = createStore<Trades>()(() => new Map());

const keyOf = (wallet: string, coin: string) => `${wallet} ${coin}`;

export function ownTradeOf(trades: Trades, wallet: string, coin: string): CoinTrade | undefined {
  return trades.get(keyOf(wallet, coin));
}

/** What the wallet's buys on their way still take of one coin. */
export function spending(wallet: string, coin: string): bigint {
  let atoms = 0n;
  for (const { wallet: payer, end, pays } of pressedTrades.getState().values()) if (payer === wallet && end === null && pays?.coin === coin) atoms += pays.atoms;
  return atoms;
}

/** The trade a coin shows now. */
export function useOwnTrade(wallet: string, coin: string): CoinTrade | undefined {
  return useStore(ownTrades, (trades) => ownTradeOf(trades, wallet, coin));
}

/** What every coin of the wallet still shows, the newest last. */
export function useOwnTrades(wallet: string): readonly CoinTrade[] {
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

const isOnItsWay = ({ end }: OwnTrade) => end === null;

/** What all of them have in common, undefined when they differ. */
function shared<Value>(trades: readonly OwnTrade[], read: (trade: OwnTrade) => Value): Value | undefined {
  const [first, ...others] = trades.map(read);
  return others.every((each) => each === first) ? first : undefined;
}

/** Several buys of one coin as one trade. While some are on their way it speaks of those, then of how the last one ended. */
function together(trades: readonly OwnTrade[]): CoinTrade | undefined {
  const latest = latestNews(trades);
  if (trades.length < 2 || !latest) return latest;
  const going = trades.filter(isOnItsWay);
  const done = trades.filter(({ end }) => end === "confirmed");
  if (going.length === 0 && latest.end !== "confirmed") {
    // The last one did not make it, and the trader must know that others did.
    return done.length === 0 ? latest : { ...latest, why: `${done.length} of ${trades.length} bought. ${latest.why}` };
  }
  if (going.length === 0 && done.length < trades.length) return { ...latest, times: done.length, of: trades.length };
  const told = going.length > 0 ? going : done;
  if (told.length < 2) return told[0];
  const amount = shared(told, (trade) => trade.amount);
  const money = shared(told, (trade) => trade.money);
  // Paid in different ways: how many is all there is to say.
  const same = amount !== undefined && (money !== undefined || told.every((trade) => trade.money === undefined));
  return {
    ...told.at(-1)!, at: latest.at, times: told.length, amount: same ? amount : "", money: same ? money : undefined,
    waiting: told.every(({ waiting }) => waiting), late: told.some(({ late }) => late),
  };
}

/** Changes the trades a coin still tells of, and what it shows of them. */
function tell({ wallet, coin }: ShownTrade, next: (now: readonly OwnTrade[]) => readonly OwnTrade[]): void {
  const key = keyOf(wallet, coin);
  const all = new Map(pressedTrades.getState());
  const now = [...all.values()].filter((trade) => keyOf(trade.wallet, trade.coin) === key);
  const then = next(now);
  if (then === now) return;
  for (const { id } of now) if (!then.some((trade) => trade.id === id)) all.delete(id);
  for (const trade of then) all.set(trade.id, trade);
  const shown = new Map(ownTrades.getState());
  const trade = together(then);
  if (!trade) shown.delete(key);
  else {
    // A coin just pressed is the newest.
    if (then.some(({ id }) => !now.some((before) => before.id === id))) shown.delete(key);
    shown.set(key, trade);
  }
  pressedTrades.setState(all, true);
  ownTrades.setState(shown, true);
}

/** Takes a trade off its coin, with those that ended beside it, unless a newer one stands there. */
export function forgetTrade(trade: OwnTrade): void {
  if (ownTradeOf(ownTrades.getState(), trade.wallet, trade.coin)?.id === trade.id) tell(trade, () => []);
}

let last = 0;
let news = 0;

/** Changes a trade on its coin. A newer trade that stands there alone stays as it is. */
function changeShown(begun: OwnTrade, next: Partial<OwnTrade>): void {
  tell(begun, (trades) => {
    if (trades.some(({ id }) => id === begun.id)) return trades.map((trade) => trade.id === begun.id ? { ...trade, ...next } : trade);
    // Gone from its coin, only an end brings it back.
    return trades.length === 0 && next.end ? [{ ...begun, ...next }] : trades;
  });
}

/** Its end was read. Those of one coin leave together, after the last of them. */
function leaveCoin(begun: OwnTrade): void {
  tell(begun, (trades) => trades.some(isOnItsWay) || latestNews(trades)?.id !== begun.id ? trades : []);
}

/** It ended and there is nothing to say of it. */
function dropShown(begun: OwnTrade): void {
  tell(begun, (trades) => {
    const others = trades.filter(({ id }) => id !== begun.id);
    return others.some(isOnItsWay) ? others : [];
  });
}

/**
 * Shows a trade on its coin until the returned function says how it ended. A buy joins the buys still on their way there;
 * any other trade takes the place of what the coin shows. An end nobody could say at first (`unknown`) may still be
 * followed by the real one.
 */
export function showTrade(shown: ShownTrade): TradeShow {
  const id = ++last;
  let settle!: (end: TradeEnd) => void;
  const ended = new Promise<TradeEnd>((resolve) => { settle = resolve; });
  const begun: OwnTrade = { ...shown, id, at: ++news, end: null, late: false, ended };
  const change = (next: Partial<OwnTrade>) => changeShown(begun, next);
  tell(begun, (trades) => shown.side === "buy" && trades.some((trade) => isOnItsWay(trade) && trade.side === "buy") ? [...trades, begun] : [begun]);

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
    else if (why) change({ end: how, why, late: false, at: ++news });
    else dropShown(begun);
    setTimers([setTimeout(() => leaveCoin(begun), how === "confirmed" ? DONE_MS : REASON_MS)]);
  };
  watch();
  return end;
}
