"use client";

import { PlusIcon } from "../../../Icons.tsx";
import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuTrigger } from "../../../kit/KitPopover.tsx";
import { COLUMN_WORD, LAUNCH_COLUMNS, MOST_COLUMNS, type LaunchColumn } from "../launch-columns.ts";
import styles from "./AddColumn.module.css";

/** Puts one more list on the desktop's Launches board, at its end. It stays in its place once the board is full, and says so. */
export function AddColumn({ columns, onAdd }: Readonly<{ columns: readonly LaunchColumn[]; onAdd: (column: LaunchColumn) => void }>) {
  const shown = new Set(columns);
  const full = columns.length >= MOST_COLUMNS;
  return <KitMenu>
    <KitMenuTrigger render={<DisclosureButton aria-label={full ? `Add a column, ${MOST_COLUMNS} is the most` : "Add a column"} chevron={false} className={styles.add} disabled={full} focusableDisabled
      leadingIcon={<PlusIcon size={16} strokeWidth={2.2} />} title={full ? `${MOST_COLUMNS} columns is the most` : undefined} variant="ghost">Column</DisclosureButton>} />
    <KitMenuPopup aria-label="Add a column" className={kitSlots.accountMenu} placement="below-end">
      {LAUNCH_COLUMNS.filter((column) => !shown.has(column)).map((column) => <KitMenuItem key={column} onClick={() => onAdd(column)}>{COLUMN_WORD[column]}</KitMenuItem>)}
    </KitMenuPopup>
  </KitMenu>;
}
