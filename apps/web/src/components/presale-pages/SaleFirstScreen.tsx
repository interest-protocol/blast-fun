"use client";

import { NO_VALUE } from "@blast/core/web/format.ts";

import { LockIcon } from "#web/components/blast-ui/Icons.tsx";
import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TimeLeft } from "./bits";
import type { LaunchGain, SaleFill, SaleLine, SaleScreen, Words } from "./sale-screen";
import styles from "./SaleFirstScreen.module.css";

/** Words with the time that runs in them. */
export function SaleWords({ words, now }: Readonly<{ words: Words; now: number }>) {
  return typeof words === "string" ? words : <>{words.before}<TimeLeft now={now} to={words.to} />{words.after}</>;
}

/** Can I buy, and until when. */
function Answer({ screen: { state, title, sub, warns }, now }: Readonly<{ screen: SaleScreen; now: number }>) {
  const reading = state === "checking";
  return <div className={styles.answer}>
    <h2 aria-live="polite">{reading ? <SkeletonText>{title}</SkeletonText> : title}</h2>
    <p className="num" data-warns={warns || undefined}>{sub ? <SaleWords now={now} words={sub} /> : <SkeletonText>2h 51m left</SkeletonText>}</p>
  </div>;
}

/** The line's thickness, the corner's radius and the step's least and largest height, in pixels at the page's size. */
const LINE = 2.5, CORNER = 6, LEAST_STEP = 12, LARGEST_STEP = 60;
const rem = (pixels: number) => `${pixels / 16}rem`;

/** The jump from what buyers pay to where trading starts: as high as it is large, down as well as up. */
function Step({ gain: { dir, percent } }: Readonly<{ gain: LaunchGain }>) {
  const height = Math.round(Math.max(LEAST_STEP, Math.min(LARGEST_STEP, Math.abs(percent) * 1.75)));
  const [from, to, turn] = dir === "down" ? [LINE / 2, height + LINE / 2, CORNER] : [height + LINE / 2, LINE / 2, -CORNER];
  return <svg className={styles.step} data-dir={dir} fill="none" height={rem(height + LINE)} strokeWidth={LINE} viewBox={`0 0 ${CORNER * 2} ${height + LINE}`} width={rem(CORNER * 2)}>
    <path d={`M0 ${from}Q${CORNER} ${from} ${CORNER} ${from + turn}V${to - turn}Q${CORNER} ${to} ${CORNER * 2} ${to}`} />
  </svg>;
}

/** The dot keeps clear of a stretch's two ends, where it would cover the gap or the step. Before the sale it stands at the line's start. */
function dotAt(at: number, stretches: number): string {
  if (at <= 0) return rem(7);
  const end = stretches === 2 && at <= 0.5 ? 45 : 96;
  return `${Math.max(4, Math.min(end, at * 100)).toFixed(1)}%`;
}

/** The two figures share one size, the largest at which the longer one fits its half of a phone. */
function figuresLength(launch: string, gain: LaunchGain | null): "long" | "medium" | undefined {
  const words = gain ? `${launch} ${gain.text}` : launch;
  const length = words.length - (words.match(/[.,]/g)?.length ?? 0) / 2;
  if (length > 14) return "long";
  return length > 10.5 ? "medium" : undefined;
}

function Line({ line: { entry, launch, gain, stretches, at, lock }, tone }: Readonly<{ line: SaleLine; tone: SaleScreen["tone"] }>) {
  const step = gain && gain.dir !== "flat" ? <Step gain={gain} /> : null;
  return <div className={styles.line} data-tone={tone}>
    <dl data-length={figuresLength(launch ?? NO_VALUE, gain)}>
      <div><dt>Market cap you buy at</dt><dd>{entry ?? NO_VALUE}</dd></div>
      <div><dt>Trading starts at</dt><dd>{launch ?? NO_VALUE}{gain ? <> <span data-dir={gain.dir}>{gain.text}</span></> : null}</dd></div>
    </dl>
    <div aria-hidden="true" className={styles.drawing} data-level={step ? undefined : ""}>
      <div>
        {gain?.dir === "up" ? step : null}
        <span className={styles.track}>
          {stretches.map(({ name, tone: turn }) => <i data-turn={turn} key={name ?? ""} />)}
          <svg><circle cx={dotAt(at, stretches.length)} cy="50%" r={rem(9)} /></svg>
        </span>
        {stretches[0]?.name ? <span className={styles.names}>{stretches.map(({ name, tone: turn }) => <span data-turn={turn} key={name}>{name}</span>)}</span> : null}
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

function Fill({ fill: { text, percent, target, note }, tone }: Readonly<{ fill: SaleFill; tone: SaleScreen["tone"] }>) {
  return <div className={styles.fill}>
    <div><b className="num">{text}</b><span className="num">{target}</span></div>
    <ProgressBar className={tone === "go" ? styles.go : styles.rest} label={`Raised of ${target}`} pct={percent > 0 ? Math.max(LEAST_FILL, percent) : 0} smooth />
    <p className="num">{note ? <>{note[0]} <span>{note[1]}</span></> : null}</p>
  </div>;
}

/**
 * The first screen of a presale until it launches (Jose, 2026-12-25). It answers whether I can buy and until when, the
 * market cap I buy at, where trading starts and how full the sale is, and nothing else.
 */
export function SaleFirstScreen({ screen, now }: Readonly<{ screen: SaleScreen; now: number }>) {
  const { line, fill, tone } = screen;
  return <div className={styles.screen}>
    <Answer now={now} screen={screen} />
    {line ? <Line line={line} tone={tone} /> : null}
    {fill ? <Fill fill={fill} tone={tone} /> : null}
  </div>;
}
