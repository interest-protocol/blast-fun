"use client";

import { playFeel } from "#web/components/blast-feel/feel-play.ts";
import { ownTrades, TRADE_VERBS, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { dismissToast, hasActiveToast } from "#web/components/blast-ui/toast-actions.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { coinTellsTrade } from "../trade-flights.ts";
import { claimOwnTrade, dropOwnTrade, tradeToastId } from "./own-trades.ts";
import type { RowBuy } from "./phone-home-model";
import type { QuickBuyJob } from "./QuickBuyRunner";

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

/** A second press while the first is on its way does nothing, and says so. */
export function alreadyTrading(side: Side, symbol: string): void {
  showToast(`Already ${TRADE_VERBS[side].pending.toLowerCase()} ${symbol}. One press is enough.`, { tone: "neutral", id: "already-trading" });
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

/** The trade of this very press, while the coin itself tells it in sight of the trader: a message would say it twice. */
function toldByCoin(press: string): OwnTrade | undefined {
  const trade = [...ownTrades.getState().values()].find((each) => pressOf(each) === press);
  return trade && coinTellsTrade(trade.coin) ? trade : undefined;
}

/** The presses with no message so far, because the coin tells them. */
const untold = new Set<string>();
/** The buys that ended without one, by their transaction, for as long as the curve may still say what it gave back. */
const toldOnCoin = new Set<string>();
/** Longer than the runner of a curve buy waits for that (`SETTLE_MS`), and than the coin tells the buy. */
const CHANGE_MS = 20_000;

/** Presses of a trade that no coin shows. */
let unshown = 0;
/** The last press on each coin and side: its toast, and whether its viewer is still here. */
const lastPress = new Map<string, Readonly<{ id: string; isCurrentViewer: () => boolean }>>();

/**
 * The toast of a one-tap trade from the press on: `Buying MOON for 10 SUI`. Returns its id: the result takes its
 * place, and a trade that ends with no toast of its own closes it with `dismissToast(id)`. Each press has its own, so
 * the end of an older trade never touches a newer one; a new press clears what the last one left. While the coin tells
 * its own trade (`showTrade`, called first) there is none, until nobody can say how it ended. It follows that trade: one
 * that stands in line says `Waiting to buy MOON for 10 SUI`.
 */
export function showTradeStarted({ coin, side, paid, share }: Pick<Receipt, "coin" | "side" | "paid" | "share">, isCurrentViewer: () => boolean): string {
  const key = `${side}:${coin.coinType}`;
  const last = lastPress.get(key);
  if (last) {
    dismissToast(last.id);
    untold.delete(last.id);
  }
  const shown = coinKey(coin.coinType) ?? coin.coinType;
  const trade = [...ownTrades.getState().values()].findLast((each) => each.coin === shown && each.side === side);
  const id = trade ? pressOf(trade) : `trade-press:unshown-${++unshown}`;
  lastPress.set(key, { id, isCurrentViewer });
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
    if (end === "unknown" && silent && isCurrentViewer()) show();
  });
  return id;
}

/** Hears when a trade on its way begins to wait in line, and when its turn comes. */
function followTurn({ id }: OwnTrade, tell: (waiting: boolean) => void): void {
  let waits = false;
  const stop = ownTrades.subscribe((trades) => {
    const now = [...trades.values()].find((each) => each.id === id);
    if (!now || now.end) return stop();
    if (Boolean(now.waiting) === waits) return;
    waits = !waits;
    tell(waits);
  });
}

/** After a sign-out or a change of account: closes the toasts of the presses the last viewer made. */
export function dismissLeftTrades(): void {
  for (const [key, press] of lastPress) {
    if (press.isCurrentViewer()) continue;
    dismissToast(press.id);
    lastPress.delete(key);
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

/** What a buy really paid, by its transaction, where that was not what the tap asked for. */
const paidInstead = new Map<string, string>();

/** The curve took less than the tap asked for, and gave the rest back: its receipt says so from now on. */
export function correctPaid({ buy, toast, isCurrentViewer }: Pick<QuickBuyJob, "buy" | "toast" | "isCurrentViewer">, digest: string, paid: string): void {
  const id = tradeToastId(digest);
  paidInstead.set(digest, paid);
  // The coin says it too, for as long as it tells the trade.
  const missed = toldOnCoin.delete(digest) && !toldByCoin(toast) && isCurrentViewer();
  if (missed || hasActiveToast(id)) showTradeReceipt({ ...buyReceipt(buy), id, digest, status: "confirmed" });
}

/**
 * The toast of a one-tap trade that reached Sui: what was traded, and its transaction. A confirmed one the coin tells
 * itself has only its sound, unless a message about it is there already: that one says how it ended.
 */
export function showTradeReceipt({ id, coin, side, status, digest, paid, amount, onShown }: Receipt) {
  // This receipt is the trader's own proof of the trade, so the live tape leaves it to the receipt even
  // if the feed reports the fill without naming a wallet (`own-trades.ts`).
  const receiptId = digest ? tradeToastId(digest) : id;
  claimOwnTrade(receiptId, coin.coinType, side);
  untold.delete(id);
  if (status === "confirmed" && !hasActiveToast(id) && !hasActiveToast(receiptId) && toldByCoin(id)) {
    if (digest && side === "buy") {
      toldOnCoin.add(digest);
      setTimeout(() => toldOnCoin.delete(digest), CHANGE_MS);
    }
    playFeel({ kind: side }, digest ? { id: digest } : undefined);
    onShown?.();
    return;
  }
  if (receiptId !== id && hasActiveToast(id)) dismissToast(id);
  const { title, titleContent } = tradeWords(side, status, coin, { paid: paidInstead.get(digest ?? "") ?? paid, amount });
  showToast(title, { id: receiptId, titleContent, transaction: { digest, status, side, coin }, onShown });
}

/** Coins sold together: `Selling 7 coins`, then `Sold 7 coins for 3,038 SUI`. `sub` names what stayed. */
export function showManySold({ id, coins, status, digest, received, sub, onShown }: Pick<Receipt, "id" | "status" | "digest" | "onShown"> & Readonly<{ coins: number; received?: string; sub?: string }>) {
  const title = `${TRADE_VERBS.sell[status]} ${coins} ${coins === 1 ? "coin" : "coins"}`;
  const titleContent = <>{title}{received && <PaidWith paid={received} />}</>;
  showToast(title, { id, titleContent, sub, transaction: { digest, status, side: "sell" }, onShown, ...(digest === null ? { life: Infinity } : {}) });
}

/** A one-tap trade that was sent and failed on Sui: its toast now says so, with the same link. */
export function showFailedTrade(id: string, digest: string | null, message: string, onShown?: () => void) {
  const receiptId = digest ? tradeToastId(digest) : id;
  dropOwnTrade(receiptId);
  if (receiptId !== id && hasActiveToast(id)) dismissToast(id);
  showToast(message, { tone: "error", id: receiptId, transaction: { digest, status: "confirmed" }, onShown });
}
