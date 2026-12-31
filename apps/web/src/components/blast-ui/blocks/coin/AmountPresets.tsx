"use client";

import { useContext, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";

import { PencilIcon } from "../../Icons.tsx";
import { FieldBox, FieldBoxInput, Presets } from "../../kit/Field.tsx";
import { KeypadContext } from "../../kit/keypad-field.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { amountPicks, isQuickPercent, percentPick, type AmountPick, type QuickPercents } from "../../preset-prefs.ts";
import { useQuickPercents } from "../../use-preset-prefs.tsx";
import styles from "./amount-presets.module.css";

const PLACES = ["First", "Second", "Third"] as const;

/** What is typed in each place; null where nothing was, so it still reads the saved percent. */
type Drafts = readonly [string | null, string | null, string | null];
const UNTOUCHED: Drafts = [null, null, null];

/** The share a typed percent asks for: 100 is Max, and "0", "150", "1.5" or "-5" is nothing rather than a guess. */
function pickOf(text: string): AmountPick | null {
  const percent = /^\d+$/.test(text) ? Number(text) : 0;
  if (percent === 100) return "max";
  return isQuickPercent(percent) ? percentPick(percent) : null;
}

/** The percent to keep in one place: what was typed there, or what it had when that is no pick of its own. */
function keptAt(text: string | null, had: number): number {
  const pick = text === null ? null : pickOf(text);
  return pick === null || pick === "max" ? had : Number(pick);
}

/** The percents to keep. One that stands twice stays where it already was, else in the first place; the other keeps what it had. */
function kept(drafts: Drafts, now: QuickPercents): QuickPercents {
  let next: QuickPercents = [keptAt(drafts[0], now[0]), keptAt(drafts[1], now[1]), keptAt(drafts[2], now[2])];
  const settle = (at: 0 | 1 | 2): number => {
    const percent = next[at];
    const had = now.indexOf(percent);
    return at === (next[had] === percent ? had : next.indexOf(percent)) ? percent : now[at];
  };
  // A place that goes back can meet another, so once for each place.
  PLACES.forEach(() => { next = [settle(0), settle(1), settle(2)]; });
  return next;
}

/**
 * The shares of what you pay with, at the end of a trade form's line: three percents of the trader's own,
 * and Max. Edit turns the three into fields in the same place. A typed percent fills the amount at once and
 * stays as a pick on every trade form; one that cannot (0, 150, 1.5) is red, says what can, and empties the amount,
 * so the 15% typed on the way to 150 is never left ready to trade. Without
 * `onPick` they only hold their place while the form loads. Over a form's own keypad they are keys too: boxes, with
 * the pencil in a column of its own.
 */
export function AmountPresets({ selected, off, disabled = false, onPick, "aria-label": label = "Amount presets" }: Readonly<{
  "aria-label"?: string;
  /** The pick the amount equals, among these percents. */
  selected?(percents: QuickPercents): AmountPick | null;
  /** A pick with nothing behind it. */
  off?(pick: AmountPick): boolean;
  disabled?: boolean;
  /** Null: what is typed is no share, so there is no amount. */
  onPick?(pick: AmountPick | null): void;
}>) {
  const [percents, save] = useQuickPercents();
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const range = useId();
  const boxes = useContext(KeypadContext);
  const locked = disabled || !onPick;
  const editing = drafts !== null;

  function type(at: number, text: string) {
    if (!drafts) return;
    // Whatever is typed or pasted stands there, in red when it is no percent: swallowed, "1.5" would trade as 15, and "12%" would leave the pick before it.
    setDrafts([at === 0 ? text : drafts[0], at === 1 ? text : drafts[1], at === 2 ? text : drafts[2]]);
    const pick = pickOf(text);
    onPick?.(pick && !off?.(pick) ? pick : null);
  }
  function done() {
    if (!drafts || locked) return;
    save((now) => kept(drafts, now));
    setDrafts(null);
  }
  // Going anywhere else on the page is Done too: a press, or the focus on another control (Safari gives a pressed button none).
  const onElsewhere = useEffectEvent((event: Event) => {
    const pressed = event.target as Element;
    // The keypad types in these fields.
    if (!toggle.current?.parentElement?.contains(pressed) && !pressed.closest("[data-keypad-keys]")) done();
  });
  useEffect(() => {
    if (!editing) return;
    document.addEventListener("click", onElsewhere, true);
    document.addEventListener("focusin", onElsewhere);
    return () => {
      document.removeEventListener("click", onElsewhere, true);
      document.removeEventListener("focusin", onElsewhere);
    };
  }, [editing]);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    toggle.current?.focus();
    done();
  }

  const wrong = drafts?.map((text) => !!text && pickOf(text) === null) ?? [];

  return <Presets aria-label={editing ? "Your percents" : label} className={boxes ? styles.boxes : styles.row} data-editing={editing || undefined} surface={boxes ? undefined : "toolbar"} disabled={locked} value={editing ? undefined : selected?.(percents) ?? undefined}
    options={editing ? [] : amountPicks(percents).map((pick) => ({ value: pick, label: pick === "max" ? "Max" : `${pick}%`, off: off?.(pick) }))}
    onPick={(pick) => onPick?.(pick)}>
    {drafts && PLACES.map((place, at) => {
      const text = drafts[at] ?? String(percents[at]);
      return <FieldBox key={place} surface="toolbar" num className={styles.percent}>
        <FieldBoxInput aria-label={`${place} percent`} aria-invalid={wrong[at]} aria-describedby={wrong[at] ? range : undefined} autoComplete="off" disabled={locked} inputMode="numeric"
          ref={at === 0 ? focusField : undefined} placeholder={String(percents[at])} value={text} onChange={(event) => type(at, event.target.value)}
          onFocus={(event) => event.target.select()} onKeyDown={onKeyDown} />
        <span aria-hidden="true">%</span>
      </FieldBox>;
    })}
    {wrong.includes(true) && <span id={range} role="alert" className={styles.range}>Use a whole number, 1 to 100</span>}
    <EditToggle ref={toggle} bare={boxes} disabled={locked} editing={editing} onClick={() => (editing ? done() : setDrafts(UNTOUCHED))} />
  </Presets>;
}

/** Edit, and Done in its place. `bare`: the pencil alone. */
function EditToggle({ ref, editing, bare, disabled, onClick }: Readonly<{ ref: Ref<HTMLButtonElement>; editing: boolean; bare: boolean; disabled: boolean; onClick: () => void }>) {
  const look = { variant: "text", size: "sm", className: styles.edit, disabled, onClick, ref } as const;
  if (editing) return <KitButton {...look} icon={null}>Done</KitButton>;
  return <KitButton {...look} aria-label="Edit percents" icon={<PencilIcon />}>{bare ? null : "Edit"}</KitButton>;
}

/** Edit opens on its first field, ready to type over. */
function focusField(field: HTMLInputElement | null) {
  field?.focus();
}
