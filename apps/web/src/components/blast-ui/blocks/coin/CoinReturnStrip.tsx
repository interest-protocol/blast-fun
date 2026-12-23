import { useContext } from "react";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/lib/format.ts";
import { MetricButton } from "#web/components/blast-ui/kit/MetricButton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinPageRanges, RETURN_WINDOWS, type ReturnWindow } from "./coin-returns.ts";
import { formatChange, priceDirection } from "./price-change.ts";
import styles from "./CoinReturnStrip.module.css";

const labels = { "1h": "1h", "6h": "6h", "24h": "1D", "7d": "1W", "30d": "1M", all: "Launch" } as const;
const compactReturn = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3, roundingMode: "trunc", signDisplay: "always" });

function shortMove(bps: number, full: string) {
  if (Math.abs(bps) < 1000) return full;
  return compactReturn.format(bps / 100).replace("-", "−") + "%";
}

export function CoinReturnStrip({ active, onRange, external = false }: Readonly<{
  active: string;
  external?: boolean;
  onRange?: (next: ReturnWindow) => void;
}>) {
  const returns = useContext(CoinPageRanges);
  const { amountsHidden } = useShellPrefs();
  if (!returns) return null;
  // A period from before the coin had a price would only repeat the move since its first one, so that tile stands for it.
  const shown = RETURN_WINDOWS.filter(range => !returns.before?.includes(range));
  const current = shown.some(range => range === active) || !RETURN_WINDOWS.some(range => range === active) ? active : "all";
  return <div role="group" aria-label="Price returns" data-coin-returns="" className={styles.returns}>
    {shown.map(range => {
      const bps = amountsHidden ? null : returns[range];
      const full = bps == null ? (amountsHidden ? HIDDEN_AMOUNT : NO_VALUE) : formatChange(bps);
      const selected = current === range;
      const name = range === "all" && external ? "All" : labels[range];
      const label = bps == null ? (amountsHidden ? "hidden" : "unavailable") : full;
      return <MetricButton key={range} size="compact" disabled={!onRange} label={name} data-return-window={range}
        aria-label={`Show ${name} · price change ${label}`} aria-pressed={selected}
        title={range === "all" ? `Since the first price on this chart · ${label}` : `${name} · ${label}`} onClick={() => {
          if (active !== range) onRange?.(range);
        }}>
        {returns[range] !== undefined && <span data-direction={bps == null ? undefined : priceDirection(bps)}>{bps == null ? full : shortMove(bps, full)}</span>}
      </MetricButton>;
    })}
  </div>;
}
