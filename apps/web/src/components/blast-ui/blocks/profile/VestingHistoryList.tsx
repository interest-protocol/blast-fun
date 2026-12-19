"use client";

import { useState, type ReactNode } from "react";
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

type Labeled = Readonly<{ label: string; value: ReactNode }>;

/** One row's columns. The loaded and the waiting row both draw them, so nothing moves when events land. */
function EventColumns({ coin, badge, person, date, paid, figure }: Readonly<{
  coin: ReactNode; badge: ReactNode; person: Labeled; date: ReactNode; paid: Labeled | null; figure: Labeled;
}>) {
  return <>
    <div><span className={headStyles.head}><span className={recordStyles.asset}>{coin}</span>{badge}</span></div>
    <span className={styles.person}>{person.label}{person.value}</span>
    <span className={styles.date}><span className={styles.dateLabel}>Date</span>{date}</span>
    <span className={recordStyles.total}>{paid?.label}{paid?.value}</span>
    <span>{figure.label}{figure.value}</span>
    <ScheduleIcon name="open" />
  </>;
}

function HistoryItem({ event, wallet, nowMs, hidden, name, observe }: Readonly<{
  event: VestingHistoryEvent; wallet: string; nowMs: number; hidden: boolean;
}> & Pick<VestingHistoryView, "name" | "observe">) {
  const { word, person, paid, figure } = historyEntry(event, wallet);
  const symbol = historySymbol(event);
  const decimals = historyDecimals(event);
  const at = BigInt(event.timestamp_ms);
  const date = releaseDate(at, BigInt(nowMs));
  const labeled = ({ label, atoms }: HistoryEntry["figure"]) => ({ label, value: hidden ? <b>{HIDDEN_AMOUNT}</b> :
    <b title={`${formatVestingAmount(atoms, decimals)} ${symbol}`}>{compactVestingAmount(atoms, decimals)}</b> });
  return <li ref={observe} data-stat={observe ? event.event_id : undefined} className={styles.item}>
    <IntentLink className={rowClass} href={vestingPath(event.schedule_id)}>
      <EventColumns
        coin={<><CoinMark showInitial coin={{ key: event.coin_type, symbol, iconUrl: event.coin_icon_url }} size={28} />{symbol}</>}
        badge={<EventBadge word={word} />}
        person={{ label: person.label, value: <b title={person.address}>
          {person.address === wallet ? "You" : name?.(event, person.address) ?? shortAddress(person.address, 4, 3)}
        </b> }}
        date={<b><time dateTime={new Date(Number(at)).toISOString()} title={vestingDate(at)}>{date}</time></b>}
        paid={paid && labeled(paid)}
        figure={labeled(figure)} />
    </IntentLink>
    <Transaction digest={event.digest} label={`${symbol} ${word.toLowerCase()} ${date}`} />
  </li>;
}

const waiting = (text: string) => <b><SkeletonText>{text}</SkeletonText></b>;

/** History before its first read. */
function VestingHistorySkeleton() {
  return <SkeletonRegion className={recordStyles.record} label="Reading vesting history" listPending>
    <section aria-hidden="true">
      <h2>Activity</h2>
      {Array.from({ length: 4 }, (_, row) => <div className={styles.item} key={row}>
        <div className={rowClass}>
          <EventColumns
            coin={<><SkeletonBox className={recordStyles.markSkeleton} round /><SkeletonText>COIN</SkeletonText></>}
            badge={<span className={badgeStyles.badge}><SkeletonText>Claimed</SkeletonText></span>}
            person={{ label: "Beneficiary", value: waiting("You") }}
            date={waiting("15 Sep")}
            paid={{ label: "Paid", value: waiting("8.2M") }}
            figure={{ label: "Claimed", value: waiting("1.5M") }} />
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
