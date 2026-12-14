import { useContext } from "react";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/lib/format.ts";
import { MetricButton } from "#web/components/blast-ui/kit/MetricButton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinPageRanges, RETURN_WINDOWS } from "#web/components/charts/kline/chart-coin.ts";
import { formatChange, priceDirection } from "#web/components/presale-pages/sale-market-format.ts";
import { rangeInterval, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import styles from "#web/components/launchpad/chart/Chart.module.css";

const labels = { "1h": "1h", "6h": "6h", "24h": "1D", "7d": "1W", all: "Launch" } as const;
const compactReturn = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1, signDisplay: "always" });

function shortMove(bps: number, full: string) {
  if (Math.abs(bps) < 1000) return full;
  return compactReturn.format(bps / 100).replace("-", "−") + "%";
}

export function CoinReturnStrip({ controls, onControls }: Readonly<{
  controls: ChartControls;
  onControls: (next: ChartControls) => void;
}>) {
  const returns = useContext(CoinPageRanges);
  const { amountsHidden } = useShellPrefs();
  if (!returns) return null;
  return <div role="group" aria-label="Price returns" data-coin-returns="" className={styles.returns}>
    {RETURN_WINDOWS.map(range => {
      const bps = amountsHidden ? null : returns[range];
      const full = bps == null ? (amountsHidden ? HIDDEN_AMOUNT : NO_VALUE) : formatChange(bps);
      const selected = controls.range === range;
      const name = range === "all" ? "since first indexed price" : labels[range];
      const label = bps == null ? (amountsHidden ? "hidden" : "unavailable") : full;
      return <MetricButton key={range} label={labels[range]} data-return-window={range}
        aria-label={`Show ${name} · price change ${label}`} aria-pressed={selected}
        title={`${name} · ${label}`} onClick={() => {
          if (!selected) onControls({ range, interval: rangeInterval(range) });
        }}>
        <span data-direction={bps == null ? undefined : priceDirection(bps)}>{bps == null ? full : shortMove(bps, full)}</span>
      </MetricButton>;
    })}
  </div>;
}
