import { useEffect, useEffectEvent } from "react";

import { anyUnsoughtTrade, onOpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
import type { useToast } from "#web/components/blast-ui/Toasts.tsx";

import { tradeToastId } from "../app-home/own-trades.ts";
import { loadResume } from "./load-trade.ts";
import type { TellCurveTrade } from "./resume-sent.ts";
import { anySentTrade, onSentTrades } from "./sent-trades.ts";
import type { TradeKit } from "./trade-kit.ts";

/**
 * Finds out how the wallet's sent trades ended that nobody on this page is on: ones from before the page was loaded, a
 * form's swap another window sent, and a trade on a curve whose page is gone. The code comes only when there is one.
 */
export function useResumeTrades(kit: Pick<TradeKit, "batch">, readyViewer: string | null, toast: ReturnType<typeof useToast>): void {
  const tell: TellCurveTrade = useEffectEvent(({ digest, side }, end) => {
    const id = tradeToastId(digest);
    if (end === "failed") toast("Trade failed on Sui", { id, tone: "error", sub: "No coins were traded.", transaction: { digest, status: "confirmed", side } });
    else toast("Trade confirmed", { id, transaction: { digest, status: end, side } });
  });
  useEffect(() => {
    if (readyViewer === null) return;
    let here = true;
    const resume = (swaps: boolean) => {
      const wanted = () => here && (anySentTrade(swaps) || anyUnsoughtTrade());
      if (wanted()) void loadResume().then(({ resumeSentTrades }) => resumeSentTrades(kit, wanted, swaps, (trade, end) => tell(trade, end))).catch(() => undefined);
    };
    resume(false);
    const later = () => resume(true);
    const stops = [onSentTrades(later), onOpenTrade(later)];
    return () => {
      here = false;
      for (const stop of stops) stop();
    };
  }, [kit, readyViewer]);
}
