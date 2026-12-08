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

type Part = Readonly<{ key: string; node: ReactNode }>;

/** A count worth showing: a real figure above zero ("0", "$0" and blanks say nothing). */
function counts(text: string | null | undefined): text is string {
  return Boolean(text) && !/^\$?0$/.test(text!);
}

function holderPart(holders: number | null | undefined, holderChange: RecentHolderChange | undefined): Part | null {
  if (holders) return { key: "holders", node: (
    <span className={styles.holders} title={holdersLabel(holders)}>
      <HolderIcon />
      <span aria-hidden="true" className={styles.strong}><LiveRollText text={holdersText(holders)} /></span>
      <span className="vh">{holdersLabel(holders)}</span>
      <HolderChange change={holderChange} />
    </span>
  ) };
  return holderChange ? { key: "holders", node: <HolderChange change={holderChange} /> } : null;
}

/** Buys and sells, each only when someone made one. */
function sidesPart(activity: CoinActivityView): Part | null {
  const sides = activity.tradeSides;
  if (!sides) return null;
  const { window } = activity.volume;
  const buys = counts(sides.buys) ? <><LiveRollText key={`buys-${window}`} text={sides.buys} /> buys</> : null;
  const sells = counts(sides.sells) ? <><LiveRollText key={`sells-${window}`} text={sides.sells} /> sells</> : null;
  if (!buys && !sells) return null;
  return { key: "sides", node: <Fact label={sides.label}>{buys}{buys && sells ? " · " : null}{sells}</Fact> };
}

function activityParts(activity: CoinActivityView | undefined): Part[] {
  if (!activity) return [];
  const { volume, recentVolume, dexSwaps, liquidity } = activity;
  const parts: (Part | null)[] = [
    counts(volume.text) ? { key: "volume", node: <Fact label={volume.label}>Vol {volume.window} <LiveRollText key={volume.window} text={volume.text} /></Fact> } : null,
    recentVolume ? { key: "recent", node: <Fact label={recentVolume.label}>5m <LiveRollText text={recentVolume.text} /></Fact> } : null,
    counts(dexSwaps?.text) ? { key: "dex", node: <Fact label={dexSwaps!.label}><LiveRollText key={`dex-${volume.window}`} text={dexSwaps!.text} /> DEX</Fact> } : null,
    sidesPart(activity),
    counts(liquidity?.text) ? { key: "liq", node: <Fact label={liquidity!.label}>Liq {liquidity!.text}</Fact> } : null,
  ];
  return parts.filter((part): part is Part => part !== null);
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `links · 3h · 👥 31 · Vol 24h $87 · 5m $12 · 4 DEX · 3 buys · 1 sells · Liq $9K`. Every
 * figure the coin has stays; only a part with nothing to say is left out (no age, no zero count,
 * no figure without a value), so a row never shows a dash or a zero. The holder count is the one
 * white figure on the line, so how many people hold it reads at a glance. Each part keeps its own
 * key, so a part that comes or goes (the 5m volume) never remounts its neighbours' live figures.
 */
export function CoinMeta({ lead, age, holders, holderChange, activity }: CoinMetaProps) {
  const parts = [
    lead ? { key: "lead", node: lead } : null,
    age ? { key: "age", node: <span className="num">{age}</span> } : null,
    holderPart(holders, holderChange),
    ...activityParts(activity),
  ].filter((part): part is Part => part !== null);
  if (!parts.length) return null;
  return (
    <span className={`k-row-sub ${styles.meta}`}>
      {parts.map(({ key, node }, index) => (
        <Fragment key={key}>
          {index ? <span aria-hidden="true" className={styles.dot}>·</span> : null}
          {node}
        </Fragment>
      ))}
    </span>
  );
}
