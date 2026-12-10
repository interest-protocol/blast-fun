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
  /**
   * Closes the line, after every figure. A narrow row (the phone's) clips from the end, so what goes
   * here is what the row gives up first: the coin's links, which the coin page shows in full.
   */
  trail?: ReactNode;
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
  /**
   * A row with about 140px for the whole line (the phone's). Three figures is all that fits, so the
   * line keeps how old it is, how many hold it and how much traded, and leaves the buys, sells,
   * liquidity and the five-minute holder move to the coin page. Holders arriving fast still turn the
   * count pink, which is the part of that move a scanning eye actually uses. Without this the extras
   * are clipped away on every row anyway, while each still mounts a figure that re-renders on every trade.
   */
  compact?: boolean;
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

function holderPart(holders: number | null | undefined, holderChange: RecentHolderChange | undefined, top = false, compact = false): Part | null {
  if (holders) return { key: "holders", node: (
    <span className={styles.holders} title={holdersLabel(holders)}>
      <HolderIcon />
      <span aria-hidden="true" className={top || fastHolderGrowth(holders, holderChange) ? styles.standout : styles.strong}><LiveRollText text={holdersText(holders)} /></span>
      <span className="vh">{holdersLabel(holders)}</span>
      {compact ? null : <HolderChange change={holderChange} />}
    </span>
  ) };
  if (compact || !holderChange) return null;
  return { key: "holders", node: <HolderChange change={holderChange} /> };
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

function activityParts(activity: CoinActivityView | undefined, standout: Standouts = {}, onFirstBuy?: FirstBuyPress, compact = false): Part[] {
  if (!activity) return [];
  // Nobody has bought it yet: the line's activity is the First buy cue (a press where the row has a ⚡).
  if (activity.firstBuy) return [{ key: "first", node: <FirstBuyCue press={onFirstBuy} /> }];
  const { volume, liquidity } = activity;
  const parts: (Part | null)[] = [
    shownCount(volume.text) ? { key: "volume", node: <Fact label={volume.label}>Vol <span className={standout.volume ? styles.standout : styles.strong}><LiveRollText key={volume.window} text={volume.text} /></span></Fact> } : null,
    compact ? null : sidesPart(activity, standout.buys),
    !compact && shownCount(liquidity?.text) ? { key: "liq", node: <Fact label={liquidity!.label}>Liq <span className={standout.liquidity ? styles.standout : undefined}>{liquidity!.text}</span></Fact> } : null,
  ];
  return parts.filter((part): part is Part => part !== null);
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `3h · 👥 31 · Vol $87 · 3 buys · 1 sells · Liq $9K`. A part with nothing to say is left
 * out (no age, no zero count, no figure without a value), so a row never shows a dash or a zero.
 * The parts run in order of worth, because a one-line row clips from the end, and `trail` is last of
 * all. A wide line reads how old it is, how many hold it, then how much traded and the rest. A
 * `compact` one swaps the last two, so that the volume outlives the holder count where only two fit.
 * The volume carries no window: the lane's header already names it. The trade count and the
 * 5-minute volume are left out: the first is noise beside the volume, and the second read as a
 * price (Jose, 2026-12-08). The holder count and the volume are the line's white figures, so they
 * read at a glance. Pink is signal: any figure at the top of its lane (`laneStandouts`), and holders
 * arriving fast (`fastHolderGrowth`). Each part draws its own dot,
 * so a part that drops off the end of a one-line row takes its dot with it; each keeps its own key,
 * so a part that comes or goes never remounts its neighbours' live figures.
 */
export function CoinMeta({ lead, trail, age, holders, holderChange, activity, standout = {}, oneLine = false, onFirstBuy, compact = false }: CoinMetaProps) {
  const agePart = age ? { key: "age", node: <span className="num">{age}</span> } : null;
  const holderCount = holderPart(holders, holderChange, standout.holders, compact);
  const traded = activityParts(activity, standout, onFirstBuy, compact);
  // The press never gives way, and on a narrow line it and the links together leave the age nothing:
  // it shrank to no width at all and left its dot behind. The links are what the row gives up first
  // anyway, and the press is the one thing on that line worth a tap, so the press takes the room.
  const press = Boolean(compact && activity?.firstBuy && onFirstBuy);
  // A narrow line is cut from the back, so its order is what the row gives up last. How old it is and
  // how much traded decide whether a launch is worth a tap: one says whether you are early, the other
  // whether anyone is there. The holder count goes after them, because it moves with the volume.
  const parts = [
    lead ? { key: "lead", node: lead } : null,
    agePart,
    ...(compact ? [...traded, holderCount] : [holderCount, ...traded]),
    trail && !press ? { key: "trail", node: trail } : null,
  ].filter((part): part is Part => part !== null);
  if (!parts.length) return null;
  return (
    <span className={`k-row-sub ${styles.meta}`} data-one-line={oneLine || undefined} data-press={oneLine && activity?.firstBuy && onFirstBuy ? true : undefined}>
      {parts.map(({ key, node }) => <span className={styles.part} data-part={key} key={key}>{node}</span>)}
    </span>
  );
}
