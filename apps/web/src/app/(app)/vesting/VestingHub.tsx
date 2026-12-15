"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { LockIcon, PlusIcon, ScheduleIcon, SearchIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { VestingFilters } from "#web/components/blast-ui/blocks/vesting/VestingFilters.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows, type ScheduleFilter } from "#web/components/social/portfolio/received-schedules.ts";
import { coinSummary, matchesScope, payable, scopes, type Scope } from "#web/components/vesting/directory.ts";
import { compactVestingAmount } from "#web/components/vesting/amount-display.ts";
import { useDirectory, useReleaseClock } from "#web/components/vesting/use-directory.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import styles from "#web/components/vesting/VestingHub.module.css";

const modes = ["mine", "explore"] as const;
const modeNames = { mine: "My vestings", explore: "Explore" };
const filters = [{ value: "receiving", label: "Receiving" }, { value: "created", label: "Created" }, { value: "history", label: "History" }] as const;

export function VestingHub({ query, view }: Readonly<{ query: string; view: string }>) {
  const router = useRouter();
  const viewer = useSocialViewer();
  const identity = useActiveWallet();
  const wallet = identity.wallet?.address;
  const mode = query || view === "explore" || (!view && !viewer.signedIn && !viewer.sessionPending) ? "explore" : "mine";
  const filter = view === "created" || view === "history" ? view : "receiving";
  return <div className={styles.page}>
    <PageHeader title="Vesting" actions={<KitButtonLink href="/vesting/new" size="lg" variant="primary" icon={<PlusIcon />} aria-label="Create vesting">Create</KitButtonLink>} />
    <UnderlineTabs label="Vesting" tabs={modes} tab={mode} names={modeNames} onTab={value => router.push("/vesting?view=" + value)} />
    <div className={`card ${fade.surface} ${styles.content}`}>
      {mode === "explore" ? <Explore key={query} query={query} wallet={wallet ?? null} /> :
        viewer.sessionPending ? <PendingPanel label="Restoring session" /> :
        !viewer.signedIn ? <EmptyState title="Sign in to see your vestings" action={<SignInLink />} /> :
        identity.isError ? <ClaimsLoadError title="Wallet unavailable" retry={() => void identity.refetch()} /> :
        wallet ? <Mine key={wallet + filter} wallet={wallet} filter={filter} /> : <PendingPanel label="Checking wallet" />}
    </div>
  </div>;
}

function Mine({ wallet, filter }: Readonly<{ wallet: string; filter: ScheduleFilter }>) {
  const router = useRouter();
  const [onlyReady, setOnlyReady] = useState(false);
  const read = useWalletSchedules(wallet);
  const hidden = useShellPrefs().amountsHidden;
  const rows = read.data ? scheduleRows(read.data, filter) : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const ready = rows.filter(row => payable(row, wallet, now));
  const visible = onlyReady ? ready : ready.concat(rows.filter(row => !payable(row, wallet, now)));
  return <>
    <Seg aria-label="My schedules" items={filters} value={filter} onValueChange={value => router.push("/vesting?view=" + value)} />
    {filter === "receiving" && !!rows.length && !read.isError && <div className={styles.summary}>
      <Chip pressed={onlyReady} onClick={() => setOnlyReady(!onlyReady)}><ScheduleIcon name="ready" />Ready · {ready.length}</Chip>
      <span role="status">{visible.length} {visible.length === 1 ? "vesting" : "vestings"}</span>
    </div>}
    {read.isError ? <ClaimsLoadError title="Schedules unavailable" retry={() => void read.refetch()} /> :
      !read.data ? <PendingPanel label="Loading vestings" /> :
      visible.length ? <VestingList rows={visible} now={now} wallet={wallet} hidden={hidden} /> :
      onlyReady && rows.length ? <EmptyState title="Nothing ready" action={<KitButton onClick={() => setOnlyReady(false)}>Show all</KitButton>} /> :
      <EmptyState title={filter === "receiving" ? "No incoming vestings" : filter === "created" ? "No vestings created" : "No past vestings"}>Schedules for your active wallet appear here.</EmptyState>}
    {read.data?.schedules.length === 200 && <p>Showing matches from the latest 200 schedules.</p>}
  </>;
}

function Explore({ query, wallet }: Readonly<{ query: string; wallet: string | null }>) {
  const [text, setText] = useState(query);
  const router = useRouter();
  const params = useSearchParams();
  const scope = scopes.find(item => item === params.get("filter")) ?? "All";
  const dev = params.get("dev") === "1";
  function filterBy(next: Scope, developer: boolean) {
    const url = new URL(window.location.href);
    if (next === "All") url.searchParams.delete("filter");
    else url.searchParams.set("filter", next);
    if (developer) url.searchParams.set("dev", "1");
    else url.searchParams.delete("dev");
    window.history.replaceState(null, "", url);
  }
  const read = useDirectory(query);
  const rows = read.data?.pages.flatMap(page => page.schedules) ?? [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const visible = rows.filter(row => matchesScope(row, scope, dev, now));
  const summary = read.hasNextPage ? null : coinSummary(visible, now);
  const first = visible[0] ?? rows[0];
  return <>
    <form className={styles.search} onSubmit={event => {
      event.preventDefault();
      if (!text.trim()) return;
      if (text.trim() === query) void read.refetch();
      else {
        const params = new URLSearchParams({ q: text.trim() });
        if (scope !== "All") params.set("filter", scope);
        if (dev) params.set("dev", "1");
        router.push("/vesting?" + params);
      }
    }}>
      <TextField type="search" aria-label="Ticker, coin type, wallet or schedule ID" placeholder="Coin, wallet or schedule ID"
        value={text} onChange={event => setText(event.currentTarget.value)} maxLength={512} required />
      <IconButton type="submit" aria-label="Search" size="lg" tone="raised" square busy={read.isFetching && !read.isFetchingNextPage}>
        <SearchIcon className="k-ico" />
      </IconButton>
    </form>
    <VestingFilters scope={scope} dev={dev} onScope={value => filterBy(value, dev)} onDev={value => filterBy(scope, value)} />
    {!query ? <EmptyState title="Find public vestings">Enter a ticker, Sui coin type, wallet or schedule ID.</EmptyState> :
      read.isError && !read.isFetchNextPageError ? read.error.message === "Invalid search" ?
        <EmptyState title="Check your search">Use a ticker, full coin type or complete Sui address.</EmptyState> :
        <ClaimsLoadError title="Vesting search unavailable" retry={() => void read.refetch()} /> :
      read.isPending ? <PendingPanel label="Finding vestings" /> :
      !first ? <EmptyState title="No matching Blast schedules">Check the full coin type or wallet address.</EmptyState> :
      <>
        <div className={styles.summary} role="status">
          <span>{visible.length}{visible.length !== rows.length && " / " + rows.length}{read.hasNextPage ? " loaded" : visible.length === 1 ? " schedule" : " schedules"}</span>
          {summary && visible.length > 1 && <>
            <span>
              <CoinMark showInitial size={22} coin={{ key: first.coin_type, symbol: first.coin_symbol ?? first.coin_type.split("::").at(-1), iconUrl: first.coin_icon_url }} />
              <strong>{first.coin_symbol ?? first.coin_type.split("::").at(-1)}</strong>
            </span>
            <span title="Locked" aria-label="Locked" role="group"><LockIcon />{compactVestingAmount(summary.locked, first.coin_decimals)}</span>
            <span title="Ready" aria-label="Ready" role="group"><ScheduleIcon name="ready" />{compactVestingAmount(summary.ready, first.coin_decimals)}</span>
          </>}
        </div>
        {visible.length ? <VestingList rows={visible} now={now} wallet={wallet} /> :
          <EmptyState title={read.hasNextPage ? "No matches loaded" : "No matches"} action={<KitButton onClick={() => filterBy("All", false)}>Reset filters</KitButton>} />}
        {read.hasNextPage && <KitButton onClick={() => void read.fetchNextPage()} loading={read.isFetchingNextPage} loadingLabel="Loading schedules">
          {read.isFetchNextPageError ? "Retry loading more" : "Load more"}
        </KitButton>}
      </>}
  </>;
}
