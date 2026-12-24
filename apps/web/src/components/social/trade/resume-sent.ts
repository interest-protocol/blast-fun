import { showTrade } from "#web/components/blast-feel/trade-show.ts";

import { FAILED_ON_SUI, notTraded, showFailedTrade, showTradeReceipt, showTradeStarted } from "../app-home/trade-receipt-toast.tsx";
import { sentTradeCheck } from "./batch-send.ts";
import { adoptSentTrades, type SentTrade } from "./sent-trades.ts";
import type { TradeKit, TradeSettlement } from "./trade-kit.ts";
import { followTrade } from "./trade-settlement.ts";

/** Trades sent before the page was loaded again: their coins show them, and say how they ended. */
export async function resumeSentTrades(kit: Pick<TradeKit, "batch">): Promise<void> {
  const deps = await kit.batch();
  const wallet = "refused" in deps ? null : await deps.wallet();
  if ("refused" in deps || !wallet) return;
  for (const sent of adoptSentTrades(wallet.address)) {
    const tell = shownTrades(wallet.address, sent, deps.canSubmit);
    const check = sentTradeCheck(deps.client(), wallet.address, sent, deps.moved);
    // Most ended while the page was away.
    void check().then((now) => now === "pending" ? followTrade(check, deps.canSubmit) : now).then(tell);
  }
}

function shownTrades(wallet: string, { coins, digest }: SentTrade, isCurrentViewer: () => boolean): (now: TradeSettlement) => void {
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
      else if (now === "failed") showFailedTrade({ ...receipt, message: notTraded(side, coin.symbol, FAILED_ON_SUI), onShown: () => show("failed", FAILED_ON_SUI) });
      else showTradeReceipt({ ...receipt, status: now, onShown: () => show(now === "pending" ? "unknown" : now) });
    }
  };
}
