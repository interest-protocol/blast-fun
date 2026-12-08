import { Fragment, type ReactNode } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import type { CoinActivityView } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import styles from "./CoinMeta.module.css";

export type CoinMetaProps = Readonly<{
  /** Leads the line: the ticker on a line row, the coin's links on a rich row. */
  lead?: ReactNode;
  /** How long ago it launched ("3h"); omitted where the lane does not show it. */
  age?: string | null;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  activity?: CoinActivityView;
}>;

/** One figure on the line: what it shows, and what a pointer's title and a screen reader say. */
function Fact({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <span className="num" title={label}>
      <span aria-hidden="true">{children}</span>
      <span className="vh">{label}</span>
    </span>
  );
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `links · 3h · 👥 31 · Vol $87 · 5m $12 · 4 DEX · 3 buys · 1 sells · Liq $9K`. Every figure
 * the coin has stays; only a part with nothing to say is left out (no age, no zero holders, no
 * volume without a figure), so a row never shows a dash or a zero. The holder count is the one
 * white figure on the line, so how many people hold it reads at a glance.
 */
export function CoinMeta({ lead, age, holders, holderChange, activity }: CoinMetaProps) {
  const volume = activity?.volume.text && activity.volume.text !== "$0" ? activity.volume : null;
  const parts: ReactNode[] = [];
  if (lead) parts.push(lead);
  if (age) parts.push(<span className="num" key="age">{age}</span>);
  if (holders) parts.push(
    <span className={styles.holders} key="holders" title={holdersLabel(holders)}>
      <HolderIcon />
      <span aria-hidden="true" className={styles.strong}><LiveRollText text={holdersText(holders)} /></span>
      <span className="vh">{holdersLabel(holders)}</span>
      <HolderChange change={holderChange} />
    </span>,
  );
  else if (holderChange) parts.push(<HolderChange change={holderChange} key="holders" />);
  if (volume) parts.push(<Fact key="volume" label={volume.label}>Vol <LiveRollText key={volume.window} text={volume.text!} /></Fact>);
  if (activity?.recentVolume) parts.push(<Fact key="recent" label={activity.recentVolume.label}>5m <LiveRollText text={activity.recentVolume.text} /></Fact>);
  if (activity?.dexSwaps) parts.push(<Fact key="dex" label={activity.dexSwaps.label}><LiveRollText key={`dex-${activity.volume.window}`} text={activity.dexSwaps.text} /> DEX</Fact>);
  if (activity?.tradeSides) parts.push(
    <Fact key="sides" label={activity.tradeSides.label}>
      <LiveRollText key={`buys-${activity.volume.window}`} text={activity.tradeSides.buys} /> buys · <LiveRollText key={`sells-${activity.volume.window}`} text={activity.tradeSides.sells} /> sells
    </Fact>,
  );
  if (activity?.liquidity) parts.push(<Fact key="liq" label={activity.liquidity.label}>Liq {activity.liquidity.text}</Fact>);
  if (!parts.length) return null;
  return (
    <span className={`k-row-sub ${styles.meta}`}>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index ? <span aria-hidden="true" className={styles.dot}>·</span> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
