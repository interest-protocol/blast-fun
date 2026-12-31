"use client";

import clsx from "clsx";
import type { MouseEvent } from "react";
import { Chip } from "../../kit/Chip.tsx";
import { CloseIcon } from "../../Icons.tsx";
import { filterName } from "./filter-name.ts";
import styles from "./FiltersOn.module.css";

/** One filter that is on, in a few words, and what turns it off. `notApplied`: it was picked, but the rows under it do not go by it. */
export type FilterOn = Readonly<{ key: string; label: string; onClear: () => void; notApplied?: boolean }>;

/** The filters a list has on, over its rows: a press turns one off. Nothing while none is. */
export function FiltersOn({ filters, className }: Readonly<{ filters: readonly FilterOn[]; className?: string }>) {
  if (filters.length === 0) return null;
  return <div role="group" aria-label="Filters that are on" className={clsx(styles.on, className)}>
    {filters.map(({ key, label, onClear, notApplied }) => <Chip key={key} num pressed={!notApplied} aria-label={`${filterName(label, notApplied)}, turn off`} title="Turn off"
      onClick={(event) => {
        focusNext(event);
        onClear();
      }}><span>{filterName(label, notApplied)}</span><CloseIcon /></Chip>)}
  </div>;
}

/** The pressed chip leaves, so a keyboard goes on from the one beside it. */
function focusNext({ currentTarget }: MouseEvent<HTMLButtonElement>) {
  const next = currentTarget.nextElementSibling ?? currentTarget.previousElementSibling;
  if (next instanceof HTMLElement && document.activeElement === currentTarget) next.focus();
}
