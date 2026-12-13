import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { sellReturnLabel } from "./sell-return.ts";
import styles from "./SellReturn.module.css";

export function SellReturn({ value }: Readonly<{ value?: Result | null }>) {
  const label = sellReturnLabel(value);
  if (!label) return null;
  const direction = label === "1×" ? "flat" : label.startsWith("−") ? "loss" : "gain";
  return <strong className={styles.result} data-result={direction} title="Return on tokens sold">
    <span className="sr-only">Return on tokens sold </span>{label}
  </strong>;
}
