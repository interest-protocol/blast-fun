import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { dropOpenTrade, followTapTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { walletPaid } from "../trade/trade-settlement.ts";
import type { QuickBuyJob, QuickBuyOutcome } from "./QuickBuyRunner";
import { buyReceipt, notTraded, showFailedTrade, showTradeReceipt } from "./trade-receipt-toast.tsx";

const BUY_FAILED = "It failed on Sui. You can try again.";
const LEFT = "Couldn’t follow the buy. See your activity before trying again.";
/** Whose buy buttons these are: a page's, or the wallet's in the shell, which also changes with the window's width. */
export type BuyOwner = "page" | "shell";
/** Why a buy that still waited was not sent, by whose it was. */
export const LEFT_IN_LINE: Readonly<Record<BuyOwner, string>> = {
  page: "You left the page before its turn. Nothing was sent.",
  shell: "The screen changed before its turn. Nothing was sent. Try again.",
};

/** What a buy says on its coin, and whether it still waits for its turn. */
export function followTurn(say: TradeShow): Pick<QuickBuyJob, "show" | "waits"> {
  let waits = false;
  return {
    show: (now, why, money) => {
      waits = now === "waiting";
      say(now, why, money);
    },
    waits: () => waits,
  };
}

/** Ends a curve buy whose owner is gone: one that still waits was not sent, any other may have been. */
export function showLeftBuy({ buy, isCurrentViewer, show, toast, waits }: Pick<QuickBuyJob, "buy" | "isCurrentViewer" | "show" | "toast" | "waits">, owner: BuyOwner): void {
  const unsent = LEFT_IN_LINE[owner];
  const { end, why, message, code } = waits()
    ? { end: "failed", why: unsent, message: notTraded("buy", buy.action.coin.symbol, unsent), code: "not_sent" } as const
    : { end: "unknown", why: LEFT, message: LEFT, code: "quick_buy_left" } as const;
  show(end, why);
  if (isCurrentViewer()) showToast(diagnosticMessage(message, { code }), { tone: "error", id: toast });
  else dismissToast(toast);
}

/** How a tap ended, in its toast; a buy that was only sent is followed until Sui settles it. */
export function showBuyResult(job: QuickBuyJob, outcome: Extract<QuickBuyOutcome, { kind: "ok" | "failed" | "cancelled" }>, onShown: () => void): void {
  const { launch_id: launchId, symbol } = job.buy.action.coin;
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
  void followTapTrade(outcome.digest, outcome.recheck, job.isCurrentViewer).then((now) => {
    if (now === "pending" || !job.isCurrentViewer()) return job.show("unknown");
    dropOpenTrade({ launchId, address: job.walletAddress }, outcome.digest);
    const settled = () => job.show(now, BUY_FAILED, walletPaid(outcome.paid));
    if (now === "confirmed") showTradeReceipt({ ...receipt, status: "confirmed", onShown: settled });
    else showFailedTrade(job.toast, outcome.digest, diagnosticMessage(notTraded("buy", symbol, BUY_FAILED), { code: "execution_failed" }), settled);
  });
}
