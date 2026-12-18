import type { RiskState } from "./coin-risk-card.ts";
import styles from "./SupplyBar.module.css";

/**
 * A share of the supply as a bar: the Checks panel's Top 10 under its figure. The fill takes the
 * check's state (clean green, mixed amber, risky red); a measured share above zero is never drawn
 * thinner than a sliver. `wider` is a larger group that includes this one (Top 25), drawn past the fill in quiet ink, since it has no band.
 */
export function SupplyBar({ bps, wider = 0, state }: Readonly<{ bps: number; wider?: number; state: RiskState | undefined }>) {
  const width = Math.min(100, Math.max(0, bps) / 100);
  const past = Math.min(100, wider / 100);
  return <svg className={styles.bar} data-state={state ?? "none"} viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
    <rect className={styles.track} width="100" height="4" rx="2" />
    {past > width && <rect className={styles.wider} width={past} height="4" rx="2" />}
    <rect className={styles.fill} width={width > 0 ? Math.max(1, width) : 0} height="4" rx="2" />
  </svg>;
}
