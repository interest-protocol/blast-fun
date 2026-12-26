import { PayMark } from "#web/components/blast-ui/blocks/trade/PayMark.tsx";
import { createQuotes, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { CoinMark } from "../../CoinMark.tsx";
import styles from "./LaunchUnit.module.css";

export function LaunchUnit({ symbol, showSymbol = false }: Readonly<{ symbol: string; showSymbol?: boolean }>) {
  const name = <span className={showSymbol ? undefined : "sr-only"}>{symbol}</span>;
  if (symbol === "SUI") return <span className={showSymbol ? styles.unit : styles.sui} title={symbol}><PayMark pay="sui" size={16} />{name}</span>;
  const coinType = symbol === "TSUI" ? CREATE_TEST_SUI_QUOTE_TYPE : createQuotes().find(row => row.symbol === symbol)?.quote_type;
  return <span className={styles.unit} title={symbol}><CoinMark size={18} coin={{ key: "quote", coinType, symbol, iconUrl: null }} />{name}</span>;
}
