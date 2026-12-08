import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { HolderChange } from "./HolderCount.tsx";
import styles from "./CoinActivity.module.css";
import type { RecentHolderChange } from "./holder-count-text.ts";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string }>;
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

/** A volume read above zero: "$0" and a missing read are both empty. */
export function hasVolume(volume: CoinActivityView["volume"] | undefined): boolean {
  return Boolean(volume?.text && /[1-9]/.test(volume.text));
}

/**
 * The coin's activity figures. `hideEmpty` (the grid's picture card) leaves out a volume that is
 * missing or zero instead of drawing "Vol 24h —"; every figure with a value still shows.
 */
export function CoinActivity({ activity, holderChange, hideEmpty = false }: Readonly<{ activity?: CoinActivityView; holderChange?: RecentHolderChange; hideEmpty?: boolean }>) {
  if (!activity && !holderChange) return null;
  const volume = activity && (!hideEmpty || hasVolume(activity.volume)) ? activity.volume : null;
  return <span className={styles.activity}>
    <HolderChange change={holderChange} />
    {activity ? <>
      {volume ? <>
        <span aria-hidden="true" className="num" title={volume.label}>
          Vol {volume.window} <LiveRollText key={volume.window} text={volume.text} />
        </span>
        <span className="vh">{volume.label}</span>
      </> : null}
      {activity.recentVolume ? <RecentVolume volume={activity.recentVolume} /> : null}
      {activity.dexSwaps ? <>
        <span aria-hidden="true" className="num" title={activity.dexSwaps.label}>
          <LiveRollText key={`dex-${activity.volume.window}`} text={activity.dexSwaps.text} /> DEX
        </span>
        <span className="vh">{activity.dexSwaps.label}</span>
      </> : null}
      {activity.tradeSides ? <>
        <span aria-hidden="true" className="num" title={activity.tradeSides.label}>
          <LiveRollText key={`buys-${activity.volume.window}`} text={activity.tradeSides.buys} /> buys · <LiveRollText key={`sells-${activity.volume.window}`} text={activity.tradeSides.sells} /> sells
        </span>
        <span className="vh">{activity.tradeSides.label}</span>
      </> : null}
      {activity.liquidity ? <>
        <span aria-hidden="true" className="num" title={activity.liquidity.label}>Liq {activity.liquidity.text}</span>
        <span className="vh">{activity.liquidity.label}</span>
      </> : null}
    </> : null}
  </span>;
}
