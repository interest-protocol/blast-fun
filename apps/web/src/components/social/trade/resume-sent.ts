import { showTrade } from "#web/components/blast-feel/trade-show.ts";

import { FAILED_ON_SUI, notTraded, showFailedTrade, showLostTrade, showTradeReceipt, showTradeStarted } from "../app-home/trade-receipt-toast.tsx";
import { sentTradeCheck } from "./batch-send.ts";
import { adoptSentTrades, type SentTrade } from "./sent-trades.ts";
import type { TradeKit, TradeLook } from "./trade-kit.ts";
import { followTrade, NOBODY_KNOWS } from "./trade-settlement.ts";

/** Trades sent before the page was loaded again: their coins show them, and say how they ended. */
export async function resumeSentTrades(kit: Pick<TradeKit, "batch">): Promise<void> {
  const deps = await kit.batch();
  if ("refused" in deps) return;
  const address = (await deps.wallet())?.address;
  if (!address) return;
  for (const sent of adoptSentTrades(address)) {
    const tell = shownTrades(address, sent, deps.canSubmit);
    const check = sentTradeCheck(deps.client(), address, sent, deps.moved);
    // Most ended while the page was away.
    void check().then((now) => now === "pending" ? followTrade(check, deps.canSubmit) : now).then(tell);
  }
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
