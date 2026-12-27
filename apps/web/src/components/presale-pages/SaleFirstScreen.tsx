"use client";

import { useState, type ReactNode } from "react";

import { NO_VALUE } from "@blast/core/web/format.ts";

import { LockIcon } from "#web/components/blast-ui/Icons.tsx";
import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import type { LaunchChange } from "#web/components/social/bonding/sale-checks.ts";
import type { SaleFill, SaleLine, SaleScreen, Words } from "./sale-screen";
import styles from "./SaleFirstScreen.module.css";
import { useWords } from "./use-sale-screen";

/** Words with the time that runs in them: only these redraw each second. */
function SaleWords({ words, now }: Readonly<{ words: Words; now: number }>) {
  return useWords(words, now);
}

/** What the viewer put in, for widths without the buy box, which says it there. It ends a line that is there anyway, so it moves nothing when it comes. */
function Own({ amount, lead = "" }: Readonly<{ amount: string; lead?: string }>) {
  return <span className={styles.own}>{lead}You put in <b>{amount}</b></span>;
}

/** Can I buy, and until when. */
function Answer({ screen: { state, title, sub, warns, own }, now }: Readonly<{ screen: SaleScreen; now: number }>) {
  const reading = state === "checking";
  return <div className={styles.answer}>
    <h2 aria-live="polite">{reading ? <SkeletonText>{title}</SkeletonText> : title}</h2>
    <p className="num" data-own={state === "can_buy" || state === "in" || undefined} data-warns={warns || undefined}>{sub ? <><SaleWords now={now} words={sub} />{own && state !== "full" ? <Own amount={own} lead=" · " /> : null}</> : <SkeletonText>2h 51m left</SkeletonText>}</p>
  </div>;
}

/** The line's thickness, the corner's radius and the step's least and largest height, in pixels at the page's size. */
const LINE = 2.5, CORNER = 6, LEAST_STEP = 12, LARGEST_STEP = 60;
/** A step of 20% is 35 pixels high. */
const STEP_PER_BPS = .0175;
const rem = (pixels: number) => `${pixels / 16}rem`;

/** The jump from what buyers pay to where trading starts: as high as it is large, down as well as up. */
function Step({ gain: { dir, bps } }: Readonly<{ gain: LaunchChange }>) {
  const height = Math.round(Math.max(LEAST_STEP, Math.min(LARGEST_STEP, Math.abs(bps) * STEP_PER_BPS)));
  const [from, to, turn] = dir === "down" ? [LINE / 2, height + LINE / 2, CORNER] : [height + LINE / 2, LINE / 2, -CORNER];
  return <svg className={styles.step} data-dir={dir} fill="none" height={rem(height + LINE)} strokeWidth={LINE} viewBox={`0 0 ${CORNER * 2} ${height + LINE}`} width={rem(CORNER * 2)}>
    <path d={`M0 ${from}Q${CORNER} ${from} ${CORNER} ${from + turn}V${to - turn}Q${CORNER} ${to} ${CORNER * 2} ${to}`} />
  </svg>;
}

/** The dot keeps clear of a stretch's two ends, where it would cover the gap or the step. Before the sale it stands at the line's start. */
function dotAt(at: number, stretches: number): string {
  if (at <= 0) return rem(7);
  const end = stretches === 2 && at <= 0.5 ? 45 : 93;
  return `${Math.round(Math.max(4, Math.min(end, at * 100)) * 10) / 10}%`;
}

/** The two figures share one size, the largest at which the longer one fits its half of a phone. */
function figuresLength(launch: string, gain: LaunchChange | null): "long" | "medium" | undefined {
  const words = gain ? `${launch} ${gain.pct}` : launch;
  const length = words.length - (words.match(/[.,]/g)?.length ?? 0) / 2;
  if (length > 14) return "long";
  return length > 10.5 ? "medium" : undefined;
}

function Line({ line: { entryLabel, entry, launch, gain, stretches, names, at, lock }, tone }: Readonly<{ line: SaleLine; tone: SaleScreen["tone"] }>) {
  const step = gain && gain.dir !== "flat" ? <Step gain={gain} /> : null;
  // Whoever watches a sale open to everyone keeps the names' room, so nothing below moves.
  const [named] = useState(() => names);
  return <div className={styles.line} data-tone={tone}>
    <dl data-length={figuresLength(launch ?? NO_VALUE, gain)}>
      <div><dt>{entryLabel}</dt><dd>{entry ?? NO_VALUE}</dd></div>
      <div><dt>Trading starts at</dt><dd>{launch ?? NO_VALUE}{gain ? <> <span data-dir={gain.dir}>{gain.pct}</span></> : null}</dd></div>
    </dl>
    <div aria-hidden="true" className={styles.drawing} data-level={step ? undefined : ""}>
      <div>
        {gain?.dir === "up" ? step : null}
        <span className={styles.track}>
          {stretches.map(({ name, tone: turn }) => <i data-turn={turn} key={name ?? ""} />)}
          <svg><circle cx={dotAt(at, stretches.length)} cy="50%" r={rem(9)} /></svg>
        </span>
        {names || named ? <span className={styles.names}>{stretches.map(({ name, tone: turn }) => <span data-turn={turn} key={name ?? ""}>{name}</span>)}</span> : null}
      </div>
      <div>
        {gain?.dir === "down" ? step : null}
        <span className={styles.trading}>{lock ? <LockIcon /> : null}</span>
      </div>
    </div>
    {lock ? <p className={styles.lock}>{lock}</p> : null}
  </div>;
}

/** A raise that has taken anything shows a point of colour. */
const LEAST_FILL = 1.5;

function Fill({ fill: { text, percent, target, note }, own, tone, coin, cue }: Readonly<{ fill: SaleFill; /** What the viewer put in, on the note's line where a full sale has no note. */ own: string | null; tone: SaleScreen["tone"] } & Pick<Parameters<typeof SaleFirstScreen>[0], "coin" | "cue">>) {
  return <div className={styles.fill}>
    <div className={styles.amounts}><b className="num">{text}</b>{cue}<span className="num">{target}</span></div>
    <div className={styles.bar} data-trade-coin={coin}>
      <ProgressBar className={tone === "go" ? styles.go : styles.rest} label={`Raised of ${target}`} pct={percent > 0 ? Math.max(LEAST_FILL, percent) : 0} smooth />
    </div>
    <p className="num">{note ? <>{note[0]} <span>{note[1]}</span></> : own ? <Own amount={own} /> : null}</p>
  </div>;
}

/**
 * The first screen of a presale until it launches (Jose, 2026-12-25). It answers whether I can buy and until when, the
 * market cap I buy at, where trading starts and how full the sale is, and nothing else.
 */
export function SaleFirstScreen({ screen, now, coin, cue }: Readonly<{
  screen: SaleScreen;
  now: number;
  /** The sale's id, for the money of a buy that flies to its bar. */
  coin?: string;
  /** The purchase that just came in, beside how full it is. */
  cue?: ReactNode;
}>) {
  const { state, line, fill, own, tone } = screen;
  return <div className={styles.screen}>
    <Answer now={now} screen={screen} />
    {line ? <Line line={line} tone={tone} /> : null}
    {fill ? <Fill coin={coin} cue={cue} fill={fill} own={state === "full" ? own : null} tone={tone} /> : null}
  </div>;
}

/** The first screen while the sale is read, as tall as it will be. */
export function SaleFirstScreenLoading() {
  return <div aria-hidden="true" className={styles.screen}>
    <div className={styles.answer}><h2><SkeletonText>You can buy</SkeletonText></h2><p><SkeletonText>2h 51m left</SkeletonText></p></div>
    <div className={styles.line} data-tone="rest">
      <dl>
        <div><dt>Market cap you buy at</dt><dd><SkeletonText>$00.0K</SkeletonText></dd></div>
        <div><dt>Trading starts at</dt><dd><SkeletonText>$00.0K +00%</SkeletonText></dd></div>
      </dl>
      <div className={styles.drawing} data-level=""><div><span className={styles.track}><i /></span></div><div><span className={styles.trading} /></div></div>
    </div>
    <div className={styles.fill}>
      <div className={styles.amounts}><b><SkeletonText>00% full</SkeletonText></b><span><SkeletonText>00,000 USDC</SkeletonText></span></div>
      <div className={styles.bar}><ProgressBar className={styles.rest} pct={0} /></div>
      <p><SkeletonText>Not full by the end: all your money back</SkeletonText></p>
    </div>
  </div>;
}
