import clsx from "clsx";
import { countText } from "./people-bubbles.ts";
import styles from "./TradeCount.module.css";

/** The badge every trader mark on the chart wears when it stands for several trades. Its parent is the positioned face. */
export function TradeCount({ trades, side, className }: Readonly<{ trades: number; side: "buy" | "sell" | "both"; className?: string }>) {
  const count = countText(trades);
  return count ? <span className={clsx(styles.count, className)} data-side={side} data-count aria-hidden="true">{count}</span> : null;
}
