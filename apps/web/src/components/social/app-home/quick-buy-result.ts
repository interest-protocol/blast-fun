import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import type { PressEnd } from "../trade/trade-rounds.ts";
import { followTrade, NOBODY_KNOWS, walletPaid } from "../trade/trade-settlement.ts";
import type { RowBuy } from "./phone-home-model";
import { buyReceipt, FAILED_ON_SUI, notTraded, showFailedTrade, showLostTrade, showNotTraded, showTradeReceipt } from "./trade-receipt-toast.tsx";

/** One ⚡ tap: the row's coin and what it buys. */
export type QuickBuyJob = Readonly<{
  key: string; buy: RowBuy; walletAddress: string; isCurrentViewer: () => boolean; href?: string; show: TradeShow;
  /** The press's toast (`showTradeStarted`). */
  toast: string;
  /** Opens the coin's own form, which can ask before a second buy. */
  openForm: () => void;
}>;

/** How a tap ended, in its toast; a buy that was only sent is followed until Sui settles it. */
export function showBuyResult(job: QuickBuyJob, end: Extract<PressEnd, { kind: "ok" | "failed" | "cancelled" }>, onShown: () => void): void {
  const { symbol } = job.buy.action.coin;
  if (end.kind !== "ok") {
    const repeat = end.kind === "failed" && end.repeat;
    return showNotTraded({ id: job.toast, side: "buy", symbol, end, onShown, ...(repeat && { action: { label: `Open ${symbol}`, onClick: job.openForm } }) });
  }
  const started = buyReceipt(job.buy);
  const receipt = { ...started, id: job.toast, digest: end.digest, paid: end.paid ?? started.paid };
  showTradeReceipt({ ...receipt, status: end.sent ? "pending" : "confirmed", onShown });
  if (!end.sent) return;
  void followTrade(end.recheck, job.isCurrentViewer).then((now) => {
    if (now === "pending" || !job.isCurrentViewer()) return job.show("unknown");
    if (now === "gone") return showLostTrade({ ...receipt, onShown: () => job.show("unknown", NOBODY_KNOWS.message) });
    const settled = () => job.show(now, FAILED_ON_SUI, walletPaid(end.paid));
    if (now === "confirmed") showTradeReceipt({ ...receipt, status: "confirmed", onShown: settled });
    else showFailedTrade({ ...receipt, message: diagnosticMessage(notTraded("buy", symbol, FAILED_ON_SUI), { code: "execution_failed" }), onShown: settled });
  });
}
