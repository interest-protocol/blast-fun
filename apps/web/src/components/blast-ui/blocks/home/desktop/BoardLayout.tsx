"use client";

import clsx from "clsx";
import { useId } from "react";

import { kitSlots } from "../../../kit/board-slots.ts";
import { LayoutIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { addColumn, COLUMN_LAYOUTS, COLUMN_WORD, hasLayouts, LAUNCH_COLUMNS, MOST_COLUMNS, placeColumn, removeColumn, type ColumnLayout, type LaunchColumn } from "../launch-columns.ts";
import { OrderList } from "./OrderList.tsx";
import panel from "./TableColumns.module.css";

const LAYOUT_WORD: Readonly<Record<ColumnLayout, string>> = { row: "One row", rows: "Two rows", fit: "Fit all" };

export type BoardLayoutProps = Readonly<{
  columns: readonly LaunchColumn[];
  onColumns: (columns: readonly LaunchColumn[]) => void;
  /** The reader changed Blast's columns. */
  changed: boolean;
  onReset: () => void;
  layout: ColumnLayout;
  onLayout: (layout: ColumnLayout) => void;
}>;

/**
 * Everything about the shape of the desktop's Launches board, behind one button: which lists are columns, their order and
 * how they stand. Nobody needs it twice a day, so none of it stays on the page (Jose, 2027-01-01).
 */
export function BoardLayout({ columns, onColumns, changed, onReset, layout, onLayout }: BoardLayoutProps) {
  const id = useId();
  const shown = new Set(columns);
  const full = columns.length >= MOST_COLUMNS;
  return <KitPopover>
    <KitPopoverTrigger render={<IconButton aria-label="Layout" title="Layout" tone="muted"><LayoutIcon /></IconButton>} />
    <KitPopoverPopup aria-label="Layout" className={clsx(kitSlots.tabPopup, panel.panel)}>
      <OrderList changed={changed} label="Columns" noun="column" onReset={onReset} resetWord="Columns reset" title="Columns"
        onMove={(column, to) => onColumns(placeColumn(columns, column, to))}
        items={[...columns, ...LAUNCH_COLUMNS.filter((column) => !shown.has(column))].map((column) => {
          const on = shown.has(column);
          return { id: column, name: COLUMN_WORD[column], end: <Switch aria-label={COLUMN_WORD[column]} checked={on} disabled={on ? columns.length === 1 : full}
            onCheckedChange={(next) => onColumns(next ? addColumn(columns, column) : removeColumn(columns, column))} size="xs" /> };
        })} />
      {full && <p className={panel.note}>{MOST_COLUMNS} columns is the most.</p>}
      {/* Up to three look the same in all of them. */}
      {hasLayouts(columns) && <div className="lane-fg">
        <span className="k-flabel" id={id}>Arrange</span>
        <Seg aria-labelledby={id} items={COLUMN_LAYOUTS.map((value) => ({ value, label: LAYOUT_WORD[value] }))} onValueChange={onLayout} size="sm" value={layout} />
      </div>}
    </KitPopoverPopup>
  </KitPopover>;
}
