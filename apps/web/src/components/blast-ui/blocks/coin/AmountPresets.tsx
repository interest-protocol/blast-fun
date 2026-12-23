"use client";

import clsx from "clsx";
import { useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

import { PencilIcon } from "../../Icons.tsx";
import { FieldBox, FieldBoxInput, Presets } from "../../kit/Field.tsx";
import { amountPicks, areQuickPercents, isQuickPercent, percentPick, type AmountPick, type QuickPercents } from "../../preset-prefs.ts";
import { useQuickPercents } from "../../use-preset-prefs.tsx";
import styles from "./amount-presets.module.css";

const PLACES = ["First", "Second", "Third"] as const;
type Drafts = readonly [string, string, string];

/** What a typed percent asks for: 100 is Max, and "33.5" or "0" is nothing rather than a guess. */
function pickOf(draft: string): AmountPick | null {
  const percent = Number(draft);
  if (percent === 100) return "max";
  return isQuickPercent(percent) ? percentPick(percent) : null;
}

/** One that can be kept: a whole percent nobody typed twice. */
const isGood = (drafts: Drafts, at: number) => isQuickPercent(Number(drafts[at])) && drafts.filter((draft) => Number(draft) === Number(drafts[at])).length === 1;

/**
 * The shares of what you pay with, at the end of a trade form's line: three percents of the trader's own,
 * and Max. Edit turns the three into fields in the same place. A typed percent fills the amount at once,
 * and stays as a pick on every trade form. Without `onPick` they only hold their place while the form loads.
 */
export function AmountPresets({ selected, off, disabled = false, onPick, "aria-label": label = "Amount presets" }: Readonly<{
  "aria-label"?: string;
  /** The pick the amount equals, among these percents. */
  selected?(percents: QuickPercents): AmountPick | null;
  /** A pick with nothing behind it. */
  off?(pick: AmountPick): boolean;
  disabled?: boolean;
  onPick?(pick: AmountPick): void;
}>) {
  const [percents, save] = useQuickPercents();
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const locked = disabled || !onPick;

  function type(at: number, text: string) {
    if (!drafts) return;
    const draft = text.replace(/[^\d.,]/g, "");
    setDrafts([at === 0 ? draft : drafts[0], at === 1 ? draft : drafts[1], at === 2 ? draft : drafts[2]]);
    const pick = pickOf(draft);
    if (pick && !off?.(pick)) onPick?.(pick);
  }
  /** A field with nothing to keep goes back to the percent it had. */
  function keep() {
    const typed = drafts?.map((draft, at) => (isQuickPercent(Number(draft)) ? Number(draft) : percents[at]));
    if (areQuickPercents(typed)) save(typed);
  }
  function done() {
    keep();
    setDrafts(null);
  }
  /** Pressing anything else on the page is Done too. Safari names no target for a button, so there it only keeps them. */
  function onBlur({ currentTarget, relatedTarget }: FocusEvent) {
    if (!drafts || currentTarget.contains(relatedTarget)) return;
    if (relatedTarget) done();
    else keep();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    toggle.current?.focus();
    done();
  }

  return <Presets aria-label={drafts ? "Your percents" : label} surface="toolbar" disabled={locked} value={drafts ? undefined : selected?.(percents) ?? undefined}
    options={drafts ? [] : amountPicks(percents).map((pick) => ({ value: pick, label: pick === "max" ? "Max" : `${pick}%`, off: off?.(pick) }))}
    onPick={(pick) => onPick?.(pick)} onBlur={onBlur}>
    {drafts && PLACES.map((place, at) => <FieldBox key={place} surface="toolbar" num className={styles.percent}>
      <FieldBoxInput aria-label={`${place} percent`} aria-invalid={!isGood(drafts, at)} autoComplete="off" disabled={locked} inputMode="numeric" maxLength={4}
        ref={at === 0 ? focusField : undefined} value={drafts[at]} onChange={(event) => type(at, event.target.value)}
        onFocus={(event) => event.target.select()} onKeyDown={onKeyDown} />
      <span aria-hidden="true">%</span>
    </FieldBox>)}
    <button ref={toggle} type="button" className={clsx("k-preset", styles.edit)} disabled={locked && !drafts} aria-label={drafts ? undefined : "Edit percents"}
      onClick={() => (drafts ? done() : setDrafts([String(percents[0]), String(percents[1]), String(percents[2])]))}>
      {drafts ? "Done" : <><PencilIcon />Edit</>}
    </button>
  </Presets>;
}

/** Edit opens on its first field, ready to type over. */
function focusField(field: HTMLInputElement | null) {
  field?.focus();
}
