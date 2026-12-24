import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { readTradeSettlement } from "#web/components/social/trade/trade-settlement.ts";

import type { TradeDirection } from "./curve-adapter";
import { dropOpenTrade, leftOpen, onOpenTrade, parseOpenTrade, settleOpenTrade, type OpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure" }>;

/**
 * A trade whose form is gone or no longer waits: before a reload, in another tab, or in this one. It is looked for on
 * Sui, so nobody pays twice for one that landed.
 */
export function useOpenTrade({ client, launchId, address, onSettled }: Readonly<{
  client: ClientWithCoreApi;
  launchId: string;
  /** Null while no wallet is known. */
  address: string | null;
  onSettled: (trade: OpenTrade, end: "confirmed" | "failed") => void;
}>): LastTrade | null {
  const text = useSyncExternalStore(onOpenTrade, () => address === null ? null : leftOpen({ launchId, address }), () => null);
  const [unsure, setUnsure] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const settled = useEffectEvent(onSettled);
  useEffect(() => {
    const trade = parseOpenTrade(text);
    if (trade === null || address === null) return undefined;
    let here = true;
    void settleOpenTrade(() => readTradeSettlement(client, trade.digest), trade, () => here, () => setUnsure(trade.digest)).then((end) => {
      if (!here) return;
      setOver(trade.digest);
      dropOpenTrade({ launchId, address }, trade.digest);
      if (end !== "pending") settled(trade, end);
    });
    return () => { here = false; };
  }, [text, address, client, launchId]);
  const trade = parseOpenTrade(text);
  if (trade === null || trade.digest === over) return null;
  return { side: trade.side, now: trade.digest === unsure ? "unsure" : "checking" };
}
