"use client";

import { useState, type ReactNode } from "react";
import { FunnelIcon } from "../../Icons.tsx";
import { ChipGroup } from "../../kit/Chip.tsx";
import { TextField } from "../../kit/FormFields.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import { useFind } from "./FilterRow.tsx";
import styles from "./FilterSheet.module.css";

/** The funnel at the end of a list's filters, and every choice behind it. `on`: some choice is not the usual one. */
export function FilterSheet({ title, on, done, onClear, children }: Readonly<{
  title: string; on: boolean; /** What the list holds: "Show trades". */ done: string; onClear: () => void; children: (close: () => void) => ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <IconButton size="sm" aria-label={on ? "Filters, some are on" : "Filters"} title="Filters" aria-haspopup="dialog" onClick={() => setOpen(true)}><FunnelIcon active={on} /></IconButton>
    <KitWindow open={open} onOpenChange={setOpen}><KitWindowPopup title={title}>
      <div className={styles.sheet}>
        {children(close)}
        <div className={styles.actions}>
          <KitButton disabled={!on} onClick={onClear}>Clear filters</KitButton>
          <KitButton variant="primary" onClick={close}>{done}</KitButton>
        </div>
      </div>
    </KitWindowPopup></KitWindow>
  </>;
}

/** One question of the sheet, under its name. */
export function SheetChoice({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div className={styles.choice}><span aria-hidden="true">{label}</span>{children}</div>;
}

/** One answer of a few. */
export function SheetChoices<Value extends string>({ label, options, value, onPick }: Readonly<{
  label: string; options: readonly Readonly<{ value: Value; label: string; explain?: string }>[]; value: Value | undefined; onPick: (value: Value) => void;
}>) {
  return <SheetChoice label={label}><ChipGroup<Value> aria-label={label} className={styles.chips} options={options} value={value} onValueChange={onPick} /></SheetChoice>;
}

export function SheetFind({ label, name, find, onFind }: Readonly<{ label: string; /** What it looks for, for a screen reader. */ name: string; find: string; onFind: (find: string) => void }>) {
  return <SheetChoice label={label}><TextField type="search" aria-label={name + " by name or address"} placeholder="Name or 0x…" autoComplete="off" spellCheck={false} {...useFind(find, onFind)} /></SheetChoice>;
}
