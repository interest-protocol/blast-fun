"use client";

import clsx from "clsx";
import { useId } from "react";

import { Chip } from "../../../kit/Chip.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { SlidersIcon } from "../../../Icons.tsx";
import { COLUMN_PARTS, COLUMN_WORD, type ColumnPart, type LaunchColumn, type RowList } from "../launch-columns.ts";
import type { TrendingTimeframe } from "../TrendingBar.tsx";
import styles from "./ColumnParts.module.css";
import laneStyles from "./DesktopLane.module.css";

const WORD: Readonly<Record<Exclude<ColumnPart, "change">, string>> = { graph: "Graph", cap: "Market cap", details: "Age and holders", links: "Copy and links", buy: "Quick buy" };
/** What a part is called. Where the rows say what the coins are worth to the reader, the same places hold that. */
function wordOf(part: ColumnPart, own: ColumnPartsProps["own"], window: TrendingTimeframe): string {
  if (own && part === "cap") return "Worth";
  if (part !== "change") return WORD[part];
  return own === "gain" ? "Gain" : `${window} change`;
}

export type ColumnPartsProps = Readonly<{
  column: RowList;
  /** The rows say what the reader's coins are worth, with what they gained, or beside the coin's own move. Positions always does. */
  own?: "gain" | "move" | undefined;
  /** How far back the rows' change goes. */
  window?: TrendingTimeframe;
  /** What the rows leave out. */
  hidden: readonly ColumnPart[];
  onHidden: (hidden: readonly ColumnPart[]) => void;
  /** Leaves the same out of every column; left out while they all do. */
  onAll?: () => void;
  /** In the phone's Filters sheet: chips a finger can hit, and lists in place of columns. */
  phone?: boolean;
}>;

/** What a list's rows show: press a part to leave it out, press again to bring it back. */
export function ColumnParts({ column, own, window = "24h", hidden, onHidden, onAll, phone = false }: ColumnPartsProps) {
  const id = useId(), says = own ?? (column === "positions" ? "gain" : undefined);
  return <>
    <div className={phone ? "flt-g" : "lane-fg"}>
      <span className="k-flabel" id={id}>Show</span>
      <div aria-labelledby={id} className={phone ? kitSlots.filterOptions : "lane-chips"} role="group">
        {COLUMN_PARTS.map((part) => {
          const shown = !hidden.includes(part);
          return <Chip key={part} onClick={() => onHidden(shown ? [...hidden, part] : hidden.filter((one) => one !== part))} pressed={shown}>{wordOf(part, says, window)}</Chip>;
        })}
      </div>
    </div>
    <KitButton aria-disabled={!onAll} className={styles.all} onClick={onAll} size="sm" variant="text">Use for all {phone ? "lists" : "columns"}</KitButton>
  </>;
}

/** The sliders of a column that has no filters of its own. */
export function ColumnPartsPopover(props: ColumnPartsProps & Readonly<{ column: LaunchColumn }>) {
  const title = COLUMN_WORD[props.column];
  return <div className={laneStyles.anchor}>
    <KitPopover>
      <KitPopoverTrigger render={<IconButton aria-label={`What ${title} shows`} className={kitSlots.laneFilter} size="xs" title="Show and hide" tone="muted"><SlidersIcon /></IconButton>} />
      <KitPopoverPopup aria-label={`What ${title} shows`} className={clsx(kitSlots.lanePopup, laneStyles.panel)}>
        <KitPopoverTitle>{title}</KitPopoverTitle>
        <ColumnParts {...props} />
      </KitPopoverPopup>
    </KitPopover>
  </div>;
}
