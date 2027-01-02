"use client";

import { useContext, useLayoutEffect } from "react";
import { NO_VALUE } from "@blast/core/lib/format.ts";
import { MetricButton } from "#web/components/blast-ui/kit/MetricButton.tsx";
import { CHART_PERIODS_BY_RANGE, type ChartPeriod } from "./chart-periods.ts";
import { CoinPageRanges, PhoneFlowWindow } from "./coin-returns.ts";
import type { FlowWindow } from "./flow-windows.ts";
import { formatChange, priceDirection, shortChange } from "./price-change.ts";
import styles from "./CoinReturnStrip.module.css";

export type PhoneRange = ChartPeriod | "1h" | "6h" | "live";
type Change = Readonly<{ range: PhoneRange; move: "5m" | "1h" | "6h" | "24h" | "7d" | "30d" | "all"; label: string; say: string; interval?: string; flow: FlowWindow }>;

const { "24h": day, "7d": week, "30d": month } = CHART_PERIODS_BY_RANGE;
/** `flow`: the buys and sells shown with it. A longer time has none of its own: they are the day's. */
const CHANGES: readonly Change[] = [
  { range: "live", move: "5m", label: "5m", say: "Live · 1-second candles", interval: "1s", flow: "5m" },
  { range: "1h", move: "1h", label: "1h", say: "1 hour · 1-minute candles", interval: "1m", flow: "1h" },
  { range: "6h", move: "6h", label: "6h", say: "6 hours · 5-minute candles", interval: "5m", flow: "6h" },
  ...[day, week, month].map(({ range, label, duration, candles, interval }): Change => ({ range, move: range, label, say: `${duration} · ${candles} candles`, interval, flow: "24h" })),
  { range: "all", move: "all", label: "All", say: "Since the first price on this chart", flow: "24h" },
];

/** How the coin moved over each time, under a phone's chart. A press shows the chart over that time. The buys and sells under it follow the chart, however it came to its range. */
export function PhoneChangesRow({ active, interval, onRange, onRepick }: Readonly<{
  active: string; interval?: string; onRepick?: () => void; onRange?: (next: PhoneRange) => void;
}>) {
  const returns = useContext(CoinPageRanges);
  const pick = useContext(PhoneFlowWindow)?.pick;
  const shown = CHANGES.find(({ range }) => range === active)?.flow ?? "24h";
  useLayoutEffect(() => pick?.(shown), [pick, shown]);
  if (!returns) return null;
  function press(change: Change, selected: boolean) {
    if (selected && (!change.interval || !interval || interval === change.interval)) onRepick?.();
    else onRange?.(change.range);
  }
  return <div role="group" aria-label="Change over time" data-coin-returns="" data-layout-inset="" className={styles.changes}>
    {CHANGES.map(change => {
      const { range, move, label, say } = change;
      const early = move !== "5m" && returns.before?.includes(move);
      const bps = early ? undefined : returns[move];
      const full = bps == null ? NO_VALUE : formatChange(bps);
      const selected = active === range && (range === "live" || !interval?.endsWith("s"));
      const spoken = bps !== undefined && `Price change ${bps === null ? "unavailable" : full}`;
      return <MetricButton key={range} size="compact" disabled={!onRange} label={label} data-return-window={range} aria-pressed={selected}
        aria-label={[`Show ${label}`, say, spoken].filter(Boolean).join(" · ")} onClick={() => press(change, selected)}>
        {bps !== undefined && <span data-direction={bps === null ? undefined : priceDirection(bps)}>{bps === null ? full : shortChange(bps)}</span>}
      </MetricButton>;
    })}
  </div>;
}
