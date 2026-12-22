import { useContext } from "react";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/lib/format.ts";
import { MetricButton } from "#web/components/blast-ui/kit/MetricButton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinPageRanges, RETURN_WINDOWS, type ReturnWindow } from "./coin-returns.ts";
import { formatChange, priceDirection } from "./price-change.ts";
import styles from "./CoinReturnStrip.module.css";

const labels = { "1h": "1h", "6h": "6h", "24h": "1D", "7d": "1W", "30d": "1M", all: "Launch" } as const;
const compactReturn = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1, signDisplay: "always" });

function shortMove(bps: number, full: string) {
  if (Math.abs(bps) < 1000) return full;
  return compactReturn.format(bps / 100).replace("-", "−") + "%";
}

export function CoinReturnStrip({ active, onRange, external = false }: Readonly<{
  active: string;
  external?: boolean;
  onRange?: (next: ReturnWindow) => void;
}>) {
  const ranges = useContext(CoinPageRanges);
  const { amountsHidden } = useShellPrefs();
  if (!ranges) return null;
  const returns = ranges.partialDay ? { ...ranges, "24h": undefined } : ranges;
  return <div role="group" aria-label="Price returns" data-coin-returns="" className={styles.returns}>
    {RETURN_WINDOWS.map(range => {
      const bps = amountsHidden ? null : returns[range];
      const full = bps == null ? (amountsHidden ? HIDDEN_AMOUNT : NO_VALUE) : formatChange(bps);
      const selected = active === range;
      const name = range === "all" && external ? "All" : labels[range];
      const label = bps == null ? (amountsHidden ? "hidden" : "unavailable") : full;
      return <MetricButton key={range} size="compact" disabled={!onRange} label={name} data-return-window={range}
        aria-label={`Show ${name} · price change ${label}`} aria-pressed={selected}
        title={`${name} · ${label}`} onClick={() => {
          if (!selected) onRange?.(range);
        }}>
        {returns[range] !== undefined && <span data-direction={bps == null ? undefined : priceDirection(bps)}>{bps == null ? full : shortMove(bps, full)}</span>}
      </MetricButton>;
    })}
  </div>;
}
