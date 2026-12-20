import { Sparkline } from "../../kit/Sparkline.tsx";
import { hasSpark } from "../../kit/sparkline-data.ts";
import type { PhoneCoin } from "./phone/coin.ts";
import styles from "./RowSignals.module.css";

export function RowSignals({ coin, phone = false }: { coin: Pick<PhoneCoin, "activity" | "spark" | "sparkTrend">; phone?: boolean }) {
  const sides = coin.activity?.tradeSides;
  const chart = hasSpark(coin.spark);
  return <span className={styles.signals} data-signals="">
    {sides && (sides.buys !== "0" || sides.sells !== "0") ? <span className={styles.counts} title={sides.label} aria-label={sides.label} role="img">
      {sides.buys !== "0" && <span>{sides.buys}</span>}
      {sides.sells !== "0" && <span className={styles.sells}>{sides.sells}</span>}
    </span> : null}
    {chart && <Sparkline form={phone ? "phone-row" : "row"} trend={coin.sparkTrend} values={coin.spark} />}
  </span>;
}
