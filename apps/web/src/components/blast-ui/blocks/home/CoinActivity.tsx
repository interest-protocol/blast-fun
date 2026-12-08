import type { ReactNode } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { HolderChange } from "./HolderCount.tsx";
import styles from "./CoinActivity.module.css";
import type { RecentHolderChange } from "./holder-count-text.ts";
import { hasVolume } from "./card-figures.ts";

export type CoinActivityView = Readonly<{
  /** `standout`: well above the lane's usual volume (`standoutVolumes`), drawn pink on a list row. */
  volume: Readonly<{ window: string; text: string | null; label: string; standout?: boolean }>;
  recentVolume?: Readonly<{ text: string; label: string }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  dexSwaps?: Readonly<{ text: string; label: string }>;
  tradeSides?: Readonly<{ buys: string; sells: string; label: string }>;
}>;

export function RecentVolume({ volume }: Readonly<{ volume: NonNullable<CoinActivityView["recentVolume"]> }>) {
  return <span className={styles.recentVolume} title={volume.label}>
    <span aria-hidden="true">5m <LiveRollText text={volume.text} /></span>
    <span className="vh">{volume.label}</span>
  </span>;
}

/**
 * The coin's activity figures. `hideEmpty` (the grid's picture card) leaves out a volume that is
 * missing or zero instead of drawing "Vol 24h —"; every figure with a value still shows.
 */
export function CoinActivity({ activity, holderChange, hideEmpty = false }: Readonly<{ activity?: CoinActivityView; holderChange?: RecentHolderChange; hideEmpty?: boolean }>) {
  if (!activity && !holderChange) return null;
  const volume = activity && (!hideEmpty || hasVolume(activity.volume)) ? activity.volume : null;
  const period = activity?.volume.window;
  return <span className={styles.activity}>
    <HolderChange change={holderChange} />
    {volume ? <Figure label={volume.label}>Vol {volume.window} <LiveRollText key={volume.window} text={volume.text} /></Figure> : null}
    {activity?.recentVolume ? <RecentVolume volume={activity.recentVolume} /> : null}
    {activity?.dexSwaps ? <Figure label={activity.dexSwaps.label}><LiveRollText key={`dex-${period}`} text={activity.dexSwaps.text} /> DEX</Figure> : null}
    {activity?.tradeSides ? <Figure label={activity.tradeSides.label}>
      <LiveRollText key={`buys-${period}`} text={activity.tradeSides.buys} /> buys · <LiveRollText key={`sells-${period}`} text={activity.tradeSides.sells} /> sells
    </Figure> : null}
    {activity?.liquidity ? <Figure label={activity.liquidity.label}>Liq {activity.liquidity.text}</Figure> : null}
  </span>;
}

/** One figure: drawn for the eye, with its spoken sentence beside it. */
function Figure({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <>
    <span aria-hidden="true" className="num" title={label}>{children}</span>
    <span className="vh">{label}</span>
  </>;
}
