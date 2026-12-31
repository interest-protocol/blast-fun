"use client";

import clsx from "clsx";

import { kitSlots } from "../../../kit/board-slots.ts";
import { Seg } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import { COLUMN_LAYOUTS, type ColumnLayout } from "../launch-columns.ts";

/** Each layout as a small picture: its columns, where they stand. */
const PICTURE: Readonly<Record<ColumnLayout, string>> = {
  row: "M2 3h5v14H2zM9.5 3h5v14h-5zM17 3h3M17 17h3M17 3v14",
  rows: "M2 3h4.5v5.5H2zM8.75 3h4.5v5.5h-4.5zM15.5 3H20v5.5h-4.5zM2 11.5h4.5V17H2zM8.75 11.5h4.5V17h-4.5zM15.5 11.5H20V17h-4.5z",
  fit: "M2 3v14M5.6 3v14M9.2 3v14M12.8 3v14M16.4 3v14M20 3v14",
};
const NAME: Readonly<Record<ColumnLayout, string>> = { row: "One row, scrolls sideways", rows: "Two rows", fit: "All in one row" };

const Picture = ({ layout }: Readonly<{ layout: ColumnLayout }>) =>
  <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 22 20" width="18"><path d={PICTURE[layout]} /></svg>;

/** How the desktop's Launches columns are laid out, beside the view switch. Shown from four columns, since fewer look the same in all three. */
export function ColumnLayouts({ className, layout, onLayout }: Readonly<{ className?: string; layout: ColumnLayout; onLayout: (layout: ColumnLayout) => void }>) {
  return <Seg aria-label="Column layout" className={clsx(kitSlots.viewSwitch, controls.control, className)} fit onValueChange={onLayout} value={layout}
    items={COLUMN_LAYOUTS.map((value) => ({ value, label: null, "aria-label": NAME[value], icon: <Picture layout={value} /> }))} />;
}
