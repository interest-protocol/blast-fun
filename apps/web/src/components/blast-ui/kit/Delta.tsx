import clsx from "clsx";
import styles from "./Delta.module.css";

/** Which way a change went; `flat` keeps the muted text colour (kit.css has no rule for it). */
export type DeltaDir = "up" | "down" | "flat";

/** A coin's move as shown. `period`: what it covers when that is less than the window it stands for ("3h"). */
export type Move = Readonly<{ text: string; dir: DeltaDir; period?: string }>;

/** The direction of a percent change as people read it: rounded to tenths first, so +0.04% is flat. */
export function deltaDir(change: number): DeltaDir {
  const tenths = Math.round(change * 10) / 10;
  return tenths > 0 ? "up" : tenths < 0 ? "down" : "flat";
}

/**
 * A percent change the board's way: one decimal, a plus or a true minus sign (U+2212), no sign
 * at zero ("0.0%"). `null` (a coin too young for the window, or one nobody traded) is empty: the
 * caller shows its word or nothing, never a dash.
 */
export function formatPercentChange(change: number | null): string {
  if (change === null) return "";
  const tenths = Math.round(change * 10) / 10;
  return `${tenths > 0 ? "+" : tenths < 0 ? "−" : ""}${Math.abs(tenths).toFixed(1)}%`;
}

/**
 * Per character, the class that makes it roll in: a digit that differs from the character
 * in the same place, counted from the right, of the text shown before. The board's `rollDg`.
 */
export function rollClasses(text: string, before: string | undefined, roll: string): string[] {
  const chars = [...text];
  const was = before === undefined ? null : [...before];
  return chars.map((char, index) => {
    if (was === null || !/\d/.test(char)) return "";
    return char !== was[was.length - chars.length + index] ? roll : "";
  });
}

/**
 * A live figure as one span per character (the board's digit list), so an update rolls in
 * only the digits that changed: `rl a` and `rl b` alternate with `tick` so each update replays.
 * Used inside `Delta` and for the rows' market cap (`lr-mc`).
 */
export function RollText({ text, before, tick = 0 }: Readonly<{ text: string; before?: string; tick?: number }>) {
  const chars = [...text];
  const rolls = rollClasses(text, before === text ? undefined : before, `rl ${tick % 2 ? "a" : "b"}`);
  return chars.map((char, index) => (
    // The board keys characters by place; a rolled digit replays because its class alternates.
    <span className={rolls[index]} key={index}><span>{char}</span></span>
  ));
}

export type DeltaProps = Readonly<{
  /** The change as shown, e.g. "+1.8%" from `formatPercentChange`, or "+$96 today". */
  text: string;
  dir: DeltaDir;
  /** What the change covers, muted after it: a `Move`'s period. */
  period?: string;
  /**
   * One span per character, so a live update can roll the digits that changed (lists and
   * rich rows). Off, the text is one run (wallet totals, search results).
   */
  digits?: boolean;
  /** The text shown before this update; with `digits`, its changed digits roll in. */
  before?: string;
  /** The update count; its parity alternates the `a` and `b` animations so each update replays. */
  tick?: number;
  /**
   * The desktop rich row's flash: the attribute is always present there, and an update that
   * changed the text sets it to `up-a`, `down-b` and so on, tinting the figure for 0.6 s.
   */
  flash?: boolean;
  /** Spoken in place of the visible text (e.g. "+1.8% in 24 hours"); the text is then hidden. */
  label?: string;
  /** Hides the figure from assistive tech when its row's label already says it. */
  hidden?: boolean;
  /** `.num`: tabular digits at the place's own size (the wallet's "+$96 today", the portfolio pill's day change). */
  num?: boolean;
  /** The place's board class: `mp-d` (phone wallet pill), `pf-d` (desktop portfolio pill). */
  className?: string;
}>;

/**
 * The board's coloured change figure (`k-delta`): green up, red down, muted flat, tabular
 * digits. Its size comes from where it sits (`lr-end`, `hp-coin`, `wl-tot`, ...).
 */
export function Delta({ text, dir, period, digits, before, tick = 0, flash, label, hidden, num, className }: DeltaProps) {
  const changed = before !== undefined && before !== text;
  const fx = flash ? { "data-fx": changed && dir !== "flat" ? `${dir}-${tick % 2 ? "a" : "b"}` : "" } : {};
  const body = digits ? <RollText before={before} text={text} tick={tick} /> : text;
  return (
    <span aria-hidden={hidden || undefined} className={clsx("k-delta", num && "num", className)} data-dir={dir} {...fx}>
      {label === undefined ? body : (
        <>
          <span aria-hidden="true">{text}</span>
          <span className="vh">{label}</span>
        </>
      )}
      {period ? <span aria-hidden={label === undefined ? undefined : true} className={styles.period}>{period}</span> : null}
    </span>
  );
}
