import { PayMark } from "#web/components/blast-ui/blocks/trade/PayMark.tsx";
import { QuoteMark } from "../create/QuoteMark";
import styles from "./launch-card.module.css";

export function Unit({ symbol, showSymbol = false }: Readonly<{ symbol: string; showSymbol?: boolean }>) {
  if (symbol === "SUI") {
    return (
      <span className={styles.sui} title={symbol}>
        <PayMark pay="sui" size={16} /><span className="sr-only">{symbol}</span>
      </span>
    );
  }
  return <span className={styles.unit} title={symbol}><QuoteMark size={18} symbol={symbol} /><span className={showSymbol ? undefined : "sr-only"}>{symbol}</span></span>;
}
