import { normalizeStructTag } from "@mysten/sui/utils";

import type { SellAllReason } from "@blast/core/modules/social/contracts/sell-all.ts";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";

import type { SaleStop, SellAllEnd, SellAllStep } from "../../trade/sell-all-send.ts";
import type { TradeKit } from "../../trade/trade-kit.ts";
import type { QuickPay } from "../app-home-model";
import { claimOwnTrade, dropOwnTrade } from "../own-trades.ts";
import { receivedText } from "../quick-swap.ts";
import { showFailedTrade, showManySold } from "../trade-receipt-toast.tsx";
import { saleKey } from "./portfolio-model.ts";
import { REASON_WORDS, type SellAllPick, type SellAllSource } from "./sell-all-model.ts";
import type { usePortfolioSales } from "./use-portfolio-sales.tsx";

export type SellAllRun = Readonly<{
  kit: Pick<TradeKit, "sellAll">;
  queue: Pick<ReturnType<typeof usePortfolioSales>, "endPress" | "isOwner" | "nextId" | "onManySold" | "reserve" | "setManySale">;
  source: Pick<SellAllSource, "address" | "owner" | "readAt" | "slippageBps">;
  payout: QuickPay;
  picks: readonly SellAllPick[];
  sameViewer: () => boolean;
}>;

/** Why each coin that stayed did, by coin type, and what stopped the sale. */
export type SellAllResult = Readonly<{ kept: ReadonlyMap<string, SellAllReason>; stopped: SaleStop | null }>;

/**
 * One press of Sell all, from its toast to its receipt. It outlives the page it was pressed on: the shell's queue
 * holds the coins, so no other Sell can take them meanwhile. Null when another account has taken over.
 */
export async function runSellAll({ kit, queue, source, payout, picks, sameViewer }: SellAllRun): Promise<SellAllResult | null> {
  const { owner, address, readAt, slippageBps } = source;
  const kept = new Map<string, SellAllReason>();
  // A coin already being sold on its own stays out of this sale.
  const ours = picks.filter(({ coin }) => {
    if (queue.reserve(saleKey(owner, coin.coinType))) return true;
    kept.set(coin.coinType, "try_again");
    return false;
  });
  if (ours.length === 0) return { kept, stopped: null };

  const id = `sell-all:${queue.nextId()}`;
  const claimOf = (coinType: string) => `${id}:${coinType}`;
  const sale = { owner, payout, coins: ours.map(({ coin }) => coin.coinType) };
  const onStep = (step: SellAllStep) => {
    queue.setManySale({ ...sale, step });
    // The live tape leaves these sales to the receipt.
    if (step.phase === "selling") for (const coinType of sale.coins) claimOwnTrade(claimOf(coinType), coinType, "sell");
  };
  queue.setManySale({ ...sale, step: null });
  showManySold({ id, coins: ours.length, status: "pending", digest: null });
  const end = await kit.sellAll({
    payout, slippage_bps: slippageBps, walletAddress: address, onStep,
    coins: ours.map(({ coin, estimate }) => ({
      coin_type: normalizeStructTag(coin.coinType), amount: coin.atoms, min_out: estimate.minOut.toString(),
      ...(estimate.launchId ? { launch_id: estimate.launchId } : {}),
    })),
  });

  const own = new Map(ours.map(({ coin }) => [normalizeStructTag(coin.coinType), coin.coinType]));
  const landed = new Set(end.sold.map((type) => own.get(type)));
  const onTheirWay = new Set(end.stopped?.kind === "unsettled" ? end.stopped.coins.map((type) => own.get(type)) : []);
  for (const { coin_type, reason } of end.kept) kept.set(own.get(coin_type) ?? coin_type, reason);
  for (const coinType of sale.coins) if (!landed.has(coinType) && !onTheirWay.has(coinType)) dropOwnTrade(claimOf(coinType));

  const opens = sale.coins.map((coinType) => queue.endPress(saleKey(owner, coinType)));
  const open = () => { for (const each of opens) each(); };
  queue.setManySale(null);
  queue.onManySold(owner, ours.filter(({ coin }) => landed.has(coin.coinType)).map(({ coin }) => coin), readAt);
  if (!sameViewer() || !queue.isOwner(owner)) {
    dismissToast(id);
    open();
    return null;
  }
  tellEnd({ id, payout, end, stayed: ours.filter(({ coin }) => !landed.has(coin.coinType)), kept, onShown: open });
  return { kept, stopped: end.stopped };
}

/** "DRIFT kept: price moved", "3 coins kept". */
function stayedWords(stayed: readonly SellAllPick[], kept: SellAllResult["kept"], stopped: SaleStop | null): string | undefined {
  const [first] = stayed;
  if (!first) return undefined;
  if (stopped?.kind === "unsettled") return `${stayed.length} more on the way`;
  const reason = kept.get(first.coin.coinType);
  if (stayed.length > 1) return `${stayed.length} coins kept`;
  return `${first.coin.symbol} kept${reason ? `: ${REASON_WORDS[reason].toLowerCase()}` : ""}`;
}

/** The toast that was up from the press now says how it ended, and the coins can be sold again. */
function tellEnd({ id, payout, end, stayed, kept, onShown }: Readonly<{ id: string; payout: QuickPay; end: SellAllEnd; stayed: readonly SellAllPick[]; kept: SellAllResult["kept"]; onShown: () => void }>): void {
  const { stopped } = end;
  const sub = stayedWords(stayed, kept, stopped);
  if (end.sold.length > 0) {
    return showManySold({ id, coins: end.sold.length, status: "confirmed", digest: end.digest, received: receivedText(end.received.toString(), quickPayCoin(payout)), sub, onShown });
  }
  if (stopped?.kind === "unsettled") return showManySold({ id, coins: stopped.coins.length, status: "pending", digest: stopped.digest, onShown });
  if (stopped?.kind === "failed") return showFailedTrade(id, stopped.digest ?? null, stopped.message, onShown);
  showToast(stopped?.message ?? "Nothing was sold", { tone: "neutral", id, sub: stopped ? undefined : sub, onShown });
}
