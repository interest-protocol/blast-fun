"use client";

import { useEffect, useEffectEvent, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

import { PencilIcon } from "../../Icons.tsx";
import { FieldBox, FieldBoxInput, Presets } from "../../kit/Field.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { amountPicks, areQuickPercents, isQuickPercent, percentPick, type AmountPick, type QuickPercents } from "../../preset-prefs.ts";
import { useQuickPercents } from "../../use-preset-prefs.tsx";
import styles from "./amount-presets.module.css";

const PLACES = ["First", "Second", "Third"] as const;

/** What is typed in each place; null where nothing was, so it still reads the saved percent. */
type Drafts = readonly [string | null, string | null, string | null];
const UNTOUCHED: Drafts = [null, null, null];

/** The share a typed percent asks for: 100 is Max, and "33.5", "-5" or "0" is nothing rather than a guess. */
function pickOf(text: string): AmountPick | null {
  const percent = /^\d{1,3}$/.test(text) ? Number(text) : 0;
  if (percent === 100) return "max";
  return isQuickPercent(percent) ? percentPick(percent) : null;
}

/** The percents to keep: a place that is no pick of its own, or repeats another, keeps what it had. */
function kept(drafts: Drafts, now: QuickPercents): QuickPercents {
  const typed = now.map((percent, at) => {
    const pick = pickOf(drafts[at] ?? String(percent));
    return pick === null || pick === "max" ? percent : Number(pick);
  });
  const next = typed.map((percent, at) => (typed.indexOf(percent) === typed.lastIndexOf(percent) ? percent : now[at]));
  return areQuickPercents(next) ? next : now;
}

/**
 * The shares of what you pay with, at the end of a trade form's line: three percents of the trader's own,
 * and Max. Edit turns the three into fields in the same place. A typed percent fills the amount at once
 * (one in red filled nothing), and stays as a pick on every trade form. Without `onPick` they only hold
 * their place while the form loads.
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
  const editing = drafts !== null;

  function type(at: number, text: string) {
    if (!drafts) return;
    setDrafts([at === 0 ? text : drafts[0], at === 1 ? text : drafts[1], at === 2 ? text : drafts[2]]);
    const pick = pickOf(text);
    if (pick && !off?.(pick)) onPick?.(pick);
  }
  function done() {
    if (!drafts || locked) return;
    save((now) => kept(drafts, now));
    setDrafts(null);
  }
  // Going anywhere else on the page is Done too. Safari's blur names no target for a pressed button, so the press itself says it.
  function onBlur({ currentTarget, relatedTarget }: FocusEvent) {
    if (relatedTarget && !currentTarget.contains(relatedTarget)) done();
  }
  const onPagePress = useEffectEvent((event: MouseEvent) => {
    if (!toggle.current?.parentElement?.contains(event.target as Node)) done();
  });
  useEffect(() => {
    if (!editing) return;
    document.addEventListener("click", onPagePress, true);
    return () => document.removeEventListener("click", onPagePress, true);
  }, [editing]);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    toggle.current?.focus();
    done();
  }

  return <Presets aria-label={editing ? "Your percents" : label} className={styles.row} surface="toolbar" disabled={locked} value={editing ? undefined : selected?.(percents) ?? undefined}
    options={editing ? [] : amountPicks(percents).map((pick) => ({ value: pick, label: pick === "max" ? "Max" : `${pick}%`, off: off?.(pick) }))}
    onPick={(pick) => onPick?.(pick)} onBlur={onBlur}>
    {drafts && PLACES.map((place, at) => {
      const text = drafts[at] ?? String(percents[at]);
      return <FieldBox key={place} surface="toolbar" num className={styles.percent}>
        <FieldBoxInput aria-label={`${place} percent`} aria-invalid={pickOf(text) === null} autoComplete="off" disabled={locked} inputMode="numeric"
          ref={at === 0 ? focusField : undefined} value={text} onChange={(event) => type(at, event.target.value)}
          onFocus={(event) => event.target.select()} onKeyDown={onKeyDown} />
        <span aria-hidden="true">%</span>
      </FieldBox>;
    })}
    <KitButton ref={toggle} variant="text" size="sm" className={styles.edit} disabled={locked} icon={editing ? null : <PencilIcon />}
      aria-label={editing ? undefined : "Edit percents"} onClick={() => (editing ? done() : setDrafts(UNTOUCHED))}>
      {editing ? "Done" : "Edit"}
    </KitButton>
  </Presets>;
}

/** Edit opens on its first field, ready to type over. */
function focusField(field: HTMLInputElement | null) {
  field?.focus();
}
