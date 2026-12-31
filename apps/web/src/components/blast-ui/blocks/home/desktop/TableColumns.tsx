"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { ColumnsIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { OrderList } from "./OrderList.tsx";
import { blastColumns, moveColumn, shownColumns, switchColumn, type OwnColumns, type TableColumn } from "./table-columns.ts";
import styles from "./TableColumns.module.css";

export type TableColumnsProps = Readonly<{
  /** The reader's own; null is Blast's, which follows the window's width. */
  own: OwnColumns | null;
  onChange: (next: OwnColumns | null) => void;
  /** The timeframe the first change column shows, and the second one's. */
  timeframe: string;
  other: string;
}>;

const nameOf = (id: TableColumn, timeframe: string, other: string) => ({
  trend: "Trend", mc: "Market cap", c1: `${timeframe} change`, c2: `${other} change`, vol: "Volume", hold: "Holders",
  price: "Price", liq: "Liquidity", tx: "Trades", net: "Net", top10: "Top 10", dev: "Dev",
})[id];

/** The table's columns that are in sight. */
function seenIn(table: Element): ReadonlySet<string> {
  const heads = table.querySelectorAll<HTMLElement>("[data-column]");
  return new Set([...heads].filter((head) => head.offsetParent !== null).map((head) => head.dataset.column!));
}

/** Which columns the table shows, and their order. */
export function TableColumns({ own, onChange, timeframe, other }: TableColumnsProps) {
  const [button, setButton] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  // Blast's columns come and go with the window, so the switches start from what the table shows now.
  useEffect(() => {
    const table = button?.closest("[role=tabpanel]");
    if (!table || !open || own) return;
    // It also says the size once at the start, before the popover is painted.
    const watch = new ResizeObserver(() => setSeen(seenIn(table)));
    watch.observe(table);
    return () => watch.disconnect();
  }, [open, own, button]);
  const columns = own ?? blastColumns(seen);
  const last = shownColumns(columns).length === 1;
  return <KitPopover onOpenChange={setOpen} open={open}>
    <KitPopoverTrigger render={<IconButton aria-label={own ? "Columns, your own" : "Columns"} dot={own !== null} ref={setButton} title="Columns" tone="matte"><ColumnsIcon /></IconButton>} />
    <KitPopoverPopup aria-label="Columns" className={clsx(kitSlots.tabPopup, styles.panel)}>
      <OrderList changed={own !== null} label="Columns" noun="column" onReset={() => onChange(null)} resetWord="Columns reset" title="Columns"
        onMove={(id, to) => onChange(moveColumn(columns, id, to))}
        items={columns.map(({ id, on }) => {
          const name = nameOf(id, timeframe, other);
          return { id, name, end: <Switch aria-label={name} checked={on} disabled={on && last} onCheckedChange={(next) => onChange(switchColumn(columns, id, next))} size="xs" /> };
        })} />
      <p className={styles.note}>A narrow window hides the last ones.</p>
    </KitPopoverPopup>
  </KitPopover>;
}
