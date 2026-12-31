"use client";

import type { ReactNode } from "react";
import { CandleSizeRow, type CandleSizeProps } from "./CandleSizes.tsx";
import styles from "./PhoneChartRow.module.css";

/**
 * A phone's chart controls, in the thumb's reach right under the plot (Jose, 30 December): the candle sizes, then the
 * style, the settings and full screen. While the chart loads the row holds its place with nothing to press.
 */
export function PhoneChartRow({ children, ...sizes }: CandleSizeProps & Readonly<{ children?: ReactNode }>) {
  return <div className={styles.row} data-phone-chart-row="">
    <CandleSizeRow phone {...sizes} />
    <div className={styles.tools}>{children}</div>
  </div>;
}
