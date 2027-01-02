import { useContext } from "react";
import { NO_VALUE } from "@blast/core/lib/format.ts";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import { MetricButton } from "#web/components/blast-ui/kit/MetricButton.tsx";
import { CoinPageRanges, intradayMoves } from "./coin-returns.ts";
import { CHART_PERIODS, type ChartPeriod } from "./chart-periods.ts";
import { formatChange, priceDirection } from "./price-change.ts";
import styles from "./CoinReturnStrip.module.css";

const compactReturn = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3, roundingMode: "trunc", signDisplay: "always" });

function shortMove(bps: number, full: string) {
  if (Math.abs(bps) < 1000) return full;
  return compactReturn.format(bps / 100).replace("-", "−") + "%";
}

export function CoinReturnStrip({ active, interval, onRange, onRepick, external = false, plain = false }: Readonly<{
  active: string;
  interval?: string;
  external?: boolean;
  /** Names alone, side by side: the row under a desktop chart, where each one's hint says its move. */
  plain?: boolean;
  onRepick?: () => void;
  onRange?: (next: ChartPeriod) => void;
}>) {
  const returns = useContext(CoinPageRanges);
  if (!returns) return null;
  const before = returns.before && new Set(returns.before);
  const intraday = intradayMoves(returns, before);
  const periods = [...CHART_PERIODS, { range: "all", label: external || plain ? "All" : "Launch" } as const];
  return <div role="group" aria-label="Chart history" data-coin-returns="" data-layout-inset="" className={plain ? styles.plain : styles.returns}>
    {periods.map(period => {
      const { range, label } = period;
      // Navigation stays available before a coin has a full period of prices.
      const bps = range === "90d" || range === "365d" ? null : before?.has(range) ? undefined : returns[range];
      const full = bps == null ? NO_VALUE : formatChange(bps);
      const selected = active === range && !interval?.endsWith("s");
      const reset = selected && (!("interval" in period) || !interval || interval === period.interval);
      const say = "interval" in period ? `${period.duration} · ${period.candles} candles` : "Since the first price on this chart";
      const move = bps === undefined ? undefined : `Price change ${bps === null ? "unavailable" : full}`;
      const hint = range === "24h" ? [move, ...intraday].filter(Boolean).join(" · ") : move;
      return <HoverTip key={range} say={say} hint={hint}>
        <MetricButton size="compact" disabled={!onRange} label={label} data-return-window={range}
          aria-label={[`Show ${label}`, say, hint].filter(Boolean).join(" · ")} aria-pressed={selected}
          onClick={() => reset ? onRepick?.() : onRange?.(range)}>
          {!plain && bps !== undefined && <span data-direction={bps == null ? undefined : priceDirection(bps)}>{bps == null ? full : shortMove(bps, full)}</span>}
        </MetricButton>
      </HoverTip>;
    })}
  </div>;
}
