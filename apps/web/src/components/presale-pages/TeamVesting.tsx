"use client";

import type { ReactNode } from "react";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { ScheduleIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { RiskBadge } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import SchedulePlot from "#web/components/vesting/SchedulePlot.tsx";
import { useDirectory, useReleaseClock } from "#web/components/vesting/use-directory.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, timing, upcoming, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { scheduleBounds } from "#web/lib/vesting/schedule-display.ts";
import styles from "./TeamVesting.module.css";

/** The schedules the sale made for its token recipients: theirs, and starting when the sale's vesting did. */
function saleSchedules(detail: SocialPresaleDetail, rows: readonly DirectoryRow[]) {
  const start = (detail.team_vesting ?? detail.vesting)?.start_ms;
  const recipients = new Set(detail.terms?.supply.recipients.map(recipient => recipient.address));
  return rows.filter(row => recipients.has(row.beneficiary) && Number(scheduleBounds(row.terms)?.[0]) === start);
}

/** One schedule drawn as its own page draws it. The whole graph opens that page. */
function ScheduleGraph({ row, now }: Readonly<{ row: DirectoryRow; now: bigint }>) {
  const bounds = scheduleBounds(row.terms);
  if (!bounds) return null;
  const locked = directoryAmounts(row, now)?.unvested;
  const next = upcoming(row, now);
  const when = timing(row, now, next);
  const amount = (atoms: bigint) => compactVestingAmount(atoms, row.coin_decimals);
  return <IntentLink className={styles.schedule} href={vestingPath(row.schedule_id)}>
    <div className={styles.figures}>
      {locked !== undefined && <span className={styles.locked}><b>{amount(locked)}</b> locked</span>}
      <RiskBadge row={row} />
      <span className={styles.next}>
        {next && when !== "Streaming" ? <><ScheduleIcon name="next" /><b>+{amount(next.amount)}</b> unlocks {when}</> : when}
      </span>
      <span className={styles.open}><ScheduleIcon name="open" /></span>
    </div>
    <div className={styles.plot} aria-hidden="true"><ClientOnly><SchedulePlot schedule={row} now={now} /></ClientOnly></div>
    <div className={styles.axis}><DateStamp at={bounds[0]} plain /><DateStamp at={bounds[1]} plain /></div>
  </IntentLink>;
}

/** The team's unlocks as a graph. `fallback` says them in words when the schedules cannot be read. */
export function TeamVesting({ detail, fallback }: Readonly<{ detail: SocialPresaleDetail; fallback: ReactNode }>) {
  const read = useDirectory(detail.presale.sale_token);
  const rows = saleSchedules(detail, read.data?.pages.flatMap(page => page.schedules) ?? []);
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  if (read.isPending) return <div className={styles.pending}><PendingPanel label="Loading vesting" /></div>;
  if (!rows.length) return fallback;
  return rows.map(row => <ScheduleGraph key={row.schedule_id} row={row} now={now} />);
}
