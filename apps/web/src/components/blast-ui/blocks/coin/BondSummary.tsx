import type { ReactNode } from "react";
import { LiveFigureCue } from "../../LiveFigureCue.tsx";
import styles from "./bonding-coin.module.css";

export function BondSummary({ percent, tradeId, estimate, remaining, target }: Readonly<{
  percent: string | null; tradeId: string | null; estimate: number | null; remaining: ReactNode; target: ReactNode;
}>) {
  return <div className={styles.bondTop}>
    <span className={styles.bondLead}>
      {percent && <b className={styles.bondPercent}><LiveFigureCue tradeId={tradeId} value={percent}>{percent}</LiveFigureCue></b>}
      <span className={styles.bondWord}>bonded</span>
      {estimate !== null && <span className={styles.bondWord}>→ {estimate}% est.</span>}
    </span>
    <span className={styles.bondLeft}>
      <b>{remaining !== null ? <>{remaining} left</> : "Filled"}</b>
      <span>{remaining !== null ? <>of {target}</> : "Migrating"}</span>
    </span>
  </div>;
}
