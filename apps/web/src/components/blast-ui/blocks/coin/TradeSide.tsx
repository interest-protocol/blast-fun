import { ArrowDownIcon, ArrowUpIcon } from "../../Icons.tsx";
import styles from "./TradeSide.module.css";

/** Which way a trade went, in every card over a chart mark: an arrow and the word, both in the side's colour. */
export function TradeSide({ side }: Readonly<{ side: "buy" | "sell" }>) {
  const Arrow = side === "buy" ? ArrowUpIcon : ArrowDownIcon;
  return <span className={styles.side} data-side={side}><Arrow />{side === "buy" ? "Buy" : "Sell"}</span>;
}
