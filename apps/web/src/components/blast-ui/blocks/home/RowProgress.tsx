import { bondingPercent } from "../../kit/Tile.tsx";
import styles from "./RowProgress.module.css";

/** Give the first-buy action priority on the shared metadata line. */
export function progressLead(bonding: boolean, progress: number | null, firstBuy?: boolean) {
  if (!bonding || progress === null || firstBuy) return null;
  const percent = bondingPercent(progress);
  return <span aria-hidden="true" className={styles.progress} data-gold={percent >= 90 || undefined}>
    <progress max={100} value={percent} />
    <span className="num">{percent}%</span>
  </span>;
}
