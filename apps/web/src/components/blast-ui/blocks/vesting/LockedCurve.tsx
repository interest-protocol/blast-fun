"use client";

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import { dateTicks, lockedAt, lockedCurve, releasedIn, spanAt, spanUnit, valueTicks, type LockedCurve as Curve, type SpanUnit } from "#web/lib/vesting/locked-curve.ts";
import styles from "./LockedCurve.module.css";

type Say = (coins: number) => string;
const NAMES: Readonly<Record<SpanUnit, Intl.DateTimeFormatOptions>> = { month: { month: "long" }, day: { day: "numeric", month: "long" } };
const named = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(at);
const yearOf = (at: number) => new Date(at).getUTCFullYear();
const inside = (at: number, { from, to }: Curve) => Math.min(to, Math.max(from, at));

/** A place on the plot, to a hundredth. */
const near = (n: number) => Math.round(n * 100) / 100;

/** What comes free in the span pointed at: "March", or "March 2028". The year is named once it is another one. */
function useSpan(rows: readonly DirectoryRow[], curve: Curve, at: number | null) {
  const unit = spanUnit(curve);
  if (at === null) return null;
  const { from, amount } = releasedIn(rows, at, unit, curve.from);
  return { amount, name: named(from, { ...NAMES[unit], ...(yearOf(from) !== yearOf(curve.from) && { year: "numeric" }) }), locked: lockedAt(rows, at) };
}

/**
 * How many of a coin's locked coins are left, from now to the last release. Pointing at it, or the arrow keys, says what
 * comes free in that month (that day, on a curve of a few weeks).
 */
export function LockedCurve({ rows, nowMs, say, share, ticks }: Readonly<{
  rows: readonly DirectoryRow[]; nowMs: number;
  /** An amount of whole coins in words: dollars where the price is known. */
  say: Say; /** And as a share of the supply, where that is known. */ share: (coins: number) => string | null;
  /** The most dates there is room to name. */
  ticks: number;
}>) {
  const curve = useMemo(() => lockedCurve(rows, nowMs), [rows, nowMs]);
  return curve && <Plot rows={rows} curve={curve} say={say} share={share} ticks={ticks} />;
}

function Plot({ rows, curve, say, share, ticks }: Readonly<{ rows: readonly DirectoryRow[]; curve: Curve; say: Say; share: (coins: number) => string | null; ticks: number }>) {
  const hydrated = useHydrated();
  const [at, point] = useState<number | null>(null);
  const span = useSpan(rows, curve, at === null ? null : inside(at, curve));
  const most = curve.points[0]!.locked, length = curve.to - curve.from;
  const x = (moment: number) => (inside(moment, curve) - curve.from) / length * 100;
  const y = (locked: number) => 100 - locked / most * 96;
  const line = curve.points.map((p, i) => `${i ? "L" : "M"}${near(x(p.at) * 10)} ${near(y(p.locked))}`).join("");
  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    point(curve.from + (event.clientX - box.left) / box.width * length);
  };
  const mark = x(at ?? curve.from) + "%";
  const said = span && `${span.name}: ${say(span.amount)} released`;
  const part = span && share(span.amount);
  return <div className={styles.curve}>
    <div className={styles.plot} role="slider" tabIndex={0} aria-label="What stays locked, by date" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x(at ?? curve.from))}
      aria-valuetext={[said ?? `${say(most)} locked now`, part && `${part} of supply`, span && `${say(span.locked)} still locked`].filter(Boolean).join(", ")}
      onPointerDown={onPointer} onPointerMove={onPointer} onPointerLeave={event => { if (event.pointerType === "mouse") point(null); }} onBlur={() => point(null)}
      onKeyDown={event => { const next = stepped(event, at, curve); if (next !== undefined) { event.preventDefault(); point(next); } }}>
      <svg className={styles.drawing} aria-hidden="true">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
          <path className={styles.area} d={`${line}V100H0Z`} />
          <path className={styles.line} d={line} />
        </svg>
        {span && <>
          <line className={styles.mark} x1={mark} x2={mark} y1="0" y2="100%" />
          <circle className={styles.dot} cx={mark} cy={y(span.locked) + "%"} r="5" />
        </>}
      </svg>
      {span && <span className={styles.box} aria-hidden="true" style={hydrated ? x(at!) > 55 ? { insetInlineEnd: 100 - x(at!) + "%" } : { insetInlineStart: mark } : undefined}><small>{span.name}</small><b>{say(span.amount)} released</b>{part && <small>{part} of supply</small>}</span>}
    </div>
    <svg className={styles.values} aria-hidden="true">{valueTicks(most).map(tick => <text key={tick} x="100%" y={y(tick) + "%"}>{tick ? say(tick) : "0"}</text>)}</svg>
    <svg className={styles.dates} aria-hidden="true">{[curve.from, ...dateTicks(curve, ticks)].map((moment, i, all) => <DateName key={moment} at={moment} before={all[i - 1]} x={x(moment)} unit={spanUnit(curve)} />)}</svg>
  </div>;
}

/** A date under the curve: "Now", then the year where a new one starts. One too close to "Now" is left out. */
function DateName({ at, before, x, unit }: Readonly<{ at: number; before: number | undefined; x: number; unit: SpanUnit }>) {
  if (before === undefined) return <text y="50%">Now</text>;
  if (x < 9) return null;
  const year = yearOf(at) !== yearOf(before);
  return <text className={styles.date} x={x + "%"} y="50%">{named(at, unit === "month" ? { month: "short", ...(year && { year: "numeric" }) } : { day: "numeric", month: "short" })}</text>;
}

/** Where a key takes the reader: a month or a day on, the ends, or away. Undefined for any other key. */
function stepped({ key }: KeyboardEvent, at: number | null, curve: Curve): number | null | undefined {
  const unit = spanUnit(curve), here = at ?? curve.from;
  switch (key) {
    case "ArrowRight": case "ArrowUp": return at === null ? here : Math.min(curve.to, spanAt(here, unit).to);
    case "ArrowLeft": case "ArrowDown": return Math.max(curve.from, spanAt(here, unit).from - 1);
    case "Home": return curve.from;
    case "End": return curve.to;
    case "Escape": return at === null ? undefined : null;
    default: return undefined;
  }
}
