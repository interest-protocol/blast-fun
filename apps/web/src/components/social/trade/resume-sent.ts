import { showTrade, type TradeEnd } from "#web/components/blast-feel/trade-show.ts";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";

import { claimOwnTrade, dropOwnTrade, tradeToastId } from "../app-home/own-trades.ts";
import { FAILED_ON_SUI, notTraded, showFailedTrade, showLostTrade, showManyEnded, showManySold, showTradeReceipt, showTradeStarted } from "../app-home/trade-receipt-toast.tsx";
import { lookForWalletTrades } from "#web/components/launchpad/trade/open-trade.ts";

import { sentTradeCheck } from "./batch-send.ts";
import { adoptSentTrades, type SentTrade } from "./sent-trades.ts";
import { followLateSwap } from "./late-swaps.ts";
import type { TradeKit, TradeLook } from "./trade-kit.ts";
import { followTrade, NOBODY_KNOWS, readTradeSettlement } from "./trade-settlement.ts";

/** Says how a trade on a curve ended that nobody's page is there for. */
export type TellCurveTrade = (trade: Readonly<{ digest: string; side: "buy" | "sell" }>, end: "confirmed" | "failed") => void;
type Resume = Readonly<{ kit: Pick<TradeKit, "batch">; wanted: () => boolean; /** Another window sent them, and shows its own one-tap trades: only what a form has to warn of. */ swaps: boolean; tell?: TellCurveTrade }>;

/**
 * Trades sent before the page was loaded again: their coins show them, and say how they ended. The forms warn of a swap.
 * A wallet that cannot be read yet is asked again while `wanted`.
 */
export async function resumeSentTrades(kit: Pick<TradeKit, "batch">, wanted: () => boolean = () => true, swaps = false, tell?: TellCurveTrade): Promise<void> {
  const resume = () => resumeOnce({ kit, wanted, swaps, tell });
  if (await resume().catch(() => "pending") === "pending") await followTrade(resume, wanted);
}

async function resumeOnce({ kit, wanted, swaps, tell: tellCurve }: Resume): Promise<"resumed" | "pending"> {
  const deps = await kit.batch();
  if ("refused" in deps) return "pending";
  const address = (await deps.wallet())?.address;
  if (!address || !wanted()) return "pending";
  lookForWalletTrades(address, (digest) => readTradeSettlement(deps.client(), digest), deps.canSubmit, (trade, end) => {
    deps.moved();
    tellCurve?.(trade, end);
  });
  for (const sent of adoptSentTrades(address, swaps)) {
    const check = sentTradeCheck(deps.client(), address, sent, deps.moved);
    if (sent.swap) {
      void followLateSwap(address, check, true)();
      continue;
    }
    const tell = (sent.sellAll ? shownSales : shownTrades)(address, sent, deps.canSubmit);
    // Most ended while the page was away.
    void check().then((now) => now === "pending" ? followTrade(check, deps.canSubmit) : now).then(tell);
  }
  return "resumed";
}

function shownTrades(wallet: string, { coins, digest }: SentTrade, isCurrentViewer: () => boolean): (now: TradeLook) => void {
  const trades = coins.map((trade) => {
    const { side, coin, symbol, iconUrl, amount } = trade;
    const show = showTrade({ ...trade, wallet });
    const receipt = { coin: { coinType: coin, symbol, iconUrl }, side, ...(side === "buy" ? { paid: amount } : {}) };
    return { show, receipt: { ...receipt, digest, id: showTradeStarted({ ...receipt, ...(side === "sell" ? { share: amount } : {}) }, isCurrentViewer) } };
  });
  return (now) => {
    for (const { show, receipt } of trades) {
      const { side, coin } = receipt;
      if (!isCurrentViewer()) show("unknown");
      else if (now === "gone") showLostTrade({ ...receipt, onShown: () => show("unknown", NOBODY_KNOWS.message) });
      else if (now === "failed") showFailedTrade({ ...receipt, message: notTraded(side, coin.symbol, FAILED_ON_SUI), onShown: () => show("failed", FAILED_ON_SUI) });
      else showTradeReceipt({ ...receipt, status: now, onShown: () => show(now === "pending" ? "unknown" : now) });
    }
  };
}

/** What each coin of a sale says once it ended. */
const SALE_WORDS: Readonly<Record<TradeLook, readonly [end: TradeEnd, why?: string]>> = {
  pending: ["unknown"], confirmed: ["confirmed"], failed: ["failed", FAILED_ON_SUI], gone: ["unknown", NOBODY_KNOWS.message],
};

/** The coins of a Sell all, dozens at times, have one message; each coin still has its own words. */
function shownSales(wallet: string, { coins, digest }: SentTrade, isCurrentViewer: () => boolean): (now: TradeLook) => void {
  const id = tradeToastId(digest);
  const sales = coins.map((sale) => ({ show: showTrade({ ...sale, wallet }), claim: tradeToastId(digest, sale.coin), coin: sale.coin }));
  // The live tape leaves these sales to the message.
  for (const { claim, coin } of sales) claimOwnTrade(claim, coin, "sell");
  showManySold({ id, coins: coins.length, status: "pending", digest });
  return (now) => {
    if (!isCurrentViewer()) {
      dismissToast(id);
      for (const { show } of sales) show("unknown");
      return;
    }
    if (now !== "pending") showManyEnded({ id, coins: coins.length, digest, end: now });
    for (const { show, claim } of sales) {
      if (now === "failed") dropOwnTrade(claim);
      show(...SALE_WORDS[now]);
    }
  };
}
