import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import type { MouseEvent, ReactNode } from "react";

import { BoltIcon } from "../../Icons.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { HolderChange } from "./HolderCount.tsx";
import styles from "./CoinActivity.module.css";
import standoutStyles from "./Standout.module.css";
import type { RecentHolderChange } from "./holder-count-text.ts";
import { hasVolume, LAST_TRADE_WORDS } from "./card-figures.ts";
import { countNoun } from "./desktop/coin.ts";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string; partial?: boolean; followed?: true }>;
  /** `zero`: a complete count of nothing. The card's own Vol 5m cell draws it; the inline chip skips it. */
  recentVolume?: Readonly<{ text: string; label: string; zero?: true }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  /** The window's total trades: curve trades plus Cetus and Bluefin swaps. */
  trades?: Readonly<{ text: string; label: string }>;
  flow?: Readonly<{ bought: string | null; sold: string | null }>;
  largest?: string;
  tradeSides?: Readonly<{ buys: string; sells: string; label: string }>;
  /**
   * Nobody traded it for a day: its last real trade, in the empty volume's place, so a quiet coin still says when
   * somebody was here. `usd` is null when only the time is known.
   */
  lastTrade?: Readonly<{ side: "buy" | "sell" | null; usd: string | null; age: string; label: string }>;
  /** Nobody has ever traded it (a lifetime fact, `neverTraded`): the volume line becomes the First buy cue. */
  firstBuy?: boolean;
}>;

/** The inline 5m chip. A complete count of nothing draws nothing here: a zero chip on every quiet
 * row is the noise trader-arcade BULL-1 removes. The card's own labelled Vol 5m cell still shows $0. */
export function RecentVolume({ volume }: Readonly<{ volume: NonNullable<CoinActivityView["recentVolume"]> }>) {
  if (volume.zero) return null;
  return <span className={styles.recentVolume} title={volume.label}>
    <span aria-hidden="true">5m <LiveRollText text={volume.text} /></span>
    <span className="vh">{volume.label}</span>
  </span>;
}

/**
 * "Buy $12 3d": a quiet coin's last trade, its side in the trade colours, for a place that says it aloud itself.
 * `labelled` (a card's cell under `lastTradeLabel`) leaves out the side word.
 */
export function LastTrade({ trade, labelled = false }: Readonly<{ trade: NonNullable<CoinActivityView["lastTrade"]>; labelled?: boolean }>) {
  const { word } = LAST_TRADE_WORDS[trade.side ?? "unknown"];
  const text = [labelled ? null : word, trade.usd].filter(Boolean).join(" ");
  return <span className={styles.lastTrade}>{text ? <><span data-side={trade.side ?? undefined}>{text}</span> </> : null}{trade.age}</span>;
}

/** What pressing `First buy` does: the card's own ⚡ press, with its spoken name. */
export type FirstBuyPress = Readonly<{
  label: string;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
  /** The press sends a buy; a presale's opens its sheet. */
  signs: boolean;
  /** This coin's buy is on its way. */
  busy: boolean;
}>;

/**
 * The `First buy` cue for a coin nobody has ever traded: the ⚡ and the words, in the bolt's pink.
 * With `press` it is a real opener: the same press as the card's ⚡, so it buys, or opens Quick
 * Buy when the amount is not set or not affordable, exactly as the ⚡ does. Its hit area is 44 px
 * tall. Without `press` (no ⚡ on this surface) it is the words alone.
 */
export function FirstBuyCue({ press, className }: Readonly<{ press?: FirstBuyPress; className?: string }>) {
  if (!press) return <span className={clsx(styles.firstBuy, className)}>First buy</span>;
  return <BoardAction surface="firstBuy" data-cursor={press.signs ? "buy" : undefined} aria-busy={press.busy || undefined} aria-label={press.label} title={press.label} className={clsx(styles.firstBuy, className)} onClick={press.onPress}>
    <BoltIcon size={10} />First buy
  </BoardAction>;
}

/**
 * The volume line: the cue for an untraded coin (unless the surface draws it elsewhere, `cue`
 * false), else the volume; an unknown volume is spoken only, never a bar that never fills.
 * `hideEmpty` (the grid's picture card) leaves out a zero volume as well.
 */
function VolumeLine({ volume, lastTrade, firstBuy, onFirstBuy, cue, hideEmpty, notable }: Readonly<{
  volume: CoinActivityView["volume"]; lastTrade?: CoinActivityView["lastTrade"]; firstBuy?: boolean; onFirstBuy?: FirstBuyPress; cue: boolean; hideEmpty: boolean; notable: boolean;
}>) {
  if (firstBuy) return cue ? <FirstBuyCue press={onFirstBuy} /> : <span className="vh">Nobody has bought it yet</span>;
  if (lastTrade) return <Figure label={lastTrade.label}><LastTrade trade={lastTrade} /></Figure>;
  if (hideEmpty && !hasVolume(volume)) return null;
  if (volume.text === null) return <span className="vh">{volume.label}</span>;
  return <Figure label={volume.label}>Vol {volume.window} <span className={notable ? standoutStyles.emphasis : undefined}><LiveRollText key={volume.window} text={volume.text} /></span></Figure>;
}

/**
 * The activity line. `counts={false}` leaves out the trade count and the buys and sells, for a
 * surface that shows the window's trades as its own TX figure (the desktop card);
 * `firstBuyCue={false}` leaves the `First buy` cue to a press outside a link (the phone card);
 * `hideEmpty` (the grid's picture card) leaves out a volume that is missing or zero. `notableVolume`
 * marks a volume at the top of its Home list (`laneStandouts`).
 */
export function CoinActivity({ activity, holderChange, onFirstBuy, counts = true, firstBuyCue = true, hideEmpty = false, notableVolume = false, className }: Readonly<{
  activity?: CoinActivityView; holderChange?: RecentHolderChange; onFirstBuy?: FirstBuyPress; counts?: boolean; firstBuyCue?: boolean; hideEmpty?: boolean; notableVolume?: boolean; className?: string;
}>) {
  if (!activity && !holderChange) return null;
  const period = activity?.volume.window;
  return <span className={clsx(styles.activity, className)}>
    <HolderChange change={holderChange} />
    {activity ? <VolumeLine cue={firstBuyCue} firstBuy={activity.firstBuy} hideEmpty={hideEmpty} onFirstBuy={onFirstBuy} lastTrade={activity.lastTrade} notable={notableVolume} volume={activity.volume} /> : null}
    {activity?.recentVolume ? <RecentVolume volume={activity.recentVolume} /> : null}
    {counts && activity?.trades ? <Figure label={activity.trades.label}><LiveRollText key={`trades-${period}`} text={activity.trades.text} /> {countNoun(activity.trades.text, "trade", "trades")}</Figure> : null}
    {counts && activity?.tradeSides ? <Figure label={activity.tradeSides.label}>
      <LiveRollText key={`buys-${period}`} text={activity.tradeSides.buys} /> {countNoun(activity.tradeSides.buys, "buy", "buys")} · <LiveRollText key={`sells-${period}`} text={activity.tradeSides.sells} /> {countNoun(activity.tradeSides.sells, "sell", "sells")}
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
