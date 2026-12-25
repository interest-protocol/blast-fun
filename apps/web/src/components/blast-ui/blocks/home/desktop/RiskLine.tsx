import { SkeletonLine } from "../../../Skeleton.tsx";
import styles from "./DesktopCoinRow.module.css";

/** The one line that says how risky a coin or a sale is. `level` is null while it is read: a skeleton at a level's size. */
export function RiskLine({ level, reason }: Readonly<{ level: string | null; reason?: string | null }>) {
  return <div>Risk<b className={styles.risk} data-level={level ?? "pending"}>
    {level ?? <SkeletonLine label="Checking risk" />}{reason && ` · ${reason}`}
  </b></div>;
}
