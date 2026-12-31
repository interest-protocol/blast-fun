"use client";

import { countWords } from "@blast/core/lib/format.ts";
import { playFeel } from "#web/components/blast-feel/feel-play.ts";
import { pressedTrades, TRADE_VERBS, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { dismissToast, hasActiveToast } from "#web/components/blast-ui/toast-actions.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import type { TradeLook } from "../trade/trade-kit.ts";
import type { PressEnd } from "../trade/trade-rounds.ts";
import { NOBODY_KNOWS } from "../trade/trade-settlement.ts";
import { coinTellsTrade } from "../trade-flights.ts";
import { claimOwnTrade, dropOwnTrade, tradeToastId } from "./own-trades.ts";
import type { RowBuy } from "./phone-home-model";

type Side = "buy" | "sell";
type Status = "confirmed" | "pending";
type ReceiptCoin = Readonly<{ coinType: string; symbol: string; iconUrl?: string | null }>;

/** What a trade's toast says before its fill is known: `Waiting to buy MOON`, `Buying MOON`, `Bought MOON for 10 SUI`, `Selling 25% of MOON`, `Sold 1,200 MOON`. */
export function tradeWords(side: Side, status: Status | "waiting", coin: ReceiptCoin, { paid, amount, share }: Readonly<{ paid?: string; amount?: string; share?: string }> = {}) {
  const verb = TRADE_VERBS[side][status];
  const what = amount
    ? <CoinAmount amount={amount} symbol={coin.symbol} coinType={coin.coinType} iconUrl={coin.iconUrl} named own />
    : <span className="coin-amount"><CoinMark coin={{ ...coin, key: coin.coinType, iconUrl: coin.iconUrl ?? null }} size={16} /> {coin.symbol}</span>;
  return { title: `${verb} ${coin.symbol}`, titleContent: <>{verb} {share && <>{share} of </>}{what}{paid && <PaidWith paid={paid} />}</> };
}

/** Why a one-tap trade did not happen, with its coin: many can be on their way at once. */
export function notTraded(side: Side, symbol: string, why: string): string {
  return `${symbol} not ${TRADE_VERBS[side].confirmed.toLowerCase()}. ${why}`;
}

const ALREADY = "already-trading";

/** A second press while the first is on its way does nothing, and says so. */
export function alreadyTrading(side: Side, symbol: string): void {
  showToast(`Already ${TRADE_VERBS[side].pending.toLowerCase()} ${symbol}. One press is enough.`, { tone: "neutral", id: ALREADY });
}

/** Why a trade that reached Sui and failed there was not made. */
export const FAILED_ON_SUI = "It failed on Sui. You can try again.";

/** A one-tap trade that sent nothing, in its own toast. A no in the wallet is calm, and nobody can say yet whether an unsure one was made. `action`: what the trader can still do. */
export function showNotTraded({ id, side, symbol, end, action, onShown }: Readonly<{ id: string; side: Side; symbol: string; end: Extract<PressEnd, { kind: "failed" | "cancelled" }>; action?: ToastOptions["action"]; onShown: () => void }>): void {
  const failed = end.kind === "failed";
  const unsure = failed && end.unsure;
  if (failed && !unsure) playFeel({ kind: "error" });
  showToast(unsure ? `${symbol}: ${end.message}` : notTraded(side, symbol, end.message), { tone: failed ? "error" : "neutral", id, action, onShown });
}

/** What a buy cost, unless the trader hides their amounts. */
function PaidWith({ paid }: Readonly<{ paid: string }>) {
  const { amountsHidden } = useShellPrefs();
  return amountsHidden ? null : <> for {paid}</>;
}

type Receipt = Readonly<{
  /** The tap's own id: a failure it left on screen under this id closes. */
  id: string;
  coin: ReceiptCoin;
  side: Side;
  status: Status;
  digest: string | null;
  /** What a buy spent, such as `10 SUI`. */
  paid?: string;
  /** How much of the coin a sale sold. */
  amount?: string;
  /** The part of the holding a sale sells, such as `25%`, before its amount is known. */
  share?: string;
  /** The receipt is on the page: the button that was busy for this trade may let go. */
  onShown?: () => void;
}>;

/** The toast of the press that began a trade. */
const pressOf = ({ id }: OwnTrade) => `trade-press:${id}`;

/** The trade of this very press, until its coin was read. */
const tradeOf = (press: string) => [...pressedTrades.getState().values()].find((each) => pressOf(each) === press);

/** The same, while the coin itself tells it in sight of the trader: a message would say it twice. */
function toldByCoin(press: string): OwnTrade | undefined {
  const trade = tradeOf(press);
  return trade && coinTellsTrade(trade.coin) ? trade : undefined;
}

/** The presses with no message so far, because the coin tells them. */
const untold = new Set<string>();

/** Presses of a trade that no coin shows. */
let unshown = 0;
/** The presses whose message may still stand, by its id: the coin and side of each, whether its viewer is still here, and whether nobody could say how it ended. */
const presses = new Map<string, Readonly<{ key: string; isCurrentViewer: () => boolean; unsure?: true }>>();

/**
 * The toast of a one-tap trade from the press on: `Buying MOON for 10 SUI`. Returns its id: the result takes its
 * place, and a trade that ends with no toast of its own closes it with `dismissToast(id)`. Each press has its own, so
 * the end of an older trade never touches a newer one; a new press clears what those that ended left on its coin. While the coin tells
 * its own trade (`showTrade`, called first) there is none, until nobody can say how it ended. It follows that trade: one
 * that stands in line says `Waiting to buy MOON for 10 SUI`.
 */
export function showTradeStarted({ coin, side, paid, share }: Pick<Receipt, "coin" | "side" | "paid" | "share">, isCurrentViewer: () => boolean): string {
  const key = `${side}:${coin.coinType}`;
  for (const [press, { key: its, unsure }] of presses) {
    // The coin still tells of it beside this one, or it may have been paid: what its message says is said nowhere else.
    if (its !== key || unsure || tradeOf(press)) continue;
    dismissToast(press);
    untold.delete(press);
    presses.delete(press);
  }
  const shown = coinKey(coin.coinType) ?? coin.coinType;
  const trade = [...pressedTrades.getState().values()].findLast((each) => each.coin === shown && each.side === side);
  const id = trade ? pressOf(trade) : `trade-press:unshown-${++unshown}`;
  presses.set(id, { key, isCurrentViewer });
  const show = (status: "waiting" | "pending" = "pending") => {
    const { title, titleContent } = tradeWords(side, status, coin, { paid, share });
    showToast(title, { id, titleContent, transaction: { digest: null, status: "pending", side }, life: Infinity });
  };
  if (trade) followTurn(trade, (waiting) => { if (hasActiveToast(id)) show(waiting ? "waiting" : "pending"); });
  const told = toldByCoin(id);
  if (!told) {
    show();
    return id;
  }
  untold.add(id);
  void told.ended.then((end) => {
    const silent = untold.delete(id) && !hasActiveToast(id);
    if (end === "unknown" && presses.has(id)) presses.set(id, { key, isCurrentViewer, unsure: true });
    if (end === "unknown" && silent && isCurrentViewer()) show();
  });
  return id;
}

/** Hears when a trade on its way begins to wait in line, and when its turn comes. */
function followTurn({ id }: OwnTrade, tell: (waiting: boolean) => void): void {
  let waits = false;
  const stop = pressedTrades.subscribe((trades) => {
    const now = trades.get(id);
    if (!now || now.end) return stop();
    if (Boolean(now.waiting) === waits) return;
    waits = !waits;
    tell(waits);
  });
}

/** After a sign-out or a change of account: closes the toasts of the presses the last viewer made. */
export function dismissLeftTrades(): void {
  for (const [press, { isCurrentViewer }] of presses) {
    if (isCurrentViewer()) continue;
    dismissToast(press);
    dismissToast(ALREADY);
    presses.delete(press);
  }
}

/** What a tap's toast says is bought, and for how much. */
export function buyReceipt({ action: { coin }, amount, pill }: RowBuy) {
  return {
    coin: { coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url },
    side: "buy",
    paid: `${amount} ${pill.coin}`,
  } as const;
}

/**
 * The toast of a one-tap trade that reached Sui: what was traded, and its transaction. A confirmed one the coin tells
 * itself has only its sound, unless a message about it is there already: that one says how it ended.
 */
export function showTradeReceipt({ id, coin, side, status, digest, paid, amount, onShown }: Receipt) {
  // This receipt is the trader's own proof of the trade, so the live tape leaves it to the receipt even
  // if the feed reports the fill without naming a wallet (`own-trades.ts`).
  const receiptId = digest ? tradeToastId(digest, coin.coinType) : id;
  claimOwnTrade(receiptId, coin.coinType, side);
  untold.delete(id);
  if (status === "confirmed" && !hasActiveToast(id) && !hasActiveToast(receiptId) && toldByCoin(id)) {
    playFeel({ kind: side }, digest ? { id: digest } : undefined);
    onShown?.();
    return;
  }
  if (receiptId !== id && hasActiveToast(id)) dismissToast(id);
  const { title, titleContent } = tradeWords(side, status, coin, { paid, amount });
  showToast(title, { id: receiptId, titleContent, transaction: { digest, status, side, coin }, onShown });
}

/** Coins sold together: `Selling 7 coins`, then `Sold 7 coins for 3,038 SUI`. `sub` names what stayed. */
export function showManySold({ id, coins, status, digest, received, sub, onShown }: Pick<Receipt, "id" | "status" | "digest" | "onShown"> & Readonly<{ coins: number; received?: string; sub?: string }>) {
  const title = `${TRADE_VERBS.sell[status]} ${countWords(coins, "coin", "coins")}`;
  const titleContent = <>{title}{received && <PaidWith paid={received} />}</>;
  showToast(title, { id, titleContent, sub, transaction: { digest, status, side: "sell" }, onShown, ...(digest === null ? { life: Infinity } : {}) });
}

/** Why coins sold together stayed. */
export const SALE_FAILED = "The sale failed on Sui. You still have your coins.";

/** Coins that were to be sold together, and were not. */
export function showNoneSold({ id, digest, message, onShown }: Pick<Receipt, "id" | "digest" | "onShown"> & Readonly<{ message: string }>) {
  showToast(message, { tone: "error", id, transaction: { digest, status: "confirmed" }, onShown });
}

/** How coins sold together ended, once Sui says, or nobody can say any more: Sui does not know that sale, so there is no link. */
export function showManyEnded({ id, coins, digest, end }: Readonly<{ id: string; coins: number; digest: string; end: Exclude<TradeLook, "pending"> }>) {
  if (end === "confirmed") showManySold({ id, coins, status: end, digest });
  else if (end === "failed") showNoneSold({ id, digest, message: SALE_FAILED });
  else showToast(`${countWords(coins, "coin", "coins")}: ${NOBODY_KNOWS.message}`, { tone: "neutral", id });
}

/** A one-tap trade that was sent and failed on Sui: its toast now says so, with the same link. */
export function showFailedTrade({ id, coin, digest, message, onShown }: Pick<Receipt, "id" | "coin" | "digest" | "onShown"> & Readonly<{ message: string }>) {
  const receiptId = digest ? tradeToastId(digest, coin.coinType) : id;
  dropOwnTrade(receiptId);
  if (receiptId !== id && hasActiveToast(id)) dismissToast(id);
  showToast(message, { tone: "error", id: receiptId, transaction: { digest, status: "confirmed" }, onShown });
}

/** A one-tap trade that was sent, and nobody can say any more how it ended: its toast says so. Sui does not know it, so there is no link. */
export function showLostTrade({ id, coin, digest, onShown }: Pick<Receipt, "id" | "coin" | "onShown"> & Readonly<{ digest: string }>) {
  if (hasActiveToast(id)) dismissToast(id);
  showToast(`${coin.symbol}: ${NOBODY_KNOWS.message}`, { tone: "neutral", id: tradeToastId(digest, coin.coinType), onShown });
}
