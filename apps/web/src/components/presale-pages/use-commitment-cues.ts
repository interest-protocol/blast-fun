import { useEffect, useEffectEvent, useState } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";
import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { solidFresh, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { mayBeOwnCommitment } from "#web/components/social/app-home/own-trades.ts";
import { tabActivityHints } from "#web/components/social/home/activity-hints.ts";
import type { FreshnessHint } from "#web/components/social/home/feed-freshness.ts";

type FundingSale = Pick<SocialPresaleSummary, "presale_id" | "phase" | "quote_type" | "quote_decimals" | "quote_symbol">;

/** The same activity-only subscription works for a sale page or all Home's featured slides. */
export function useCommitmentCues(sales: readonly FundingSale[]): ReadonlyMap<string, SolidCue> {
  const [latest, setLatest] = useState<ReadonlyMap<string, SolidCue>>(() => new Map());
  const enabled = sales.some((sale) => sale.phase === "open");
  const receive = useEffectEvent((commitment: NonNullable<FreshnessHint["commitment"]>, visibleSince: number) => {
    const sale = sales.find((item) => item.presale_id === commitment.presaleId && item.phase === "open");
    if (!sale || coinKey(sale.quote_type) !== coinKey(commitment.quoteType)) return;
    if (!solidFresh(commitment.timestampMs, Date.now(), visibleSince)) return;
    const trader = mayBeOwnCommitment(sale.presale_id) ? null : undefined;
    const amount = solidNativeAmount(commitment.quoteAtoms, sale.quote_decimals, sale.quote_symbol);
    if (!amount) return;
    setLatest((previous) => {
      const prior = previous.get(sale.presale_id);
      if (prior && compareEventCursors(prior.cursor, commitment.cursor) >= 0) return previous;
      const next = new Map([...previous].filter(([id]) => sales.some((item) => item.presale_id === id)));
      next.set(sale.presale_id, { cursor: commitment.cursor, kind: "commit", amount, trader, fresh: true });
      return next;
    });
  });

  useEffect(() => {
    if (!enabled) return;
    const hints = tabActivityHints();
    let visibleSince = Date.now();
    const startVisibility = () => { visibleSince = Date.now(); };
    const stop = hints?.subscribeHints(({ commitment }) => {
      if (commitment && !document.hidden) receive(commitment, visibleSince);
    });
    const stopDemand = hints?.subscribe("solid-commitments", () => {}, () => false);
    document.addEventListener("visibilitychange", startVisibility);
    return () => {
      document.removeEventListener("visibilitychange", startVisibility);
      stop?.();
      stopDemand?.();
    };
  }, [enabled]);
  return latest;
}
