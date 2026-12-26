"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { SellReturn } from "../../SellReturn.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { FirstBuyCue, type CoinActivityView, type FirstBuyPress } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { fastHolderGrowth, holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import { popView, type TradePop, countNoun, shownCount, type Standouts } from "./desktop/coin.ts";
import { useFeedLive } from "./feed-live.tsx";
import { figureSlot, rankFigures, type FigureSlot } from "./figure-rank.ts";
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
   * A row with about 140px for the whole line (the phone's). One figure fits beside the age, or two
   * where the lane shows no age, so the line ranks the coin's own figures and the rest take turns in
   * the last slot. Buys and sells stay off it whatever their rank: `19 buys · 8 sells` does not fit
   * the line at all, and a turn that shows nothing is worse than a figure that waits. The
   * five-minute holder move also stays off, but holders arriving fast still emphasize the count and
   * say so in the spoken label, since colour alone is not a signal everyone gets.
   */
  compact?: boolean;
  /**
   * Share one rotating figure slot beside Sell. PhoneCoinRow keeps the age in
   * the markup and hides it only when the line cannot fit a complete figure beside it.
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

/**
 * The window's trades as one count. The narrow line cannot take `19 buys · 8 sells`, which is wider
 * than the whole row, so it takes the same fact in the width it has. The wide line keeps the pair,
 * which says more; showing both there would say one thing twice (LEAN-5).
 */
function tradesPart(activity: CoinActivityView | undefined, top = false): Part | null {
  const trades = activity?.trades;
  if (!shownCount(trades?.text)) return null;
  return { key: "trades", speak: trades!.label, node: <Fact label={trades!.label}><span className={top ? styles.standout : undefined}><LiveRollText key={activity!.volume.window} text={trades!.text} /></span> {countNoun(trades!.text, "trade", "trades")}</Fact> };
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
  const { volume, liquidity } = activity;
  const parts: (Part | null)[] = [
    shownCount(volume.text) ? { key: "volume", speak: volume.label, node: <Fact label={volume.label}>Vol <span className={standout.volume ? styles.standout : styles.strong}><LiveRollText key={volume.window} text={volume.text} /></span></Fact> } : null,
    sidesPart(activity, standout.buys),
    shownCount(liquidity?.text) ? { key: "liq", speak: liquidity!.label, node: <Fact label={liquidity!.label}>Liq <span className={standout.liquidity ? styles.standout : undefined}>{liquidity!.text}</span></Fact> } : null,
  ];
  return parts.filter((part): part is Part => part !== null);
}

type FigurePlan = Readonly<{
  /** The ranked figures a narrow line draws from; empty on a line that shows everything. */
  candidates: readonly Part[];
  /** How many of them are on screen at once. */
  slots: number;
  /** More candidates than slots, so they take turns. */
  rotating: boolean;
  /** A line that never rotates draws this instead, and never reads the clock. */
  fixed: readonly Part[] | null;
  /**
   * What a reader hears, when the eye is being shown one figure at a time. The row is named by this
   * line, so a name that changed every three seconds would leave a reader hearing whichever figure
   * the clock had landed on, with no way to wait for the rest. They hear a fixed pair instead: the
   * two best, which is what the line said before it rotated at all. Reading every candidate would be
   * more complete, but a row name is heard on the way past each row, and twenty four-figure names
   * are not a list anyone can scan.
   */
  spoken: string | null;
}>;

/** A line that shows everything it has: no ranking, no clock, nothing to say twice. */
function still(parts: readonly Part[]): FigurePlan {
  return { candidates: parts, slots: parts.length, rotating: false, fixed: parts, spoken: null };
}

/**
 * Which figures the line can show, before the clock has any say.
 *
 * A wide line shows every figure, so nothing is ranked and nothing moves. A narrow one ranks the
 * coin's own figures and takes as many as fit. How many fit is the row's own room rather than the
 * page's width: only the New lane spends a slot on the age, so the lanes without one show two
 * figures where New shows one (LEAN-7).
 */
function planFigures({ activity, age, compact, holderChange, holders, holderCount, standout, tight, traded }: Readonly<{
  activity?: CoinActivityView;
  age?: string | null;
  tight?: boolean;
  compact: boolean;
  holderChange?: RecentHolderChange;
  holders?: number | null;
  holderCount: Part | null;
  standout: Standouts;
  traded: readonly Part[];
}>): FigurePlan {
  const wide = [holderCount, ...traded].filter((part): part is Part => part !== null);
  if (!compact) return still(wide);
  // A First buy cue, pressable or not, is a call to action rather than a figure. It stays put:
  // rotating a press would move a 44px target out from under a thumb (floor 3), and a cue that
  // comes and goes is an invitation nobody can rely on.
  if (traded.some((part) => part.key === "first")) return still(traded);
  // Buys and sells never ride the narrow slot whatever they rank: `19 buys \u00b7 8 sells` is wider than
  // the whole line, so its turn would show an empty slot. It keeps its place on the wide line.
  const fits = traded.filter((part) => part.key !== "sides");
  // How many figures the line can hold, which is about room and not about the age. A lane with no
  // age has that slot back and pins its leader in it; a held row has a Sell button instead and has
  // less room than any other row, so everything shares one slot there.
  const slots = tight || age ? 1 : 2;
  // Only a one-slot line takes the count, which is wider than the holder count it shares with: on a
  // pinned-leader line, past $10K of volume or 100 trades the pair stops fitting, the slot wraps
  // onto the clipped second line, and the row shows volume alone.
  const count = slots === 1 ? tradesPart(activity, standout.buys) : null;
  const candidates = rankFigures([...fits, count, holderCount].filter((part): part is Part => part !== null), standout, fastHolderGrowth(holders, holderChange));
  if (candidates.length <= slots) return still(candidates);
  return { candidates, slots, rotating: true, fixed: null, spoken: candidates.slice(0, 2).map((part) => part.speak).filter(Boolean).join(", ") };
}

/**
 * A list row's gray detail line, after the ticker and before the market cap and change on the
 * right: `3h · 👥 31 · Vol $87 · 3 buys · 1 sells · Liq $9K`. A part with nothing to say is left
 * out (no age, no zero count, no figure without a value), so a row never shows a dash or a zero.
 * The parts run in order of worth, because a one-line row clips from the end, and `trail` is last of
 * all. A wide line reads how old it is, how many hold it, then how much traded and the rest.
 * A `compact` one has room for about one figure after the age, so instead of a fixed field list it
 * ranks this coin's own figures and lets the rest take turns in that slot (LEAN-5, HEAT-6, Jose
 * 2026-12-10). That is what puts the holder count back on a coin that has traded: LONG with 11
 * holders and PQ with 43 used to read the same, because the holder count was always the figure that
 * fell off. A coin with only one figure worth showing never rotates at all.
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
function TurningSlot({ active, taking }: Readonly<{ active: Part; taking: readonly Part[] }>) {
  return <span className={styles.slot}>
    {taking.map((part) => <span data-on={part.key === active.key || undefined} key={part.key}>{part.node}</span>)}
  </span>;
}

/** The figures to draw: the whole line when nothing turns, else the pinned ones and the slot. */
function slotFigures(plan: FigurePlan, slot: FigureSlot<Part>): readonly Part[] {
  if (plan.fixed) return plan.fixed;
  if (slot.active === null) return slot.pinned;
  return [...slot.pinned, { key: "turn", node: <TurningSlot active={slot.active} taking={slot.taking} /> }];
}

type Drawn = Part & Readonly<{ hidden?: boolean }>;

/** The line's parts in the order it gives them up: lead, age, the figures, then the links. */
function metaParts({ agePart, figures, lead, press, rotating, trail }: Readonly<{
  agePart: Part | null;
  figures: readonly Part[];
  lead: ReactNode;
  press: boolean;
  rotating: boolean;
  trail: ReactNode;
}>): readonly Drawn[] {
  // A rotating figure is hidden from a reader, which hears the plan's fixed pair instead.
  const turning: readonly Drawn[] = rotating ? figures.map((part) => ({ ...part, hidden: true })) : figures;
  return [
    lead ? { key: "lead", node: lead } : null,
    agePart,
    ...turning,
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
  const plan = planFigures({ activity, age, compact, holderChange, holders, holderCount, standout, tight, traded: board && !compact ? traded.filter((part) => part.key !== "sides") : traded });
  // A row with nothing to rotate never joins the clock, so it neither re-renders on a tick nor
  // keeps the timer alive for a lane that is standing still.
  const turn = useFigureTurn(!plan.rotating || !feedLive);
  const figures = slotFigures(plan, figureSlot(plan.candidates, plan.slots, turn));
  const parts = metaParts({ agePart, figures, lead, press, rotating: plan.rotating, trail });
  const cue = tradeCueForLine(oneLine, press, pop);
  if (!parts.length && !cue) return null;
  return (
    <span className={clsx("k-row-sub", styles.meta)} data-board={board || undefined} data-one-line={oneLine || undefined} data-press={oneLine && firstBuy ? true : undefined} data-rotating={plan.rotating || undefined}>
      {cue}
      {parts.map(({ key, node, hidden }) => <span aria-hidden={hidden || undefined} className={styles.part} data-part={key} key={key}>{node}</span>)}
      {plan.spoken ? <span className="vh">{plan.spoken}</span> : null}
    </span>
  );
}

function coinAge(age: CoinMetaProps["age"], compact: boolean) {
  return age ? { key: "age", node: <span aria-hidden={compact ? "true" : undefined} className="num">{age}</span> } : null;
}
