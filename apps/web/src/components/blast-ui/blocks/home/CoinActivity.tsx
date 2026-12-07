import { LiveRollText } from "../../kit/LiveRollText.tsx";
import styles from "./CoinActivity.module.css";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  dexSwaps?: Readonly<{ text: string; label: string }>;
}>;

export function CoinActivity({ activity }: Readonly<{ activity?: CoinActivityView }>) {
  if (!activity) return null;
  const { volume, dexSwaps, liquidity } = activity;
  return <span className={styles.activity}>
    <span aria-hidden="true" className="num" title={volume.label}>
      Vol {volume.window} <LiveRollText key={volume.window} text={volume.text} />
    </span>
    <span className="vh">{volume.label}</span>
    {dexSwaps ? <>
      <span aria-hidden="true" className="num" title={dexSwaps.label}>
        <LiveRollText key={`dex-${volume.window}`} text={dexSwaps.text} /> DEX
      </span>
      <span className="vh">{dexSwaps.label}</span>
    </> : null}
    {liquidity ? <>
      <span aria-hidden="true" className="num" title={liquidity.label}>Liq {liquidity.text}</span>
      <span className="vh">{liquidity.label}</span>
    </> : null}
  </span>;
}
