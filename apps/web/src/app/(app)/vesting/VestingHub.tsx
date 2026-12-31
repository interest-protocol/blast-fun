"use client";

import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { useEffect, useMemo, useRef } from "react";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { carryLists } from "#web/components/blast-ui/list-restoration.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { VestingCarousel, VestingCarouselPending } from "#web/components/blast-ui/blocks/vesting/VestingCarousel.tsx";
import { VestingFilters, type LockFilter, type VestingTab } from "#web/components/blast-ui/blocks/vesting/VestingFilters.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { MyVestings } from "#web/components/vesting/MyVestings.tsx";
import { VestingHeader } from "#web/components/vesting/VestingHeader.tsx";
import { matchesScope, payable, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { useVestingNames } from "#web/components/vesting/use-vesting-names.ts";
import { useUnlocksShown } from "#web/components/vesting/unlocks-shown.ts";
import { useDirectory, useReleaseClock } from "#web/components/vesting/use-directory.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import styles from "#web/components/vesting/VestingHub.module.css";

export function VestingHub({ query, view }: Readonly<{ query: string; view: string }>) {
  const router = useRouter();
  const viewer = useSocialViewer();
  const owner = viewer.signedIn && viewer.callsign ? profilePath(viewer.callsign) + "#vesting" : "/vesting?view=mine";
  const mine = !query && ["mine", "receiving", "created", "history"].includes(view);
  const filter = view === "created" || view === "history" ? view : "receiving";
  function open(tab: string) {
    const href = "/vesting?view=" + tab;
    carryLists(href);
    router.push(href);
  }
  return <div className={styles.page}>
    <VestingHeader mineHref={mine ? undefined : owner} />
    {mine ? <MyVestings onTab={open} tab={filter} /> : <Explore key={query} query={query} />}
  </div>;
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

function Explore({ query }: Readonly<{ query: string }>) {
  const wallet = useActiveWallet().wallet?.address ?? null;
  const hidden = useShellPrefs().amountsHidden;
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
  useUnlocksShown(read.isPending ? null : failed ? [] : visible.filter(row => payable(row, wallet, now)).map(row => row.schedule_id));
  return <>
    {!query && read.isPending && <VestingCarouselPending />}
    {!query && !failed && <VestingCarousel hidden={hidden} rows={rows} now={now} wallet={wallet} />}
    <VestingFilters query={query} tab={tab} lock={lock} dev={dev} counts={counts} more={read.hasNextPage}
      onSearch={search} onTab={value => filterBy(value, lock, dev)} onLock={value => filterBy(tab, value, dev)}
      onDev={value => filterBy(tab, lock, value)} />
    <div className={clsx("card", fade.surface, styles.results)}>
      <Results read={read} query={query} visible={visible} now={now} wallet={wallet} hidden={hidden}
        reset={() => filterBy("All", "All", false)} />
      {read.hasNextPage && !failed && <More read={read} visible={visible.length} />}
    </div>
  </>;
}

function Results({ read, query, visible, now, wallet, hidden, reset }: Readonly<{
  read: ReturnType<typeof useDirectory>; query: string; visible: readonly DirectoryRow[];
  now: bigint; wallet: string | null; hidden: boolean; reset: () => void;
}>) {
  const identities = useVestingNames(visible);
  if (read.isError && !read.isFetchNextPageError) {
    if (read.error.message === "Invalid search") return <EmptyState title="Check your search">Use a ticker, full coin type or complete Sui address.</EmptyState>;
    return <ClaimsLoadError title="Vestings unavailable" retry={() => void read.refetch()} />;
  }
  if (read.isPending || visible.length) return <VestingList rows={read.data && visible} now={now} wallet={wallet} hidden={hidden} explore {...identities} />;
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
