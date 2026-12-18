"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useState } from "react";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import styles from "#web/components/blast-ui/blocks/profile/VestingRecord.module.css";
import { VestingRecord, VestingRecordSkeleton } from "#web/components/blast-ui/blocks/profile/VestingRecord.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { PlusIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows, type ScheduleFilter } from "#web/components/social/portfolio/received-schedules.ts";
import { useReleaseClock } from "#web/components/vesting/use-directory.ts";
import { useVestingNames } from "#web/components/vesting/use-vesting-names.ts";

const filters = [
  { value: "receiving", label: "Receiving" },
  { value: "created", label: "Created" },
  { value: "history", label: "History" },
] as const;
const empty = { receiving: "No incoming vestings", created: "No vestings created", history: "No past vestings" };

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
  const rows = body ? scheduleRows(body, filter) : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const identities = useVestingNames(filter === "receiving" ? [] : rows);
  return <>
    <VestingHeader />
    <div className={styles.wallet}><CopyAddress label="Active wallet" copyLabel="Copy active wallet address" value={wallet} /></div>
    <Seg className={toolbar.control} aria-label="My schedules" items={filters} value={filter} onValueChange={setFilter} />
    {read.isError ? <ClaimsLoadError title="Schedules unavailable" retry={() => void read.refetch()} /> :
      !body ? <VestingRecordSkeleton /> :
      !rows.length ? <EmptyState title={empty[filter]} /> :
      <VestingRecord rows={rows} now={now} wallet={wallet} hidden={hidden} receiving={filter === "receiving"} {...(filter === "receiving" ? {} : identities)} />}
    {body?.schedules.length === 200 && <p>Showing matches from the latest 200 schedules.</p>}
  </>;
}

function VestingHeader() {
  return <PageHeader title="My vestings" actions={<>
    <KitButtonLink href="/vesting?view=explore" size="sm" variant="text">Explore</KitButtonLink>
    <KitButtonLink href="/vesting/new" size="sm" variant="primary" icon={<PlusIcon />}>Create</KitButtonLink>
  </>} />;
}
