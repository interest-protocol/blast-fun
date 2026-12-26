import type { DesktopCoin } from "./desktop/coin.ts";
import clsx from "clsx";
import { bondingPercent } from "../../kit/Tile.tsx";
import { presaleWord } from "./sale-raise.ts";
import styles from "./RowProgress.module.css";

/** Give the first-buy action priority on the shared metadata line. */
export function progressLead(bonding: boolean, progress: number | null, firstBuy?: boolean) {
  if (!bonding || progress === null || firstBuy) return null;
  const percent = bondingPercent(progress);
  return <span aria-hidden="true" className={clsx("num", styles.progress)} data-gold={percent >= 90 || undefined}>
    {percent}%
  </span>;
}

/** A pool alone does not mean the coin graduated from Blast. Presale fill is not bonding. */
export function launchStage(coin: Pick<DesktopCoin, "kind" | "progress" | "presale">, blast: boolean) {
  if (coin.presale) return [presaleWord(coin.presale.allowlisted), ...(coin.progress === null ? [] : [`${bondingPercent(coin.progress)}%`])].join(" ");
  if (coin.kind === "graduated") return blast ? "Graduated" : null;
  return coin.progress === null ? null : `Bonding ${bondingPercent(coin.progress)}%`;
}
