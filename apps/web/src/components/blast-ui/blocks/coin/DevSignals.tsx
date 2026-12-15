"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import type { HomeChartTradesPage } from "@blast/core/web/contracts/coin-market.ts";
import { useDevicePrefs } from "../../device-prefs.ts";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import styles from "./DevSignals.module.css";

export type DevEvents = NonNullable<HomeChartTradesPage["signals"]>;
const labels = { vest: "Dev vested", transfer: "Dev transferred" };

export function DevSignals({ events }: Readonly<{ events: DevEvents }>) {
  const { explorer } = useDevicePrefs();
  const first = events[0];
  if (!first) return null;
  return <KitPopover>
    <KitPopoverTrigger className={styles.toggle}>
      {labels[first.kind]}{events.length > 1 && events.length < 100 ? " +" + (events.length - 1) : ""}
    </KitPopoverTrigger>
    <KitPopoverPanel title="Recent dev activity">
      <div className={styles.list}>
        {events.length >= 100 && <span>Last 30 days · Up to 100 per type</span>}
        {events.map(event => {
          const time = new Date(event.timestamp_ms).toISOString();
          const href = event.kind === "vest" && event.schedule_id
            ? "/vesting/" + event.schedule_id : explorerTransactionUrl(explorer, event.digest);
          return <a key={event.schedule_id ?? event.digest} href={href ?? undefined} target="_blank" rel="noopener noreferrer">
            <strong>{labels[event.kind]} ↗</strong>
            <time dateTime={time}>{time.slice(0, 16).replace("T", " ")} UTC</time>
          </a>;
        })}
      </div>
    </KitPopoverPanel>
  </KitPopover>;
}
