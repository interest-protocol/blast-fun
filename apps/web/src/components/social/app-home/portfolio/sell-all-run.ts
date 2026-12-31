import { countWords } from "@blast/core/lib/format.ts";
import type { TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { headerAmount } from "#web/components/blast-ui/header-figures.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";

import type { SaleStop, SellAllEnd, SellAllInput, SellAllStep } from "../../trade/sell-all-send.ts";
import { followTrade } from "../../trade/trade-settlement.ts";
import type { QuickPay } from "../app-home-model";
import { claimOwnTrade, dropOwnTrade } from "../own-trades.ts";
import { showManyEnded, showManySold, showNoneSold } from "../trade-receipt-toast.tsx";
import { saleKey } from "./portfolio-model.ts";
import { REASON_WORDS, type SellAllPick, type SellAllSource } from "./sell-all-model.ts";
import type { ManySale, usePortfolioSales } from "./use-portfolio-sales.tsx";

export type SellAllRun = Readonly<{
  sellAll: (input: SellAllInput) => Promise<SellAllEnd>;
  queue: Pick<ReturnType<typeof usePortfolioSales>, "endPress" | "onManySold" | "reserve" | "setManySale">;
  source: Pick<SellAllSource, "address" | "owner" | "readAt" | "slippageBps">;
  payout: QuickPay;
  picks: readonly SellAllPick[];
  sameViewer: () => boolean;
  /** Sell all is on screen (`SellAllInput`). */
  isOpen?: () => boolean;
}>;

/** The message of a sale under way, for a trader who left its page. */
export const showSaleStarted = ({ id, coins }: Pick<ManySale, "id" | "coins">) => showManySold({ id, coins: coins.length, status: "pending", digest: null });

/** Why each coin that stayed did, by coin type, and what stopped the sale. */
export type SellAllResult = Readonly<{ kept: ReadonlyMap<string, TradeBatchReason>; stopped: SaleStop | null }>;

/**
 * One press of Sell all, to its receipt. Until then its page says how it goes (`SellAllPanel`). It outlives the page it was pressed on: the shell's queue
 * holds the coins, so no other Sell can take them meanwhile. Null when another account has taken over.
 */
export async function runSellAll({ sellAll, queue, source, payout, picks, sameViewer, isOpen }: SellAllRun): Promise<SellAllResult | null> {
  const { owner, address, readAt, slippageBps } = source;
  const kept = new Map<string, TradeBatchReason>();
  // A coin already being sold on its own stays out of this sale.
  const ours = picks.filter(({ coin }) => {
    if (queue.reserve(saleKey(owner, coin.coinType))) return true;
    kept.set(coin.coinType, "try_again");
    return false;
  });
  if (ours.length === 0) return { kept, stopped: null };

  const id = `sell-all:${crypto.randomUUID()}`;
  const claimOf = (coinType: string) => `${id}:${coinType}`;
  const sale = { id, owner, payout, coins: ours.map(({ coin }) => coin.coinType) };
  const onStep = (step: SellAllStep) => {
    queue.setManySale({ ...sale, step });
    // The live tape leaves these sales to the receipt.
    if (step.phase === "selling") for (const coinType of sale.coins) claimOwnTrade(claimOf(coinType), coinType, "sell");
  };
  queue.setManySale({ ...sale, step: null });
  const end = await sellAll({
    payout, slippageBps, walletAddress: address, onStep, isOpen,
    coins: ours.map(({ coin: { coinType, symbol, atoms }, estimate: { minOut, launchId } }) => ({ coinType, symbol, atoms, minOut, ...(launchId ? { launchId } : {}) })),
  });

  const landed = new Set(end.sold);
  const onTheirWay = new Set(end.stopped?.kind === "unsettled" ? end.stopped.coins : []);
  for (const [coinType, reason] of end.kept) kept.set(coinType, reason);
  for (const coinType of sale.coins) if (!landed.has(coinType) && !onTheirWay.has(coinType)) dropOwnTrade(claimOf(coinType));

  const opens = sale.coins.map((coinType) => queue.endPress(saleKey(owner, coinType)));
  const open = () => { for (const each of opens) each(); };
  queue.setManySale(null);
  queue.onManySold(owner, ours.filter(({ coin }) => landed.has(coin.coinType)).map(({ coin }) => coin), readAt);
  // Another wallet of the same account still hears how the sale ended.
  if (!sameViewer()) {
    dismissToast(id);
    open();
    return null;
  }
  const stayed = ours.filter(({ coin }) => !landed.has(coin.coinType) && !onTheirWay.has(coin.coinType));
  tellEnd({ id, payout, end, sub: keptWords(stayed, kept), onShown: open });
  if (end.stopped?.kind === "unsettled") void followSale(id, end.sold.length, end.stopped, sameViewer);
  return { kept, stopped: ofTheRest(end, stayed.length) };
}

/** Why a sale stopped, once coins of it were sold: "Nothing was sent" is then true of the others alone. */
function ofTheRest({ sold, stopped }: SellAllEnd, others: number): SaleStop | null {
  if (!stopped || stopped.kind === "unsettled" || sold.length === 0) return stopped;
  const rest = others === 1 ? "The other one" : `The other ${others}`;
  return { ...stopped, message: `${countWords(sold.length, "coin", "coins")} sold. ${rest}: ${stopped.message}` };
}

/** The toast of a sale Sui had not shown yet says how it ended, whatever is on screen by then. */
async function followSale(id: string, soldBefore: number, { coins, digest, check }: Extract<SaleStop, { kind: "unsettled" }>, sameViewer: () => boolean): Promise<void> {
  const end = await followTrade(check, sameViewer);
  if (end === "pending") return;
  // Coins sold before one that did not land keep their own receipt.
  if (end === "confirmed" || soldBefore === 0) showManyEnded({ id, coins: soldBefore + coins.length, digest, end });
  else showManyEnded({ id: digest, coins: coins.length, digest, end });
}

/** "DRIFT kept: price moved", "3 coins kept". */
function keptWords(stayed: readonly SellAllPick[], kept: SellAllResult["kept"]): string | undefined {
  const [first] = stayed;
  if (!first) return undefined;
  const reason = kept.get(first.coin.coinType);
  if (stayed.length > 1) return `${stayed.length} coins kept`;
  return `${first.coin.symbol} kept${reason ? `: ${REASON_WORDS[reason].toLowerCase()}` : ""}`;
}

/** A wallet that pays its own network fees can pay more than its dust brings. */
const feesOver = (received: bigint, payout: QuickPay) => received < 0n ? `Network fees cost ${headerAmount(-received, quickPayCoin(payout))} more than it brought` : undefined;

/** The toast that was up from the press now says how it ended, and the coins can be sold again. */
function tellEnd({ id, payout, end, sub, onShown }: Readonly<{ id: string; payout: QuickPay; end: SellAllEnd; sub: string | undefined; onShown: () => void }>): void {
  const { stopped } = end;
  if (end.sold.length > 0) {
    const going = stopped?.kind === "unsettled" ? `${stopped.coins.length} more on the way` : undefined;
    return showManySold({ id, coins: end.sold.length, status: "confirmed", digest: end.digest, received: end.received < 0n ? undefined : headerAmount(end.received, quickPayCoin(payout)), sub: [going, feesOver(end.received, payout), sub].filter(Boolean).join(", ") || undefined, onShown });
  }
  if (stopped?.kind === "unsettled") return showManySold({ id, coins: stopped.coins.length, status: "pending", digest: stopped.digest, sub, onShown });
  if (stopped?.kind === "failed") return showNoneSold({ id, digest: stopped.digest ?? null, message: stopped.message, onShown });
  showToast(stopped?.message ?? "Nothing was sold", { tone: "neutral", id, sub: stopped ? undefined : sub, onShown });
}
