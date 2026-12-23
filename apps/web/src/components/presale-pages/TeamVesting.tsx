"use client";

import type { ReactNode } from "react";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { ScheduleIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { RiskBadge } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import SchedulePlot from "#web/components/vesting/SchedulePlot.tsx";
import { useReleaseClock, useWalletSchedules } from "#web/components/vesting/use-directory.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, timing, upcoming, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { scheduleBounds } from "#web/lib/vesting/schedule-display.ts";
import styles from "./TeamVesting.module.css";

type Recipient = NonNullable<SocialPresaleDetail["terms"]>["supply"]["recipients"][number];

/** Each graph is one read. A larger team keeps the words, which hold for all of it. */
const MOST_GRAPHS = 8;

/** The recipients the sale's `team_vesting` dates are of; it is null unless they all share those dates. */
function vestingRecipients(detail: SocialPresaleDetail): readonly Recipient[] {
  if (!detail.team_vesting) return [];
  return detail.terms?.supply.recipients.filter(recipient => recipient.vesting) ?? [];
}

/** Whether the schedule is the one the sale made for a recipient: its amount on the sale's own dates. A wallet can hold others of the coin, from buying or later. */
function isSaleSchedule(row: DirectoryRow, recipient: Recipient, detail: SocialPresaleDetail) {
  const span = detail.team_vesting;
  const { terms } = row;
  if (!span || terms.kind !== "linear") return false;
  const start = Number(terms.start_ms);
  const end = Number(scheduleBounds(terms)?.[1]);
  const sameDates = start === span.start_ms && start + Number(terms.cliff_ms) === span.cliff_end_ms && end === span.end_ms;
  return sameDates && row.coin_type === detail.presale.sale_token && row.beneficiary === recipient.address && row.total === recipient.amount;
}

/** The sale's schedule for a recipient among its wallet's, or null when none or more than one could be it. */
function saleSchedule(rows: readonly DirectoryRow[] | undefined, recipient: Recipient, detail: SocialPresaleDetail) {
  const matches = rows?.filter(row => isSaleSchedule(row, recipient, detail)) ?? [];
  return matches.length === 1 ? matches[0]! : null;
}

/** One schedule drawn as its own page draws it. The whole graph opens that page. */
function ScheduleGraph({ row, now, named }: Readonly<{ row: DirectoryRow; now: bigint; named: boolean }>) {
  const bounds = scheduleBounds(row.terms);
  const amounts = directoryAmounts(row, now);
  if (!bounds || !amounts) return null;
  const next = upcoming(row, now);
  const when = timing(row, now, next);
  const amount = (atoms: bigint) => compactVestingAmount(atoms, row.coin_decimals);
  return <IntentLink className={styles.schedule} href={vestingPath(row.schedule_id)}>
    <div className={styles.figures}>
      <span className={styles.locked}><b>{amount(amounts.unvested)}</b> locked</span>
      <RiskBadge row={row} />
      <span className={styles.next}>
        {named && <span className={styles.recipient}>{shortAddress(row.beneficiary)}</span>}
        {next && when !== "Streaming" ? <><ScheduleIcon name="next" /><b>+{amount(next.amount)}</b> unlocks {when}</> : when}
      </span>
      <span className={styles.open}><ScheduleIcon name="open" /><span className="sr">Open the vesting page</span></span>
    </div>
    <div className={styles.plot} aria-hidden="true"><ClientOnly><SchedulePlot schedule={row} now={now} /></ClientOnly></div>
    <div className={styles.axis}><DateStamp at={bounds[0]} plain /><DateStamp at={bounds[1]} plain /></div>
  </IntentLink>;
}

/** The team's unlocks as graphs, one per recipient. `fallback` says them in words when any schedule cannot be read or drawn. */
export function TeamVesting({ detail, fallback }: Readonly<{ detail: SocialPresaleDetail; fallback: ReactNode }>) {
  const team = vestingRecipients(detail);
  const recipients = team.length > MOST_GRAPHS ? [] : team;
  const read = useWalletSchedules(recipients.map(recipient => recipient.address));
  const rows = recipients.flatMap((recipient, index) => saleSchedule(read.schedules[index], recipient, detail) ?? []);
  const now = useReleaseClock(rows, read.updatedAt, "list");
  if (!recipients.length) return fallback;
  if (read.pending) {
    return recipients.map(recipient => <div key={recipient.address} className={styles.pending}><PendingPanel label="Loading vesting" /></div>);
  }
  // A claim newer than this device's clock cannot be drawn yet.
  if (rows.length < recipients.length || rows.some(row => !directoryAmounts(row, now))) return fallback;
  return rows.map(row => <ScheduleGraph key={row.schedule_id} row={row} now={now} named={rows.length > 1} />);
}
