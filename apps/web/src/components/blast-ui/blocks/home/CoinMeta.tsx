"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { SellReturn } from "../../SellReturn.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { FirstBuyCue, LastTrade, type CoinActivityView, type FirstBuyPress } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { fastHolderGrowth, holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import { popView, type TradePop, countNoun, shownCount, type Standouts } from "./desktop/coin.ts";
import { useFeedLive } from "./feed-live.tsx";
import { figureOnTurn } from "./figure-slot.ts";
import { useFigureTurn } from "./figure-turn.ts";
import styles from "./CoinMeta.module.css";

export type CoinMetaProps = Readonly<{
  pop?: TradePop | null;
  /** Leads the line, before every figure: the ticker on a line row. */
  lead?: ReactNode;
  /**
   * Closes the line, after every figure. A narrow row (the phone's) clips from the end, so what goes
   * here is what the row gives up first: the coin's links, which the coin page shows in full.
   */
  trail?: ReactNode;
  /** How long ago it launched ("3h"); omitted where the lane does not show it. */
  age?: string | null;
  holders?: number | null;
  /** A presale's backers, in the holders' place: nobody holds its coin yet. */
  backers?: number;
  holderChange?: RecentHolderChange;
  activity?: CoinActivityView;
  /** The figures at the top of the lane (`laneStandouts`), in bold. */
  standout?: Standouts;
  /**
   * Keep the line to one row, so every row in a lane has the same height. A part that does not fit
   * wraps onto a second line that is clipped away, so it drops whole, with its dot, rather than being
   * cut mid-figure. The parts are in order of importance, so the last one goes first.
   */
  oneLine?: boolean;
  board?: boolean;
  /** A never-traded coin's `First buy` press: the row's ⚡, outside the row's link. */
  onFirstBuy?: FirstBuyPress;
  /**
   * A row with about 140px for the whole line (the phone's). Volume and holders share
   * one slot beside the age, and stand side by side where the lane shows no age. Trades, buys and sells
   * and liquidity stay off it: they are on the coin page. The
   * five-minute holder move also stays off, but holders arriving fast still emphasize the count and
   * say so in the spoken label, since colour alone is not a signal everyone gets.
   */
  compact?: boolean;
  /**
   * Room for one figure beside Sell. Beside an age it is the turning slot, and PhoneCoinRow keeps the age in
   * the markup and hides it only when the line cannot fit a complete figure beside it. Without one it is the volume.
   */
  tight?: boolean;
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

/** `speak` is what a reader hears when this figure is one of several taking turns in a slot. */
type Part = Readonly<{ key: string; node: ReactNode; speak?: string }>;

function holderPart(holders: number | null | undefined, holderChange: RecentHolderChange | undefined, top = false, compact = false): Part | null {
  if (holders) {
    // A narrow row draws the fast-growth signal in bold, having dropped the "+24 in 5m" that carries
    // it in words. Colour is not a signal a reader or a colour-blind eye gets, so the words go in the
    // spoken label instead of being lost with the figure.
    const fast = fastHolderGrowth(holders, holderChange);
    const spoken = fast && compact && holderChange ? `${holdersLabel(holders)}, ${holderChange.count} more in the last 5 minutes` : holdersLabel(holders);
    return { key: "holders", speak: spoken, node: (
    <span className={styles.holders} title={spoken}>
      <HolderIcon />
      <span aria-hidden="true" className={clsx("num", top || fast ? styles.standout : styles.strong)}><LiveRollText text={holdersText(holders)} /></span>
      <span className="vh">{spoken}</span>
      {compact ? null : <HolderChange change={holderChange} />}
    </span>
  ) };
  }
  if (compact || !holderChange) return null;
  return { key: "holders", node: <HolderChange change={holderChange} /> };
}

/** A presale's backers, in the holder count's place and drawing. */
function backersPart(backers: number): Part | null {
  if (!backers) return null;
  const spoken = holdersLabel(backers, "backer");
  return { key: "holders", speak: spoken, node: (
    <span className={styles.holders} title={spoken}>
      <HolderIcon />
      <span aria-hidden="true" className={clsx("num", styles.strong)}><LiveRollText text={holdersText(backers)} /></span>
      <span className="vh">{spoken}</span>
    </span>
  ) };
}

/** Who is in: a presale's backers, any other coin's holders. */
function peoplePart({ backers, board, compact, holderChange, holders, standout }: Pick<CoinMetaProps, "backers" | "board" | "compact" | "holderChange" | "holders" | "standout">): Part | null {
  return backers === undefined ? holderPart(holders, holderChange, standout?.holders, compact || Boolean(board)) : backersPart(backers);
}

/** Buys and sells, each only when someone made one. */
function sidesPart(activity: CoinActivityView, top = false): Part | null {
  const sides = activity.tradeSides;
  if (!sides) return null;
  const { window } = activity.volume;
  const buys = shownCount(sides.buys) ? <><span className={top ? styles.standout : undefined}><LiveRollText key={`buys-${window}`} text={sides.buys} /></span> {countNoun(sides.buys, "buy", "buys")}</> : null;
  const sells = shownCount(sides.sells) ? <><LiveRollText key={`sells-${window}`} text={sides.sells} /> {countNoun(sides.sells, "sell", "sells")}</> : null;
  if (!buys && !sells) return null;
  return { key: "sides", speak: sides.label, node: <Fact label={sides.label}>{buys}{buys && sells ? " · " : null}{sells}</Fact> };
}

function activityParts(activity: CoinActivityView | undefined, standout: Standouts = {}, onFirstBuy?: FirstBuyPress): Part[] {
  if (!activity) return [];
  // Nobody has bought it yet: the line's activity is the First buy cue (a press where the row has a ⚡).
  if (activity.firstBuy) return [{ key: "first", node: <FirstBuyCue press={onFirstBuy} /> }];
  const { lastTrade, volume, liquidity } = activity;
  const parts: (Part | null)[] = [
    shownCount(volume.text) ? { key: "volume", speak: volume.label, node: <Fact label={volume.label}>Vol <span className={standout.volume ? styles.standout : styles.strong}><LiveRollText key={volume.window} text={volume.text} /></span></Fact> }
      : lastTrade ? { key: "volume", speak: lastTrade.label, node: <Fact label={lastTrade.label}><LastTrade trade={lastTrade} /></Fact> } : null,
    sidesPart(activity, standout.buys),
    shownCount(liquidity?.text) ? { key: "liq", speak: liquidity!.label, node: <Fact label={liquidity!.label}>Liq <span className={standout.liquidity ? styles.standout : undefined}>{liquidity!.text}</span></Fact> } : null,
  ];
  return parts.filter((part): part is Part => part !== null);
}

type FigurePlan = Readonly<{
  figures: readonly Drawn[];
  /** The figures share one slot and take turns in it, on the clock every row shares. */
  rotating: boolean;
  /**
   * What a reader hears when the eye is shown one figure at a time: both, always. The row is named by
   * this line, so a name that changed every three seconds would leave a reader hearing whichever
   * figure the clock had landed on, with no way to wait for the other.
   */
  spoken: string | null;
}>;

/** A line that shows everything it has: no clock, nothing to say twice. */
function still(parts: readonly (Part | null | undefined)[]): FigurePlan {
  return { figures: parts.filter((part): part is Part => Boolean(part)), rotating: false, spoken: null };
}

/**
 * Which figures the line shows. A wide line shows every one. A narrow one shows the two a list is
 * compared by, volume and holders: side by side where the lane shows no age, and in turns where the
 * age leaves room for one. Which of the two is up is the clock's answer and never the coin's, so the
 * whole list can be read down. A quiet coin's last trade is its volume here, turn included. A Sell button in a lane with no age keeps the volume, which every row
 * around it leads with.
 */
function planFigures({ age, backers, compact, holderCount, quiet, tight, traded }: Readonly<{
  age?: string | null;
  backers?: number;
  compact: boolean;
  holderCount: Part | null;
  /** Its last trade stands where volume would. */
  quiet: boolean;
  tight?: boolean;
  traded: readonly Part[];
}>): FigurePlan {
  // A quiet coin's last trade comes first, so a narrow column drops the holders and keeps it.
  if (!compact) return still(quiet ? [traded[0], holderCount, ...traded.slice(1)] : [holderCount, ...traded]);
  // A First buy cue, pressable or not, is a call to action rather than a figure. It stays put:
  // rotating a press would move a 44px target out from under a thumb (floor 3), and a cue that
  // comes and goes is an invitation nobody can rely on.
  if (traded.some((part) => part.key === "first")) return still(traded);
  const figures = still([traded.find((part) => part.key === "volume"), holderCount]);
  // A presale has backers and no volume, so it has nothing to take turns with.
  if (backers !== undefined || !(tight || age) || figures.figures.length === 0) return figures;
  const spoken = figures.figures.map((part) => part.speak).filter(Boolean).join(", ");
  return age ? { ...figures, rotating: true, spoken } : { figures: figures.figures.slice(0, 1).map((part) => ({ ...part, hidden: true })), rotating: false, spoken };
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `3h · 👥 31 · Vol $87 · 3 buys · 1 sells · Liq $9K`. A part with nothing to say is left
 * out (no age, no zero count, no figure without a value), so a row never shows a dash or a zero.
 * The parts run in order of worth, because a one-line row clips from the end, and `trail` is last of
 * all. A wide line reads how old it is, how many hold it, then how much traded and the rest.
 * A `compact` one has room for about one figure after the age, so volume and holders take turns in that
 * slot, and every row shows the same one at the same time (HEAT-6, Jose 2026-12-28).
 * The volume carries no window: the lane's header already names it. The 5-minute volume is left
 * out, because it read as a price (Jose, 2026-12-08). The holder count and the volume are the line's white figures, so they
 * read at a glance. Extra weight marks any figure at the top of its lane (`laneStandouts`), and holders
 * arriving fast (`fastHolderGrowth`). Each part draws its own dot,
 * so a part that drops off the end of a one-line row takes its dot with it; each keeps its own key,
 * so a part that comes or goes never remounts its neighbours' live figures.
 */
/**
 * Every figure that shares the turning slot, stacked in one grid cell with the active one shown.
 * They are all mounted so the cell is as wide as the widest of them and the slot never resizes:
 * that is what keeps the links after it from blinking and sliding on the clock. A few extra nodes a
 * row is the price, and the wide line mounts them all anyway.
 */
function TurningSlot({ active, taking }: Readonly<{ active: string; taking: readonly Part[] }>) {
  return <span className={styles.slot}>
    {taking.map((part) => <span data-on={part.key === active || undefined} key={part.key}>{part.node}</span>)}
  </span>;
}

type Drawn = Part & Readonly<{ hidden?: boolean; empty?: boolean }>;

/** The figures to draw: all of them, or the one slot they share. A reader hears `plan.spoken` for the slot. */
function drawnFigures(plan: FigurePlan, turn: number): readonly Drawn[] {
  if (!plan.rotating) return plan.figures;
  const active = figureOnTurn(turn);
  return [{ key: "turn", hidden: true, empty: !plan.figures.some((part) => part.key === active), node: <TurningSlot active={active} taking={plan.figures} /> }];
}

/** The line's parts in the order it gives them up: lead, age, the figures, then the links. */
function metaParts({ agePart, figures, lead, press, trail }: Readonly<{
  agePart: Part | null;
  figures: readonly Drawn[];
  lead: ReactNode;
  press: boolean;
  trail: ReactNode;
}>): readonly Drawn[] {
  return [
    lead ? { key: "lead", node: lead } : null,
    agePart,
    ...figures,
    trail && !press ? { key: "trail", node: trail } : null,
  ].filter((part): part is Drawn => part !== null);
}

function tradeCueForLine(oneLine: boolean, press: boolean, pop: CoinMetaProps["pop"]) {
  return oneLine && !press && pop ? <TradeCue key={pop.id} pop={pop} /> : null;
}

// A held phone row may leave less than 90px beside Sell. Give up the
// redundant side word first, then fit the whole signed amount and its unit.
// All cues of a frame are measured together, so a burst of trades lays the page out once and not once per cue.
function fitCues(cues: readonly HTMLElement[]) {
  const seen = cues.map((cue) => ({ cue, room: (cue.parentElement?.clientWidth ?? 0) - 1 })).filter(({ room }) => room > 0);
  for (const { cue } of seen) cue.removeAttribute("data-tight");
  const tight = seen.filter(({ cue, room }) => cue.offsetWidth > room);
  for (const { cue } of tight) cue.setAttribute("data-tight", "");
  const fits = seen.map(({ cue, room }) => Math.min(1, room / Math.max(1, cue.offsetWidth)));
  seen.forEach(({ cue }, index) => cue.style.setProperty("--cue-fit", String(fits[index])));
}

const cueOf = new WeakMap<Element, HTMLElement>();
let cueSizes: ResizeObserver | undefined;

/** Fits the cue before its first paint, and again whenever its line or its text changes width. */
function fitTradeCue(node: HTMLSpanElement) {
  const line = node.parentElement;
  if (!line) return;
  if (typeof ResizeObserver === "undefined") return fitCues([node]);
  const watched = [line, node];
  const sizes = cueSizes ??= new ResizeObserver((changes) =>
    fitCues([...new Set(changes.flatMap(({ target }) => cueOf.get(target) ?? []))]));
  for (const element of watched) {
    cueOf.set(element, node);
    sizes.observe(element);
  }
  return () => {
    for (const element of watched) {
      // A newer cue on the same line keeps its own watch.
      if (cueOf.get(element) !== node) continue;
      cueOf.delete(element);
      sizes.unobserve(element);
    }
  };
}

function TradeCue({ pop }: { pop: TradePop }) {
  const cue = popView(pop);
  const side = pop.side === "buy" ? "Buy" : "Sell";
  return <span ref={fitTradeCue} className={styles.cue} data-side={pop.side} data-tier={cue.tier} aria-hidden="true">
    {cue.text !== side && <span>{side} </span>}{cue.text}
    {pop.side === "sell" && pop.sellReturn && <> <SellReturn value={pop.sellReturn} /></>}
  </span>;
}

export function CoinMeta({ board, pop, lead, trail, age, holders, backers, holderChange, activity, standout = {}, oneLine = false, onFirstBuy, compact = false, tight = false }: CoinMetaProps) {
  const feedLive = useFeedLive();
  // The phone's rich row names itself from this line and from `RichLabel`, which says "2m old" in
  // words, so a bare "2m" here made a reader hear the age twice. The eye still needs it.
  const agePart = coinAge(age, compact);
  const traded = activityParts(activity, standout, onFirstBuy);
  // The press never gives way, and on a narrow line anything after it is squeezed to nothing or pushed
  // over the market cap: the age shrank to no width at all and left its dot behind. The press is the
  // one thing on that line worth a tap, so it takes the room and ends the line. The links and the
  // holder count both wait on the coin page, which is where a coin nobody has bought is read anyway.
  const firstBuy = Boolean(activity?.firstBuy && onFirstBuy);
  const press = compact && firstBuy;
  const holderCount = peoplePart({ backers, board, compact, holderChange, holders, standout });
  const plan = planFigures({ age, backers, compact, holderCount, quiet: Boolean(activity?.lastTrade), tight, traded: board && !compact ? traded.filter((part) => part.key !== "sides") : traded });
  // A row with nothing to rotate never joins the clock, so it neither re-renders on a tick nor
  // keeps the timer alive for a lane that is standing still.
  const turn = useFigureTurn(!plan.rotating || !feedLive);
  const parts = metaParts({ agePart, figures: drawnFigures(plan, turn), lead, press, trail });
  const cue = tradeCueForLine(oneLine, press, pop);
  if (!parts.length && !cue) return null;
  return (
    <span className={clsx("k-row-sub", styles.meta)} data-board={board || undefined} data-one-line={oneLine || undefined} data-press={oneLine && firstBuy ? true : undefined} data-rotating={plan.rotating || undefined}>
      {cue}
      {parts.map(({ key, node, hidden, empty }) => <span aria-hidden={hidden || undefined} className={styles.part} data-empty={empty || undefined} data-part={key} key={key}>{node}</span>)}
      {plan.spoken ? <span className="vh">{plan.spoken}</span> : null}
    </span>
  );
}

function coinAge(age: CoinMetaProps["age"], compact: boolean) {
  return age ? { key: "age", node: <span aria-hidden={compact ? "true" : undefined} className="num">{age}</span> } : null;
}
