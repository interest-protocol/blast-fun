import type { TradePop } from "./desktop/coin.ts";
import styles from "./TradeFlash.module.css";

/** Replay the tint for each fill without remounting the link or trade controls. */
export function TradeFlash({ pop }: Readonly<{ pop?: TradePop | null }>) {
  return pop ? <span aria-hidden="true" className={styles.flash} data-home-trade-flash={pop.side} key={pop.id} /> : null;
}
