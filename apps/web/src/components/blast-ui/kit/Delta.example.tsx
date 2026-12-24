import clsx from "clsx";
import { PhoneMoonRow, DesktopRadRow } from "./example-rows.tsx";
import type { KitExample } from "./catalog/example.ts";
import { Delta, deltaDir, formatPercentChange } from "./Delta.tsx";
import styles from "./Tag.example.module.css";

const examples: KitExample[] = [
  {
    // Paper Moon's +1.8%, one span per digit, hidden because the row's label says it.
    id: "delta-row-phone",
    title: "Up, phone rich row (digits)",
    frame: "phone",
    height: 80,
    render: () => <PhoneMoonRow />,
  },
  {
    // Radial's −1.8%, with the desktop row's flash attribute at rest.
    id: "delta-row-desktop",
    title: "Down, desktop rich row (flash ready)",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow />,
  },
  {
    id: "delta-states",
    title: "Flat, too young, spoken, money, an update rolling in",
    frame: "both",
    height: 80,
    render: () => (
      <div className={clsx(styles.row, "lr-end")}>
        <Delta dir={deltaDir(0.04)} text={formatPercentChange(0.04)} />
        <Delta dir="flat" label="No 24h change yet" text={formatPercentChange(null)} />
        <Delta dir="up" label="+9.5% in 24 hours" text="+9.5%" />
        <Delta dir="up" text="+$96 today" />
        <Delta before="+1.8%" digits dir="up" flash text="+2.4%" tick={1} />
      </div>
    ),
  },
];

export default examples;
