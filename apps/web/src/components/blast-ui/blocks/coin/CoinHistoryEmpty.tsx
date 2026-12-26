import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChartCandlesIcon } from "#web/components/blast-ui/Icons.tsx";
import styles from "./CoinHistoryEmpty.module.css";

/** An empty history read says nothing about trading before this market was tracked. */
export function CoinHistoryEmpty({ opening }: Readonly<{ opening?: string }>) {
  return <div className={styles.plot} data-empty-history="">
    <EmptyState role="status" icon={<ChartCandlesIcon />} title={opening ?? "No chart history yet"}>
      {opening && "The chart starts with the first trade."}
    </EmptyState>
  </div>;
}
