"use client";

import { useState } from "react";
import clsx from "clsx";
import { formatVestingAmount, vestingPath, type VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { releaseDate } from "#web/lib/vesting/discovery.ts";
import { historyDecimals, historyEntry, historySymbol, type HistoryEntry } from "#web/lib/vesting/history-copy.ts";
import { vestingDate } from "#web/lib/vesting/schedule-display.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { DiagnosticText } from "../../DiagnosticText.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { ExternalIcon } from "../../Icons.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import { IconButtonLink } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { ScheduleIcon } from "../../kit/icons.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { ScheduleBadge } from "../vesting/ScheduleBadge.tsx";
import { ClaimsLoadError } from "./ClaimsLoadError.tsx";
import { ProfileListEnd } from "./ProfileBoard.tsx";
import badgeStyles from "../vesting/VestingList.module.css";
import listStyles from "./Profile.module.css";
import recordStyles from "./VestingRecord.module.css";
import headStyles from "./VestingRecordRow.module.css";
import styles from "./VestingHistoryRow.module.css";

/** What the History list shows: events once read (null before), and whether more can load. */
export type VestingHistoryView = Readonly<{
  events: readonly VestingHistoryEvent[] | null;
  failed: boolean;
  retry: () => void;
  more: Readonly<{ loading: boolean; failed: boolean; message?: string | null; load: () => void }> | null;
  /** The public name (Blast account, then SuiNS) of an address on an event. */
  name?: (event: VestingHistoryEvent, address: string) => string | undefined;
  /** Reports the rows in view, so names are read only for what shows. */
  observe?: (node: HTMLElement | null) => void | (() => void);
}>;

const rowClass = clsx(recordStyles.schedule, styles.event);

const BADGES = {
  Created: ["paid", "total"], Received: ["paid", "total"], Presale: ["paid", "total"],
  Claimed: ["firm", "paid"], Canceled: ["canceled", "canceled"], Closed: ["paid", "paid"],
} as const satisfies Record<HistoryEntry["word"], readonly [string, string]>;

function EventBadge({ word }: Readonly<{ word: HistoryEntry["word"] }>) {
  const [state, icon] = BADGES[word];
  return <ScheduleBadge state={state} icon={icon}>{word}</ScheduleBadge>;
}

/** The transaction beside its row: its own target, so a press never opens the schedule. */
function Transaction({ digest, label }: Readonly<{ digest: string; label: string }>) {
  const { explorer } = useDevicePrefs();
  const url = useExplorerUrl("tx", digest);
  if (!url) return <span className={styles.transaction} />;
  return <IconButtonLink size="lg" tone="muted" className={styles.transaction} prefetch={false} href={url} rel="noopener noreferrer" target="_blank"
    aria-label={`View ${label} transaction on ${EXPLORER_NAMES[explorer]}`}><ExternalIcon /></IconButtonLink>;
}

function HistoryItem({ event, wallet, nowMs, hidden, name, observe }: Readonly<{
  event: VestingHistoryEvent; wallet: string; nowMs: number; hidden: boolean;
}> & Pick<VestingHistoryView, "name" | "observe">) {
  const { word, person, paid, figure } = historyEntry(event, wallet);
  const symbol = historySymbol(event);
  const decimals = historyDecimals(event);
  const at = BigInt(event.timestamp_ms);
  const date = releaseDate(at, BigInt(nowMs));
  const amount = (atoms: string) => hidden ? <b>{HIDDEN_AMOUNT}</b> :
    <b title={`${formatVestingAmount(atoms, decimals)} ${symbol}`}>{compactVestingAmount(atoms, decimals)}</b>;
  return <li ref={observe} data-stat={observe ? event.event_id : undefined} className={styles.item}>
    <IntentLink className={rowClass} href={vestingPath(event.schedule_id)}>
      <div><span className={headStyles.head}>
        <span className={recordStyles.asset}>
          <CoinMark showInitial coin={{ key: event.coin_type, symbol, iconUrl: event.coin_icon_url }} size={28} />
          {symbol}
        </span>
        <EventBadge word={word} />
      </span></div>
      <span className={styles.person}>{person.label}<b title={person.address}>
        {person.address === wallet ? "You" : name?.(event, person.address) ?? shortAddress(person.address, 4, 3)}
      </b></span>
      <span className={styles.date}><span className={styles.dateLabel}>Date</span><b><time dateTime={new Date(Number(at)).toISOString()} title={vestingDate(at)}>{date}</time></b></span>
      <span className={recordStyles.total}>{paid ? <>{paid.label}{amount(paid.atoms)}</> : null}</span>
      <span>{figure.label}{amount(figure.atoms)}</span>
      <ScheduleIcon name="open" />
    </IntentLink>
    <Transaction digest={event.digest} label={`${symbol} ${word.toLowerCase()} ${date}`} />
  </li>;
}

/** History before its first read: the loaded row's grid, so rows land without moving anything. */
function VestingHistorySkeleton() {
  return <SkeletonRegion className={recordStyles.record} label="Reading vesting history" listPending>
    <section aria-hidden="true">
      <h2>Activity</h2>
      {Array.from({ length: 4 }, (_, row) => <div className={styles.item} key={row}>
        <div className={rowClass}>
          <div><span className={headStyles.head}>
            <span className={recordStyles.asset}><SkeletonBox className={recordStyles.markSkeleton} round /><SkeletonText>COIN</SkeletonText></span>
            <span className={badgeStyles.badge}><SkeletonText>Claimed</SkeletonText></span>
          </span></div>
          <span className={styles.person}>Beneficiary<b><SkeletonText>You</SkeletonText></b></span>
          <span className={styles.date}><span className={styles.dateLabel}>Date</span><b><SkeletonText>15 Sep</SkeletonText></b></span>
          <span className={recordStyles.total}>Paid<b><SkeletonText>8.2M</SkeletonText></b></span>
          <span>Claimed<b><SkeletonText>1.5M</SkeletonText></b></span>
          <ScheduleIcon name="open" />
        </div>
        <span className={styles.transaction} />
      </div>)}
    </section>
  </SkeletonRegion>;
}

/**
 * Vesting History: every claim and every schedule created, canceled or closed, newest first, in the
 * Schedules list's rows. A row opens its schedule; the transaction is its own control beside it.
 */
export function VestingHistoryList({ view, wallet, hidden = false, nowMs }: Readonly<{
  view: VestingHistoryView;
  wallet: string;
  hidden?: boolean;
  /** Fixed in examples; the reader's clock otherwise. */
  nowMs?: number;
}>) {
  const [clock] = useState(Date.now);
  if (view.failed) return <ClaimsLoadError title="Vesting history unavailable" retry={view.retry} />;
  if (!view.events) return <VestingHistorySkeleton />;
  if (!view.events.length) return <EmptyState title="No vesting history" />;
  return <div className={recordStyles.record}>
    <section>
      <h2>Activity</h2>
      <ul className={listStyles.historyList}>
        {view.events.map((event) => <HistoryItem key={event.event_id} event={event} wallet={wallet} nowMs={nowMs ?? clock}
          hidden={hidden} name={view.name} observe={view.observe} />)}
      </ul>
    </section>
    {view.more ? <ProfileListEnd>
      {view.more.failed ? <DiagnosticText message={view.more.message ?? diagnosticMessage("More vesting history unavailable.")} /> : null}
      <KitButton size="sm" disabled={view.more.loading} onClick={view.more.load}>{view.more.failed ? "Try again" : "Show more"}</KitButton>
    </ProfileListEnd> : null}
  </div>;
}
