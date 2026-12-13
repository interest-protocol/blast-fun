import { bondingPercent } from "../../kit/Tile.tsx";
import styles from "./RowProgress.module.css";

export function RowProgress({ progress }: Readonly<{ progress: number }>) {
  const percent = bondingPercent(progress);
  return <span aria-hidden="true" className={styles.progress} data-gold={percent >= 90 || undefined}>
    <progress max={100} value={percent} />
    <span className="num">{percent}%</span>
  </span>;
}
