import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { FigurePlaceholder } from "../../kit/Figures.tsx";
import { HolderChange } from "./HolderCount.tsx";
import styles from "./CoinActivity.module.css";
import type { RecentHolderChange } from "./holder-count-text.ts";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string }>;
  recentVolume?: Readonly<{ text: string; label: string }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  dexSwaps?: Readonly<{ text: string; label: string }>;
  tradeSides?: Readonly<{ buys: string; sells: string; label: string }>;
  /** Nobody has traded it in the window (counted, not unknown): the volume line becomes the First buy cue. */
  firstBuy?: boolean;
}>;

export function RecentVolume({ volume }: Readonly<{ volume: NonNullable<CoinActivityView["recentVolume"]> }>) {
  return <span className={styles.recentVolume} title={volume.label}>
    <span aria-hidden="true">5m <LiveRollText text={volume.text} /></span>
    <span className="vh">{volume.label}</span>
  </span>;
}

/**
 * The volume line. No dash: a coin nobody has traded gets the `First buy` cue (a button that opens
 * the buy when the card gives `onFirstBuy`, else the words), and a volume still loading keeps its
 * place with the placeholder.
 */
function VolumeLine({ volume, firstBuy, onFirstBuy }: Readonly<{ volume: CoinActivityView["volume"]; firstBuy?: boolean; onFirstBuy?: () => void }>) {
  if (volume.text === null && firstBuy) {
    const cue = <><svg aria-hidden="true" fill="currentColor" height="10" viewBox="0 0 24 24" width="10"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z" /></svg>First buy</>;
    return onFirstBuy
      ? <button className={styles.firstBuy} type="button" onClick={onFirstBuy}>{cue}</button>
      : <span className={styles.firstBuy}>{cue}</span>;
  }
  return <>
    <span aria-hidden="true" className="num" title={volume.label}>
      Vol {volume.window} {volume.text === null ? <FigurePlaceholder /> : <LiveRollText key={volume.window} text={volume.text} />}
    </span>
    <span className="vh">{volume.label}</span>
  </>;
}

export function CoinActivity({ activity, holderChange, onFirstBuy }: Readonly<{ activity?: CoinActivityView; holderChange?: RecentHolderChange; onFirstBuy?: () => void }>) {
  if (!activity && !holderChange) return null;
  return <span className={styles.activity}>
    <HolderChange change={holderChange} />
    {activity ? <>
      <VolumeLine firstBuy={activity.firstBuy} onFirstBuy={onFirstBuy} volume={activity.volume} />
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
