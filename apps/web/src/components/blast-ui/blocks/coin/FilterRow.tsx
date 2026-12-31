"use client";

import clsx from "clsx";
import { useEffect, useState, type ChangeEvent, type ReactNode, type Ref } from "react";
import { CloseIcon, SearchIcon } from "../../Icons.tsx";
import { Chip, ChipGroup } from "../../kit/Chip.tsx";
import { TextField } from "../../kit/FormFields.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuRadioGroup, KitMenuRadioItem, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import styles from "./FilterRow.module.css";

/**
 * The one row over a coin's list: what is shown, on the left, and how to change it, on the right (`tools`). Every tab of
 * the table has the same one. It never wraps; choices that do not fit scroll sideways.
 */
export function FilterRow({ label, narrow = false, hidden, tools, className, children, ref }: Readonly<{
  label: string; /** A phone's row, or one beside the chart: its last choice fades to show there is more. */ narrow?: boolean;
  hidden?: boolean; tools?: ReactNode; className?: string; children: ReactNode; ref?: Ref<HTMLDivElement>;
}>) {
  return <div ref={ref} tabIndex={-1} role="group" aria-label={label} className={clsx(styles.row, className)} data-narrow={narrow || undefined} hidden={hidden}>
    <div className={styles.choices} data-choices="">{children}</div>
    {tools && <div className={styles.tools}>{tools}</div>}
  </div>;
}

/** One choice of a few, each only its word until it is the one. */
export function FilterChoices<Value extends string>({ label, options, value, onPick }: Readonly<{
  label: string; options: readonly Readonly<{ value: Value; label: string }>[]; value: Value; onPick: (value: Value) => void;
}>) {
  return <ChipGroup<Value> aria-label={label} className={styles.group} options={options} value={value} onValueChange={onPick} />;
}

/** Sets two groups of choices apart. */
export const FilterRule = () => <span className={styles.rule} aria-hidden="true" />;

/** A filter just turned on joins the end of a strip that may not fit: the strip goes there, again when it is resized, and the page stays. */
function bringIntoStrip(chip: HTMLElement | null) {
  const strip = chip?.closest("[data-choices]");
  if (!strip) return;
  const resized = new ResizeObserver(() => { strip.scrollLeft = strip.scrollWidth; });
  resized.observe(strip);
  return () => resized.disconnect();
}

/** A filter that is on, in its own words: a press takes it off. */
export function RemoveFilter({ children, onRemove }: Readonly<{ children: string; onRemove: () => void }>) {
  return <Chip ref={bringIntoStrip} pressed aria-label={"Remove filter: " + children} onClick={onRemove}>{children}<CloseIcon size={12} /></Chip>;
}

/** One choice of several, behind its own word. `on`: it is not the usual one. */
export function PickMenu<Value extends string>({ label, value, options, on = false, start = false, onPick }: Readonly<{
  label: string; value: Value; options: readonly Readonly<{ value: Value; label: string }>[]; on?: boolean; /** It stands at the row's start, so it opens that way. */ start?: boolean; onPick: (value: Value) => void;
}>) {
  const chosen = options.find(option => option.value === value)?.label ?? label;
  return <KitMenu>
    <KitMenuTrigger render={<DisclosureButton size="sm" variant={on ? "secondary" : "ghost"}>{chosen}</DisclosureButton>} aria-label={label + ": " + chosen} />
    <KitMenuPopup aria-label={label} placement={start ? "below-start" : "below-end"}>
      <KitMenuRadioGroup value={value} onValueChange={next => onPick(next as Value)}>
        {options.map(option => <KitMenuRadioItem key={option.value} value={option.value}>{option.label}</KitMenuRadioItem>)}
      </KitMenuRadioGroup>
    </KitMenuPopup>
  </KitMenu>;
}

const FIND_DELAY_MS = 200;

/** Types now, filters a moment later: a list is not searched again for every letter. */
export function useFind(find: string, onFind: (find: string) => void) {
  const [draft, setDraft] = useState({ of: find, text: find });
  // Cleared or changed from elsewhere: the field follows.
  if (draft.of !== find) setDraft({ of: find, text: find });
  const { text } = draft;
  useEffect(() => {
    if (text.trim() === find) return;
    const timer = setTimeout(() => onFind(text.trim()), FIND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, find, onFind]);
  return { value: text, onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft({ of: find, text: event.currentTarget.value }) };
}

/** A magnifier that opens a field for somebody's name or address. The field stays while it filters. */
export function FindPerson({ label, find, onFind }: Readonly<{ label: string; find: string; onFind: (find: string) => void }>) {
  const [open, setOpen] = useState(false);
  const field = useFind(find, onFind);
  if (!open && !find) return <IconButton size="sm" aria-label={label} title={label} onClick={() => setOpen(true)}><SearchIcon /></IconButton>;
  const close = () => { onFind(""); setOpen(false); };
  return <span className={styles.find}>
    <TextField size="sm" type="search" aria-label={label + " by name or address"} placeholder="Name or 0x…" autoComplete="off" spellCheck={false}
      autoFocus={open} {...field} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}
      onBlur={() => { if (!field.value.trim()) setOpen(false); }} />
    <IconButton size="sm" aria-label="Clear the search" onClick={close}><CloseIcon /></IconButton>
  </span>;
}
