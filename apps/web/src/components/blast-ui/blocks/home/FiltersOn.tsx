"use client";

import clsx from "clsx";
import type { MouseEvent } from "react";
import { Chip } from "../../kit/Chip.tsx";
import { CloseIcon } from "../../Icons.tsx";
import styles from "./FiltersOn.module.css";

/** One filter that is on, in a few words, and what turns it off. */
export type FilterOn = Readonly<{ key: string; label: string; onClear: () => void }>;

/** The filters a list has on, over its rows: a press turns one off. Nothing while none is. */
export function FiltersOn({ filters, className }: Readonly<{ filters: readonly FilterOn[]; className?: string }>) {
  if (filters.length === 0) return null;
  return <div role="group" aria-label="Filters that are on" className={clsx(styles.on, className)}>
    {filters.map(({ key, label, onClear }) => <Chip key={key} num pressed aria-label={`${label}, turn off`} title="Turn off"
      onClick={(event) => {
        focusNext(event);
        onClear();
      }}><span>{label}</span><CloseIcon /></Chip>)}
  </div>;
}

/** The pressed chip leaves, so a keyboard goes on from the one beside it. */
function focusNext({ currentTarget }: MouseEvent<HTMLButtonElement>) {
  const next = currentTarget.nextElementSibling ?? currentTarget.previousElementSibling;
  if (next instanceof HTMLElement && document.activeElement === currentTarget) next.focus();
}
