"use client";

import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { LockIcon, PlusIcon, ScheduleIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { VestingCarousel, VestingCarouselPending } from "#web/components/blast-ui/blocks/vesting/VestingCarousel.tsx";
import { VestingFilters, type LockFilter, type VestingTab } from "#web/components/blast-ui/blocks/vesting/VestingFilters.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows, type ScheduleFilter } from "#web/components/social/portfolio/received-schedules.ts";
import { VestingHistoryList } from "#web/components/blast-ui/blocks/profile/VestingHistoryList.tsx";
import { useVestingHistory } from "#web/components/vesting/use-vesting-history.ts";
import { matchesScope, payable, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { useVestingNames } from "#web/components/vesting/use-vesting-names.ts";
import { useDirectory, useReleaseClock } from "#web/components/vesting/use-directory.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import styles from "#web/components/vesting/VestingHub.module.css";

const filters = [{ value: "receiving", label: "Receiving" }, { value: "created", label: "Created" }, { value: "history", label: "History" }] as const;

export function VestingHub({ query, view }: Readonly<{ query: string; view: string }>) {
  const viewer = useSocialViewer();
  const identity = useActiveWallet();
  const owner = viewer.signedIn && viewer.callsign ? profilePath(viewer.callsign) + "#vesting" : "/vesting?view=mine";
  const mine = !query && ["mine", "receiving", "created", "history"].includes(view);
  const filter = view === "created" || view === "history" ? view : "receiving";
  return <div className={styles.page}>
    <PageHeader title={mine ? "My vestings" : "Explore vestings"} actions={<>
      <KitButtonLink href={mine ? "/vesting" : owner} className={toolbar.action} icon={<LockIcon />}>{mine ? "Explore" : "My vestings"}</KitButtonLink>
      <KitButtonLink href="/vesting/new" variant="primary" icon={<PlusIcon />} aria-label="Create vesting">Create</KitButtonLink>
    </>} />
    {mine ? <div className={clsx("card", fade.surface, styles.content)}>
      <MySchedules viewer={viewer} identity={identity} filter={filter} />
    </div> : <Explore key={query} query={query} wallet={identity.wallet?.address ?? null} />}
  </div>;
}

function MySchedules({ viewer, identity, filter }: Readonly<{
  viewer: ReturnType<typeof useSocialViewer>;
  identity: ReturnType<typeof useActiveWallet>;
  filter: ScheduleFilter;
}>) {
  if (viewer.sessionPending) return <PendingPanel label="Restoring session" />;
  if (!viewer.signedIn) return <EmptyState title="Sign in to see your vestings" action={<SignInLink />} />;
  if (identity.isError) return <ClaimsLoadError title="Wallet unavailable" retry={() => void identity.refetch()} />;
  const wallet = identity.wallet?.address;
  if (!wallet) return <PendingPanel label="Checking wallet" />;
  return <Mine key={wallet + filter} wallet={wallet} filter={filter} />;
}

function Mine({ wallet, filter }: Readonly<{ wallet: string; filter: ScheduleFilter }>) {
  const router = useRouter();
  const [onlyReady, setOnlyReady] = useState(false);
  const read = useWalletSchedules(wallet);
  const hidden = useShellPrefs().amountsHidden;
  const rows = read.data && filter !== "history" ? scheduleRows(read.data, filter) : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const ready = rows.filter(row => payable(row, wallet, now));
  const visible = onlyReady ? ready : ready.concat(rows.filter(row => !payable(row, wallet, now)));
  return <>
    <Seg aria-label="My schedules" className={toolbar.control} items={filters} value={filter} onValueChange={value => router.push("/vesting?view=" + value)} />
    {filter === "receiving" && !!rows.length && !read.isError && <div className={styles.summary}>
      <Chip className={toolbar.filter} pressed={onlyReady} onClick={() => setOnlyReady(!onlyReady)}><ScheduleIcon name="ready" />Ready · {ready.length}</Chip>
      <span role="status">{visible.length} {visible.length === 1 ? "vesting" : "vestings"}</span>
    </div>}
    {filter === "history" ? <VestingHistory wallet={wallet} hidden={hidden} /> : <>
      <MyResults read={read} visible={visible} now={now} wallet={wallet} hidden={hidden} filter={filter}
        filtered={onlyReady && rows.length > 0} showAll={() => setOnlyReady(false)} />
      {read.data?.schedules.length === 200 && <p>Showing matches from the latest 200 schedules.</p>}
    </>}
  </>;
}

type WalletRead = ReturnType<typeof useWalletSchedules>;
function MyResults({ read, visible, now, wallet, hidden, filter, filtered, showAll }: Readonly<{
  read: WalletRead;
  visible: ReturnType<typeof scheduleRows>;
  now: bigint;
  wallet: string;
  hidden: boolean;
  filter: Exclude<ScheduleFilter, "history">;
  filtered: boolean;
  showAll: () => void;
}>) {
  if (read.isError) return <ClaimsLoadError title="Schedules unavailable" retry={() => void read.refetch()} />;
  if (!read.data || visible.length) return <VestingList rows={read.data && visible} now={now} wallet={wallet} hidden={hidden} />;
  if (filtered) return <EmptyState title="Nothing ready" action={<KitButton onClick={showAll}>Show all</KitButton>} />;
  const empty = { receiving: "No incoming vestings", created: "No vestings created" };
  return <EmptyState title={empty[filter]}>Schedules for your active wallet appear here.</EmptyState>;
}

function useFilters() {
  const params = useSearchParams();
  const filter = params.get("filter");
  const tab = filter === "Next 7d" || filter === "Canceled" ? filter : "All";
  const risk = params.get("lock") ?? filter;
  const lock = tab !== "Canceled" && (risk === "Irrevocable" || risk === "Cancelable") ? risk : "All";
  const dev = params.get("dev") === "1";
  function filterBy(next: VestingTab, kind: LockFilter, developer: boolean) {
    const url = new URL(window.location.href);
    const values = { filter: next === "All" ? "" : next, lock: next === "Canceled" || kind === "All" ? "" : kind, dev: developer ? "1" : "" };
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, "", url);
  }
  return { tab, lock, dev, filterBy } as const;
}

function Explore({ query, wallet }: Readonly<{ query: string; wallet: string | null }>) {
  const router = useRouter();
  const params = useSearchParams();
  const { tab, lock, dev, filterBy } = useFilters();
  const read = useDirectory(query || null);
  const rows = useMemo(() => read.data?.pages.flatMap(page => page.schedules) ?? [], [read.data]);
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const filtered = rows.filter(row => matchesScope(row, lock, dev, now));
  const visible = filtered.filter(row => matchesScope(row, tab, false, now));
  const counts = read.data && {
    All: filtered.length,
    "Next 7d": filtered.filter(row => matchesScope(row, "Next 7d", false, now)).length,
    Canceled: rows.filter(row => matchesScope(row, "Canceled", dev, now)).length,
  };
  function search(text: string) {
    if (text === query) { void read.refetch(); return; }
    const next = new URLSearchParams(params);
    next.delete("coin");
    if (text) next.set("q", text);
    else next.delete("q");
    router.push(next.size ? "/vesting?" + next : "/vesting", { scroll: false });
  }
  const failed = read.isError && !read.isFetchNextPageError;
  return <>
    {!query && read.isPending && <VestingCarouselPending />}
    {!query && !failed && <VestingCarousel rows={rows} now={now} />}
    <VestingFilters query={query} tab={tab} lock={lock} dev={dev} counts={counts} more={read.hasNextPage}
      onSearch={search} onTab={value => filterBy(value, lock, dev)} onLock={value => filterBy(tab, value, dev)}
      onDev={value => filterBy(tab, lock, value)} />
    <div className={clsx("card", fade.surface, styles.results)}>
      <Results read={read} query={query} visible={visible} now={now} wallet={wallet}
        reset={() => filterBy("All", "All", false)} />
      {read.hasNextPage && !failed && <More read={read} visible={visible.length} />}
    </div>
  </>;
}

function Results({ read, query, visible, now, wallet, reset }: Readonly<{
  read: ReturnType<typeof useDirectory>; query: string; visible: readonly DirectoryRow[];
  now: bigint; wallet: string | null; reset: () => void;
}>) {
  const identities = useVestingNames(visible);
  if (read.isError && !read.isFetchNextPageError) {
    if (read.error.message === "Invalid search") return <EmptyState title="Check your search">Use a ticker, full coin type or complete Sui address.</EmptyState>;
    return <ClaimsLoadError title="Vestings unavailable" retry={() => void read.refetch()} />;
  }
  if (read.isPending || visible.length) return <VestingList rows={read.data && visible} now={now} wallet={wallet} explore {...identities} />;
  if (!read.data?.pages[0]?.schedules.length) return <EmptyState title={query ? "No matching Blast schedules" : "No vestings yet"} />;
  return <EmptyState title={read.hasNextPage ? "No matches loaded" : "No matches"}
    action={<KitButton onClick={reset}>Reset filters</KitButton>} />;
}

function More({ read, visible }: Readonly<{ read: ReturnType<typeof useDirectory>; visible: number }>) {
  const lastTrigger = useRef<number | null>(null);
  const marker = useRef<HTMLDivElement>(null);
  const { fetchNextPage, isFetching, isFetchNextPageError } = read;
  // A sparse filter must not start an unbounded run of reads while the marker stays in view.
  useEffect(() => {
    const node = marker.current;
    if (!node || lastTrigger.current === visible || isFetching || isFetchNextPageError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        lastTrigger.current = visible;
        observer.disconnect();
        void fetchNextPage({ cancelRefetch: false });
      }
    }, { rootMargin: "300px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchNextPage, isFetchNextPageError, isFetching, visible]);
  return <div ref={marker} className={styles.more}>
    <KitButton onClick={() => void fetchNextPage({ cancelRefetch: false })} loading={isFetching} loadingLabel="Loading vestings">
      {isFetchNextPageError ? "Retry loading more" : "Load more"}
    </KitButton>
  </div>;
}

function VestingHistory({ wallet, hidden }: Readonly<{ wallet: string; hidden: boolean }>) {
  return <VestingHistoryList view={useVestingHistory(wallet)} wallet={wallet} hidden={hidden} />;
}
