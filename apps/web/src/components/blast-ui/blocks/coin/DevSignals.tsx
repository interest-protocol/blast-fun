"use client";

import Link from "next/link";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import type { HomeChartTradesPage } from "@blast/core/web/contracts/coin-market.ts";
import { useDevicePrefs } from "../../device-prefs.ts";
import { ChevronIcon } from "../../Icons.tsx";
import { LockIcon } from "../../kit/icons.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import styles from "./DevSignals.module.css";

export type DevEvents = NonNullable<HomeChartTradesPage["signals"]>;
const labels = { vest: "Dev vested", transfer: "Dev transferred" };

export function DevSignals({ events }: Readonly<{ events: DevEvents }>) {
  const { explorer } = useDevicePrefs();
  const first = events[0];
  if (!first) return null;
  // One vesting and nothing else: the chip opens Blast's schedule page directly, no list to pick from.
  if (events.length === 1 && first.kind === "vest" && first.schedule_id) {
    return <Link className={styles.toggle} href={"/vesting/" + first.schedule_id} prefetch={false}>
      <LockIcon className={styles.lock} />{labels.vest}<ChevronIcon className={styles.go} />
    </Link>;
  }
  return <KitPopover>
    <KitPopoverTrigger className={styles.toggle}>
      {labels[first.kind]}{events.length > 1 && events.length < 100 ? " +" + (events.length - 1) : ""}
    </KitPopoverTrigger>
    <KitPopoverPanel title="Recent dev activity">
      <div className={styles.list}>
        {events.length >= 100 && <span>Last 30 days · Up to 100 per type</span>}
        {events.map(event => {
          const time = new Date(event.timestamp_ms).toISOString();
          const when = <time dateTime={time}>{time.slice(0, 16).replace("T", " ")} UTC</time>;
          // A vesting opens Blast's own schedule page; only a plain transfer leaves for the explorer.
          if (event.kind === "vest" && event.schedule_id) return <Link key={event.schedule_id} href={"/vesting/" + event.schedule_id} prefetch={false}>
            <strong>{labels.vest}</strong>{when}
          </Link>;
          return <a key={event.digest} href={explorerTransactionUrl(explorer, event.digest) ?? undefined} target="_blank" rel="noopener noreferrer">
            <strong>{labels[event.kind]} ↗</strong>{when}
          </a>;
        })}
      </div>
    </KitPopoverPanel>
  </KitPopover>;
}
