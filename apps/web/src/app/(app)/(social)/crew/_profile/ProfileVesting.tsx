"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useState } from "react";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import styles from "#web/components/blast-ui/blocks/profile/VestingRecord.module.css";
import { VestingRecord, VestingRecordSkeleton } from "#web/components/blast-ui/blocks/profile/VestingRecord.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { VestingHeader } from "#web/components/vesting/VestingHeader.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows, type ScheduleFilter } from "#web/components/social/portfolio/received-schedules.ts";
import { useReleaseClock } from "#web/components/vesting/use-directory.ts";
import { useVestingNames } from "#web/components/vesting/use-vesting-names.ts";
import { VestingHistoryList } from "#web/components/blast-ui/blocks/profile/VestingHistoryList.tsx";
import { useVestingHistory } from "#web/components/vesting/use-vesting-history.ts";

const filters = [
  { value: "receiving", label: "Receiving" },
  { value: "created", label: "Created" },
  { value: "history", label: "History" },
] as const;
const empty = { receiving: "No incoming vestings", created: "No vestings created" };

export default function ProfileVesting() {
  const identity = useActiveWallet();
  if (identity.isError) return <ClaimsLoadError title="Wallet unavailable" retry={() => void identity.refetch()} />;
  const wallet = identity.wallet?.address;
  if (identity.isPending) return <>
    <VestingHeader />
    {/* The wallet line and the filter hold their places, so nothing moves when the wallet answers. */}
    <div aria-hidden="true" className={styles.wallet}><SkeletonText>Active wallet 0x1234…abcd</SkeletonText></div>
    <div aria-hidden="true" inert><Seg className={toolbar.control} aria-label="My schedules" items={filters} value="receiving" onValueChange={() => {}} /></div>
    <VestingRecordSkeleton label="Checking wallet" />
  </>;
  if (!wallet) return <EmptyState title="Connect a wallet to see your vestings" />;
  return <MyVestings key={wallet} wallet={wallet} />;
}

function MyVestings({ wallet }: Readonly<{ wallet: string }>) {
  const [filter, setFilter] = useState<ScheduleFilter>("receiving");
  const read = useWalletSchedules(wallet);
  const hidden = useShellPrefs().amountsHidden;
  const body = read.data?.wallet === wallet && !read.isError ? read.data : null;
  const rows = body && filter !== "history" ? scheduleRows(body, filter) : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const identities = useVestingNames(filter === "receiving" ? [] : rows);
  return <>
    <VestingHeader />
    <div className={styles.wallet}><CopyAddress label="Active wallet" copyLabel="Copy active wallet address" value={wallet} /></div>
    <Seg className={toolbar.control} aria-label="My schedules" items={filters} value={filter} onValueChange={setFilter} />
    {filter === "history" ? <VestingHistory wallet={wallet} hidden={hidden} /> : <>
      {read.isError ? <ClaimsLoadError title="Schedules unavailable" retry={() => void read.refetch()} /> :
        <ScheduleRecords loaded={!!body} rows={rows} now={now} wallet={wallet} hidden={hidden} filter={filter} identities={identities} />}
      {body?.schedules.length === 200 && <p>Showing matches from the latest 200 schedules.</p>}
    </>}
  </>;
}

function ScheduleRecords({ loaded, rows, now, wallet, hidden, filter, identities }: Readonly<{
  loaded: boolean;
  rows: ReturnType<typeof scheduleRows>;
  now: bigint;
  wallet: string;
  hidden: boolean;
  filter: Exclude<ScheduleFilter, "history">;
  identities: ReturnType<typeof useVestingNames>;
}>) {
  const receiving = filter === "receiving";
  if (!loaded) return <VestingRecordSkeleton receiving={receiving} />;
  if (!rows.length) return <EmptyState title={empty[filter]} />;
  return <VestingRecord rows={rows} now={now} wallet={wallet} hidden={hidden} receiving={receiving} {...(receiving ? {} : identities)} />;
}

function VestingHistory({ wallet, hidden }: Readonly<{ wallet: string; hidden: boolean }>) {
  return <VestingHistoryList view={useVestingHistory(wallet)} wallet={wallet} hidden={hidden} />;
}
