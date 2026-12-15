"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows, type ScheduleFilter } from "#web/components/social/portfolio/received-schedules.ts";
import { coinSummary, payable } from "#web/components/vesting/directory.ts";
import { displayVestingAmount } from "#web/components/vesting/amount-display.ts";
import { useDirectory, useReleaseClock } from "#web/components/vesting/use-directory.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import styles from "#web/components/vesting/VestingHub.module.css";

const modes = [{ value: "mine", label: "My vestings" }, { value: "explore", label: "Explore" }] as const;
const filters = [{ value: "receiving", label: "Receiving" }, { value: "created", label: "Created" }, { value: "history", label: "History" }] as const;

export function VestingHub({ query, view }: Readonly<{ query: string; view: string }>) {
  const router = useRouter();
  const viewer = useSocialViewer();
  const identity = useActiveWallet();
  const wallet = identity.wallet?.address;
  const mode = query || view === "explore" || (!view && !viewer.signedIn && !viewer.sessionPending) ? "explore" : "mine";
  const filter = view === "created" || view === "history" ? view : "receiving";
  return <div className={styles.page}>
    <PageHeader title="Vesting" actions={<KitButtonLink href="/vesting/new" size="lg" variant="primary">Create vesting</KitButtonLink>} />
    <Seg aria-label="Vesting" items={modes} size="lg" value={mode} onValueChange={value => router.push("/vesting?view=" + value)} />
    <div className={`card ${fade.surface} ${styles.content}`}>
      {mode === "explore" ? <Explore key={query} query={query} wallet={wallet ?? null} /> :
        viewer.sessionPending ? <PendingPanel label="Restoring session" /> :
        !viewer.signedIn ? <EmptyState title="Sign in to see your vestings" action={<SignInLink />} /> :
        identity.isError ? <ClaimsLoadError title="Wallet unavailable" retry={() => void identity.refetch()} /> :
        wallet ? <Mine wallet={wallet} filter={filter} /> : <PendingPanel label="Checking wallet" />}
    </div>
  </div>;
}

function Mine({ wallet, filter }: Readonly<{ wallet: string; filter: ScheduleFilter }>) {
  const router = useRouter();
  const read = useWalletSchedules(wallet);
  const hidden = useShellPrefs().amountsHidden;
  const rows = read.data ? scheduleRows(read.data, filter) : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt);
  rows.sort((a, b) => Number(payable(b, wallet, now)) - Number(payable(a, wallet, now)));
  return <>
    <Seg aria-label="My schedules" items={filters} value={filter} onValueChange={value => router.push("/vesting?view=" + value)} />
    {read.isError ? <ClaimsLoadError title="Schedules unavailable" retry={() => void read.refetch()} /> :
      !read.data ? <PendingPanel label="Loading vestings" /> :
      rows.length ? <VestingList rows={rows} now={now} wallet={wallet} hidden={hidden} /> :
      <EmptyState title={filter === "receiving" ? "No incoming vestings" : filter === "created" ? "No vestings created" : "No past vestings"}>Schedules for your active wallet appear here.</EmptyState>}
    {read.data?.schedules.length === 200 && <p>Showing matches from the latest 200 schedules.</p>}
  </>;
}

function Explore({ query, wallet }: Readonly<{ query: string; wallet: string | null }>) {
  const [text, setText] = useState(query);
  const router = useRouter();
  const read = useDirectory(query);
  const rows = read.data?.pages.flatMap(page => page.schedules) ?? [];
  const now = useReleaseClock(rows, read.dataUpdatedAt);
  const summary = read.hasNextPage ? null : coinSummary(rows, now);
  const first = rows[0];
  return <>
    <form className={styles.search} onSubmit={event => {
      event.preventDefault();
      if (!text.trim()) return;
      if (text.trim() === query) void read.refetch();
      else router.push("/vesting?q=" + encodeURIComponent(text.trim()));
    }}>
      <TextField type="search" aria-label="Ticker, coin type, wallet or schedule ID" placeholder="Coin, wallet or schedule ID"
        value={text} onChange={event => setText(event.currentTarget.value)} maxLength={512} required />
      <KitButton type="submit" size="lg" loading={read.isFetching && !read.isFetchingNextPage} loadingLabel="Searching">Search</KitButton>
    </form>
    {!query ? <EmptyState title="Find public vestings">Enter a ticker, Sui coin type, wallet or schedule ID.</EmptyState> :
      read.isError && !read.isFetchNextPageError ? read.error.message === "Invalid search" ?
        <EmptyState title="Check your search">Use a ticker, full coin type or complete Sui address.</EmptyState> :
        <ClaimsLoadError title="Vesting search unavailable" retry={() => void read.refetch()} /> :
      read.isPending ? <PendingPanel label="Finding vestings" /> :
      !first ? <EmptyState title="No matching Blast schedules">Check the full coin type or wallet address.</EmptyState> :
      <>
        {summary && rows.length > 1 && <div className={styles.summary}>
          <strong>{first.coin_symbol ?? first.coin_type}</strong>
          <span>{displayVestingAmount(summary.locked, first.coin_decimals)} locked</span>
          <span>{displayVestingAmount(summary.ready, first.coin_decimals)} claimable</span>
        </div>}
        <VestingList rows={rows} now={now} wallet={wallet} />
        {read.hasNextPage && <KitButton onClick={() => void read.fetchNextPage()} loading={read.isFetchingNextPage} loadingLabel="Loading schedules">
          {read.isFetchNextPageError ? "Retry loading more" : "Load more"}
        </KitButton>}
      </>}
  </>;
}
