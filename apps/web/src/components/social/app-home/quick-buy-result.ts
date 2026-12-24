import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { followTrade, walletPaid } from "../trade/trade-settlement.ts";
import type { QuickBuyJob, QuickBuyOutcome } from "./QuickBuyRunner";
import { buyReceipt, notTraded, showFailedTrade, showTradeReceipt } from "./trade-receipt-toast.tsx";

const BUY_FAILED = "It failed on Sui. You can try again.";

/** How a tap ended, in its toast; a buy that was only sent is followed until Sui settles it. */
export function showBuyResult(job: QuickBuyJob, outcome: Extract<QuickBuyOutcome, { kind: "ok" | "failed" | "cancelled" }>, onShown: () => void): void {
  const { symbol } = job.buy.action.coin;
  if (outcome.kind === "failed" || outcome.kind === "cancelled") {
    // Nobody can say yet whether an unsure one was bought.
    const unsure = outcome.kind === "failed" && outcome.unsure;
    showToast(unsure ? `${symbol}: ${outcome.message}` : notTraded("buy", symbol, outcome.message), { tone: outcome.kind === "failed" ? "error" : "neutral", id: job.toast, onShown });
    return;
  }
  const started = buyReceipt(job.buy);
  const receipt = { ...started, id: job.toast, digest: outcome.digest, paid: outcome.paid ?? started.paid };
  showTradeReceipt({ ...receipt, status: outcome.sent ? "pending" : "confirmed", onShown });
  if (!outcome.sent || !outcome.recheck) return;
  // Its runner is gone long before a slow buy settles, so the shell follows it.
  void followTrade(outcome.recheck, job.isCurrentViewer).then((now) => {
    if (now === "pending" || !job.isCurrentViewer()) return job.show("unknown");
    const settled = () => job.show(now, BUY_FAILED, walletPaid(outcome.paid));
    if (now === "confirmed") showTradeReceipt({ ...receipt, status: "confirmed", onShown: settled });
    else showFailedTrade(job.toast, outcome.digest, diagnosticMessage(notTraded("buy", symbol, BUY_FAILED), { code: "execution_failed" }), settled);
  });
}
