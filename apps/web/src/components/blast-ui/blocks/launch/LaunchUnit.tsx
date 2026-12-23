import { PayMark } from "#web/components/blast-ui/blocks/trade/PayMark.tsx";
import { CREATE_QUOTES, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { CoinMark } from "../../CoinMark.tsx";
import styles from "./LaunchUnit.module.css";

export function LaunchUnit({ symbol, showSymbol = false }: Readonly<{ symbol: string; showSymbol?: boolean }>) {
  if (symbol === "SUI") {
    return (
      <span className={styles.sui} title={symbol}>
        <PayMark pay="sui" size={16} /><span className="sr-only">{symbol}</span>
      </span>
    );
  }
  const coinType = symbol === "TSUI" ? CREATE_TEST_SUI_QUOTE_TYPE : CREATE_QUOTES.find(row => row.symbol === symbol)?.quote_type;
  return <span className={styles.unit} title={symbol}><CoinMark size={18} coin={{ key: "quote", coinType, iconUrl: null }} /><span className={showSymbol ? undefined : "sr-only"}>{symbol}</span></span>;
}
