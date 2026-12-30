import clsx from "clsx";

import { ClockIcon } from "../../Icons.tsx";
import { Sparkline } from "../../kit/Sparkline.tsx";
import { hasSpark } from "../../kit/sparkline-data.ts";
import type { PhoneCoin } from "./phone/coin.ts";
import styles from "./RowSignals.module.css";

export function RowSignals({ coin, phone = false }: { coin: Pick<PhoneCoin, "activity" | "spark" | "sparkTrend" | "sparkSeries">; phone?: boolean }) {
  const chart = hasSpark(coin.spark);
  const sides = chart ? coin.activity?.tradeSides : undefined;
  return <span className={styles.signals} data-signals="">
    {sides && (sides.buys !== "0" || sides.sells !== "0") ? <span className={clsx("num", styles.counts)} title={sides.label} aria-label={sides.label} role="img">
      {sides.buys !== "0" && <span>{sides.buys}</span>}
      {sides.sells !== "0" && <span className={styles.sells}>{sides.sells}</span>}
    </span> : null}
    {!chart && !phone && <span className={styles.empty} role="img" aria-label="Awaiting price history"><ClockIcon size={12} strokeWidth={2.25} /></span>}
    {chart && <Sparkline series={coin.sparkSeries} form={phone ? "phone-row" : "row"} trend={coin.sparkTrend} values={coin.spark} />}
  </span>;
}
