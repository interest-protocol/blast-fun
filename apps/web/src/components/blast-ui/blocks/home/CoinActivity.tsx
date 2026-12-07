import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { HolderChange } from "./HolderCount.tsx";
import styles from "./CoinActivity.module.css";
import type { RecentHolderChange } from "./holder-count-text.ts";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string }>;
  recentVolume?: Readonly<{ text: string; label: string }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  dexSwaps?: Readonly<{ text: string; label: string }>;
  tapeTrades?: Readonly<{ buys: string; sells: string; label: string }>;
}>;

export function RecentVolume({ volume }: Readonly<{ volume: NonNullable<CoinActivityView["recentVolume"]> }>) {
  return <span className={styles.recentVolume} title={volume.label}>
    <span aria-hidden="true">5m <LiveRollText text={volume.text} /></span>
    <span className="vh">{volume.label}</span>
  </span>;
}

export function CoinActivity({ activity, holderChange }: Readonly<{ activity?: CoinActivityView; holderChange?: RecentHolderChange }>) {
  if (!activity && !holderChange) return null;
  return <span className={styles.activity}>
    <HolderChange change={holderChange} />
    {activity ? <>
      <span aria-hidden="true" className="num" title={activity.volume.label}>
        Vol {activity.volume.window} <LiveRollText key={activity.volume.window} text={activity.volume.text} />
      </span>
      <span className="vh">{activity.volume.label}</span>
      {activity.recentVolume ? <RecentVolume volume={activity.recentVolume} /> : null}
      {activity.dexSwaps ? <>
        <span aria-hidden="true" className="num" title={activity.dexSwaps.label}>
          <LiveRollText key={`dex-${activity.volume.window}`} text={activity.dexSwaps.text} /> DEX
        </span>
        <span className="vh">{activity.dexSwaps.label}</span>
      </> : null}
      {activity.tapeTrades ? <>
        <span aria-hidden="true" className="num" title={activity.tapeTrades.label}>
          <LiveRollText key={`buys-${activity.volume.window}`} text={activity.tapeTrades.buys} /> buys · <LiveRollText key={`sells-${activity.volume.window}`} text={activity.tapeTrades.sells} /> sells
        </span>
        <span className="vh">{activity.tapeTrades.label}</span>
      </> : null}
      {activity.liquidity ? <>
        <span aria-hidden="true" className="num" title={activity.liquidity.label}>Liq {activity.liquidity.text}</span>
        <span className="vh">{activity.liquidity.label}</span>
      </> : null}
    </> : null}
  </span>;
}
