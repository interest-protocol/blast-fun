import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SMART_MONEY_PATH, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { saveChartPreference, useChartPreference } from "./chart-preferences.ts";
import { traderLevels, type TraderMarket } from "./trader-groups.ts";

// A paused group comes back with the next display, even after a reload.
/**
 * A layer the viewer never chose starts on at desktop widths and off on a phone, where the
 * candles are the hero (Jose, 2026-12-17); the Traders menu turns it on and remembers that.
 */
export function useTraderSwitch(key: "smart-money" | "top-traders" | "large-trades" | "trader-marks", restore = false) {
  const saved = useChartPreference(key);
  const phone = usePhoneLayout();
  const [picked, set] = useState<"on" | "off" | "paused">();
  const choice = picked ?? (restore ? "on" : saved);
  function save(value: "on" | "off" | "paused") {
    set(value);
    saveChartPreference(key, value);
  }
  return {
    on: choice === "on" || (!choice && !phone && key !== "large-trades"),
    paused: choice === "paused",
    pause: () => save("paused"),
    toggle: (value: boolean) => save(value ? "on" : "off"),
  };
}

async function readGroups(coin: string, signal: AbortSignal) {
  const url = SMART_MONEY_PATH + "?" + new URLSearchParams({ coin, levels: "1" });
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Trader history unavailable");
  const { levels, smartRule }: SmartMoneyPage = await response.json();
  if (!levels || levels.coin !== coin || ![levels.smart, levels.top].every(group =>
    group && Number.isSafeInteger(group.wallets) && Array.isArray(group.totals) && Array.isArray(group.recent))) throw new Error("Missing trader history");
  return { ...levels, rule: levels.rule ?? smartRule };
}

/** One cached read across both switches. Ranking depends on the ledger, not the current zoom. */
export function useTraderGroups(coin: string | null, market: TraderMarket, restoreMarkers: boolean) {
  const smart = useTraderSwitch("smart-money");
  const top = useTraderSwitch("top-traders");
  const marks = useTraderSwitch("trader-marks", restoreMarkers);
  const enabled = !!coin && (smart.on || top.on);
  const query = useQuery({
    queryKey: ["coin-trader-groups", coin],
    enabled,
    queryFn: ({ signal }) => readGroups(coin!, signal),
    refetchInterval: 15_000, staleTime: 10_000, gcTime: 0, retry: 1,
  }, useAppQueryClient());
  const data = enabled && !query.isError ? query.data : undefined;
  const { quoteType, curve, venue, quoteUsd, quoteDecimals, memeDecimals, marketCap } = market;
  const [smartLevels, topLevels] = useMemo(() => {
    const units = { quoteType, curve, venue, quoteUsd, quoteDecimals, memeDecimals, marketCap };
    return [
      smart.on && data ? traderLevels(data.smart, "Smart", units, marks.on) : [],
      top.on && data ? traderLevels(data.top, "Top 10%", units, marks.on) : [],
    ];
  }, [data, smart.on, top.on, marks.on, quoteType, curve, venue, quoteUsd, quoteDecimals, memeDecimals, marketCap]);
  return coin ? {
    smart: { ...smart, wallets: data?.smart.wallets, levels: smartLevels },
    top: { ...top, wallets: data?.top.wallets, levels: topLevels },
    marks, loading: query.isPending, profitable: data?.profitable, smartRule: data?.rule,
  } : null;
}
