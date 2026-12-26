import { AlertCircleIcon } from "../../../Icons.tsx";
import { SkeletonLine } from "../../../Skeleton.tsx";
import styles from "./DesktopCoinRow.module.css";

const WARNS = new Set<string | null>(["Medium", "High", "Extreme"]);

/** The one line that says how risky a coin or a sale is. `level` is null while it is read: a skeleton at a level's size. */
export function RiskLine({ level, reason }: Readonly<{ level: string | null; reason?: string | null }>) {
  return <div>Risk<b className={styles.risk} data-level={level ?? "pending"}>
    {WARNS.has(level) && <AlertCircleIcon strokeWidth={2} />}{level ?? <SkeletonLine label="Checking risk" />}{reason && ` · ${reason}`}
  </b></div>;
}
