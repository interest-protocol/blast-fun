/*
 * Buy mode on Home, which traders read as "Blast mode". The coins and the press controller share this: the
 * left button buys and the right one sells, on the whole coin. `BuyMode.tsx` draws it; `social/app-home/buy-mode` listens and sends.
 */

import { forgetTrade, TRADE_VERBS, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import type { PayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { splitDiagnostic } from "#web/lib/errors.ts";

/** A coin that just came or moved, in the list or on the bar, and a window just clicked back to life, take no press this long. */
export const SETTLE_MS = 500;

/** What one mouse button does on a coin. */
export type BuyModeSide = Readonly<{
  /** What each step of the hold sends, smallest first, in the words the coin shows: "Buy 2 SUI". */
  steps: readonly string[];
  /** What a sale pays out in, shown beside the coin's name. */
  into?: string;
  /** How many of the steps the wallet covers. */
  covered: number;
  /** Why a press sends nothing now, in the coin's words. */
  blocked?: string;
  send: (step: number) => void;
}>;

export type BuyModeCoin = Readonly<{
  key: string;
  /** The coin's type, which the trader's own trades go by, "" for a coin the list can only show. */
  coinType: string;
  symbol: string;
  logo?: string | null;
  /** The wallet holds some. Null while nobody read the wallet to the end: such a coin is never gray. */
  held: boolean | null;
  /** The moment the wallet stood as `held` says, 0 while nobody can say. */
  readAt: number;
  /** The coin's page: a link there is the coin itself, not a control of its own. */
  href: string;
  /** The wallet that trades, "" while it is not known. */
  wallet: string;
  /** What else a trade stands on (wallet, slippage). A press trades only while this and its side's `setting` stay the same, and not right after this changed. */
  terms: string;
  /** The amount and the coin a buy pays with, and the coin a sale pays out in. The trader sets them in the bar on the way to a coin, so the next click counts at once. */
  setting: Readonly<{ buy: string; sell: string }>;
  buy: BuyModeSide;
  sell: BuyModeSide;
  /** Takes away why the last trade failed. While there is one, a press does only that: it was made on the words. */
  clear?: () => void;
}>;

/** The wallet is being read, so nobody can say yet what it covers. */
export const READING = "Reading your balance";

/** What the coin shows over itself: the trade under the finger, on its way or done, a short note, or nothing. */
export type BuyModeView =
  | Readonly<{ side: "buy" | "sell"; text: string; into?: string; step: number; steps: number; is?: "underway" | "done" }>
  | Readonly<{ note: string; failed?: true }>
  | null;

/** What is done: "Bought 2 SUI", "Sold for 1.2 USDC", or "Sold 25%" while nobody knows what that brought in or the trader hides their amounts. Only "Bought" when other coins paid and the trader hides how much. */
function doneText({ side, amount, ...trade }: OwnTrade, amountsHidden: boolean): string {
  const verb = TRADE_VERBS[side].confirmed;
  const money = amountsHidden ? undefined : trade.money;
  if (!money && side === "buy" && trade.routed && trade.money) return verb;
  return side === "sell" && money ? `${verb} for ${money}` : `${verb} ${money ?? amount}`;
}

/** Nobody saw the trade done: it failed, or nobody can say yet, which is no failure. */
export function notDoneView({ end, why = "" }: OwnTrade): NonNullable<BuyModeView> {
  const note = splitDiagnostic(why).text;
  return end === "failed" ? { note, failed: true } : { note };
}

/** The trader's own trade, from the press to its answer: "Waiting" behind another of the wallet's, "Buying 2 SUI", "Still buying 2 SUI", then what was done or why nobody saw it done. */
export function ownTradeView(trade: OwnTrade, amountsHidden: boolean): NonNullable<BuyModeView> {
  const { side, amount, into, end, late, waiting } = trade;
  if (end && end !== "confirmed") return notDoneView(trade);
  const shown = { side, step: 0, steps: 1 };
  if (end) return { ...shown, text: doneText(trade, amountsHidden), is: "done" };
  if (waiting) return { ...shown, into, text: "Waiting", is: "underway" };
  const verb = TRADE_VERBS[side].pending;
  return { ...shown, into, text: `${late ? `Still ${verb.toLowerCase()}` : verb} ${amount}`, is: "underway" };
}

const PAID = /^(?:(.+)\s)?(\S+)\s(SUI|USDC)$/;

/** A trade's words as they are drawn: the pay coin's own mark stands in the place of its name. An amount alone has no verb. */
export function tradeWords({ text }: Pick<Exclude<BuyModeView, null | { note: string }>, "text">): Readonly<{ verb: string; pay?: PayCoin; figure?: string }> {
  const [, verb = "", figure, pay] = PAID.exec(text) ?? [];
  return figure ? { verb, figure, pay: pay as PayCoin } : { verb: text };
}

function coinLine(symbol: string, into?: string): string {
  return into ? `${symbol} for ${into}` : symbol;
}

/** What a coin says, in one line: "Sell 50% · CAT for SUI". */
export function newsLine({ symbol, view }: NonNullable<BuyModeNews>): string {
  if (!("note" in view)) return `${view.text} · ${coinLine(symbol, view.into)}`;
  return view.note.endsWith(symbol) ? view.note : `${view.note} · ${symbol}`;
}

/**
 * The coin as it takes a press now. While its trade is on its way another press only says so. Until its trade is done
 * the coin has other `terms`, so a press meant for words that just went away buys nothing.
 */
export function pressedCoin(coin: BuyModeCoin, trade: OwnTrade | undefined): BuyModeCoin {
  if (!trade || trade.end === "confirmed") return coin;
  const terms = `${coin.terms},${trade.id}`;
  if (trade.end) return { ...coin, terms, clear: () => forgetTrade(trade) };
  const blocked = `Already ${TRADE_VERBS[trade.side].pending.toLowerCase()}, one click is enough`;
  return { ...coin, terms, buy: { ...coin.buy, blocked }, sell: { ...coin.sell, blocked } };
}

/** Clocks differ: only a wallet read as it stood this long after a buy has surely seen it. */
export const SEEN_MS = 60_000;

/** A coin bought here a moment ago, while the wallet as it was read does not show it: it is held, and can be sold once it does. */
export function boughtCoin(coin: BuyModeCoin, boughtAt: number): BuyModeCoin {
  if (coin.held !== false || !boughtAt || coin.readAt > boughtAt + SEEN_MS) return coin;
  return { ...coin, held: true, sell: { ...coin.sell, blocked: coin.sell.blocked && READING } };
}

/** One coin on screen: its trades as they are now, where it stands, and what it shows. */
export type BuyModeFaceHandle = Readonly<{
  coin: () => BuyModeCoin;
  /** Its place in the page, whatever is scrolled. */
  box: () => Readonly<{ left: number; top: number }>;
  /** Since when the trader can see the amount and the pay coin it would trade with now, infinite before that. */
  setAt: () => number;
  show: (view: BuyModeView) => void;
}>;

/** The coin being pressed and what it shows, for the bar that follows it. */
export type BuyModeNews = Readonly<{ symbol: string; view: NonNullable<BuyModeView> }> | null;

/** Marks a whole coin that takes presses. */
export const BUY_MODE_COIN = "data-buy-mode-coin";
