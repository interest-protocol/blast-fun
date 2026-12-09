import type { ReactNode } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { FirstBuyCue, type CoinActivityView, type FirstBuyPress } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { fastHolderGrowth, holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import { countNoun, shownCount, type Standouts } from "./desktop/coin.ts";
import styles from "./CoinMeta.module.css";

export type CoinMetaProps = Readonly<{
  /** Leads the line: the ticker on a line row, the coin's links on a rich row. */
  lead?: ReactNode;
  /** How long ago it launched ("3h"); omitted where the lane does not show it. */
  age?: string | null;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  activity?: CoinActivityView;
  /** The figures at the top of the lane (`laneStandouts`), drawn pink. */
  standout?: Standouts;
  /**
   * Keep the line to one row, so every row in a lane has the same height. A part that does not fit
   * drops whole, with its dot, rather than wrapping or being cut mid-figure; the parts are in order
   * of importance, so the last ones (buys and sells, liquidity) go first.
   */
  oneLine?: boolean;
  /** A never-traded coin's `First buy` press: the row's ⚡, outside the row's link. */
  onFirstBuy?: FirstBuyPress;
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

function holderPart(holders: number | null | undefined, holderChange: RecentHolderChange | undefined, top = false): Part | null {
  if (holders) return { key: "holders", node: (
    <span className={styles.holders} title={holdersLabel(holders)}>
      <HolderIcon />
      <span aria-hidden="true" className={top || fastHolderGrowth(holders, holderChange) ? styles.standout : styles.strong}><LiveRollText text={holdersText(holders)} /></span>
      <span className="vh">{holdersLabel(holders)}</span>
      <HolderChange change={holderChange} />
    </span>
  ) };
  return holderChange ? { key: "holders", node: <HolderChange change={holderChange} /> } : null;
}

/** Buys and sells, each only when someone made one. */
function sidesPart(activity: CoinActivityView, top = false): Part | null {
  const sides = activity.tradeSides;
  if (!sides) return null;
  const { window } = activity.volume;
  const buys = shownCount(sides.buys) ? <><span className={top ? styles.standout : undefined}><LiveRollText key={`buys-${window}`} text={sides.buys} /></span> {countNoun(sides.buys, "buy", "buys")}</> : null;
  const sells = shownCount(sides.sells) ? <><LiveRollText key={`sells-${window}`} text={sides.sells} /> {countNoun(sides.sells, "sell", "sells")}</> : null;
  if (!buys && !sells) return null;
  return { key: "sides", node: <Fact label={sides.label}>{buys}{buys && sells ? " · " : null}{sells}</Fact> };
}

function activityParts(activity: CoinActivityView | undefined, standout: Standouts = {}, onFirstBuy?: FirstBuyPress): Part[] {
  if (!activity) return [];
  // Nobody has bought it yet: the line's activity is the First buy cue (a press where the row has a ⚡).
  if (activity.firstBuy) return [{ key: "first", node: <FirstBuyCue press={onFirstBuy} /> }];
  const { volume, liquidity } = activity;
  const parts: (Part | null)[] = [
    shownCount(volume.text) ? { key: "volume", node: <Fact label={volume.label}>Vol <span className={standout.volume ? styles.standout : styles.strong}><LiveRollText key={volume.window} text={volume.text} /></span></Fact> } : null,
    sidesPart(activity, standout.buys),
    shownCount(liquidity?.text) ? { key: "liq", node: <Fact label={liquidity!.label}>Liq <span className={standout.liquidity ? styles.standout : undefined}>{liquidity!.text}</span></Fact> } : null,
  ];
  return parts.filter((part): part is Part => part !== null);
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `3h · 👥 31 · Vol $87 · 3 buys · 1 sells · Liq $9K`. A part with nothing to say is left
 * out (no age, no zero count, no figure without a value), so a row never shows a dash or a zero.
 * The volume carries no window: the lane's header already names it. The trade count and the
 * 5-minute volume are left out: the first is noise beside the volume, and the second read as a
 * price (Jose, 2026-12-08). The holder count and the volume are the line's white figures, so they
 * read at a glance. Pink is signal: any figure at the top of its lane (`laneStandouts`), and holders
 * arriving fast (`fastHolderGrowth`). Each part draws its own dot,
 * so a part that drops off the end of a one-line row takes its dot with it; each keeps its own key,
 * so a part that comes or goes never remounts its neighbours' live figures.
 */
export function CoinMeta({ lead, age, holders, holderChange, activity, standout = {}, oneLine = false, onFirstBuy }: CoinMetaProps) {
  const parts = [
    lead ? { key: "lead", node: lead } : null,
    age ? { key: "age", node: <span className="num">{age}</span> } : null,
    holderPart(holders, holderChange, standout.holders),
    ...activityParts(activity, standout, onFirstBuy),
  ].filter((part): part is Part => part !== null);
  if (!parts.length) return null;
  return (
    <span className={`k-row-sub ${styles.meta}`} data-one-line={oneLine || undefined} data-press={oneLine && activity?.firstBuy && onFirstBuy ? true : undefined}>
      {parts.map(({ key, node }) => <span className={styles.part} key={key}>{node}</span>)}
    </span>
  );
}
