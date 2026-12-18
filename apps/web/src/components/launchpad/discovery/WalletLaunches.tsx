"use client";

import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { shortAddress as shortId } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import type { SectionState } from "../primitives/data-state";
import { afterFirstPage, afterNextPage, LIFECYCLE_LABELS, type ViewList } from "./discovery-model";
import { readWalletLaunchesPage } from "./wallet-launches-client";
import styles from "./WalletLaunches.module.css";

type Read = typeof readWalletLaunchesPage;

const LOADING: SectionState<ViewList> = { status: "loading" };

type Update = (address: string, next: (previous: SectionState<ViewList>) => SectionState<ViewList>) => void;

/** Nothing to show for a wallet: its read answered with no launches. */
function listEmpty(state: SectionState<ViewList> | undefined): boolean {
  return state?.status === "empty" || ((state?.status === "ready" || state?.status === "stale") && state.value.rows.length === 0);
}

/** One wallet's launches: the first page on mount, then more on request. Its state lives in the section, which says empty once for every wallet. */
function WalletList({ address, heading, read, state = LOADING, update }: Readonly<{ address: string; heading: boolean; read: Read; state: SectionState<ViewList> | undefined; update: Update }>) {
  const setState = useCallback((next: (previous: SectionState<ViewList>) => SectionState<ViewList>) => update(address, next), [address, update]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const ticket = useRef(0);
  const load = useCallback((cursor: string | null, mode: "refresh" | "more") => {
    const mine = ++ticket.current;
    if (mode === "refresh") setRefreshing(true);
    if (mode === "more") setLoadingMore(true);
    return read(address, cursor).then(answer => {
      if (mine === ticket.current) setState(previous => mode === "more" ? afterNextPage(previous, answer) : afterFirstPage(previous, answer));
    }).catch(() => {
      if (mine === ticket.current) setState(previous => mode === "more" ? afterNextPage(previous, null) : afterFirstPage(previous, null));
    }).finally(() => {
      if (mine === ticket.current) {
        setRefreshing(false);
        setLoadingMore(false);
      }
    });
  }, [address, read, setState]);

  useEffect(() => {
    const mine = ++ticket.current;
    void read(address, null).catch(() => null).then(answer => {
      if (mine === ticket.current) setState(previous => afterFirstPage(previous, answer));
    }).finally(() => {
      if (mine === ticket.current) {
        setRefreshing(false);
        setLoadingMore(false);
      }
    });
    return () => { ticket.current += 1; };
  }, [address, read, setState]);

  const refresh = () => load(null, "refresh");
  const more = () => {
    const cursor = state.status === "ready" || state.status === "stale" ? state.value.nextCursor : null;
    if (cursor) return load(cursor, "more");
  };

  const refreshButton = <Button disabled={loadingMore} loading={refreshing} loadingLabel="Refreshing launches" onClick={() => void refresh()} size="sm" variant="ghost">Refresh</Button>;
  if (state.status === "empty" || listEmpty(state)) return null;
  if (state.status === "loading") return <LaunchRowsSkeleton />;
  if (state.status === "unavailable") {
    return <p className={styles.note} role="alert">
      Couldn’t load your launches{heading ? <> for {shortId(address)}</> : null}: {state.reason}.
      {refreshButton}
    </p>;
  }
  const list = state.value;
  return (
    <>
      {state.status === "stale" ? <p className={styles.note} role="status">
        Showing the last known launches. {refreshButton}
      </p> : null}
      <ol className={styles.list} aria-label={heading ? `Launches created with wallet ${address}` : "Launches you created"}>
        {list.rows.map((row) => <LaunchRow key={row.launchId} row={row} wallet={heading ? address : null} />)}
      </ol>
      {list.nextCursor ? (
        <KitButton loading={loadingMore} loadingLabel="Loading more launches" onClick={() => void more()} variant="text">Load more launches</KitButton>
      ) : null}
    </>
  );
}

/** Launch rows before their read: mark, ticker, name line and stage in the row's own grid, so rows land in place. */
function LaunchRowsSkeleton({ count = 3 }: Readonly<{ count?: number }>) {
  return (
    <SkeletonRegion className={styles.list} label="Loading your launches" listPending>
      {Array.from({ length: count }, (_, row) => (
        <div aria-hidden="true" className={styles.row} key={row}>
          <SkeletonBox className={styles.markSkeleton} />
          <span className={styles.identity}>
            <span className={styles.ticker}><SkeletonText>TICKER</SkeletonText></span>
            <span className={styles.sub}><SkeletonText>Coin name · 2 d ago</SkeletonText></span>
          </span>
          <span className={styles.stage}><SkeletonText>Graduated</SkeletonText></span>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/**
 * One launch, read in a second: the coin's mark and ticker, its name and when it was created
 * (and with which wallet, when the reader has several), then its stage in a fixed column so the
 * stages line up down the list. The whole row opens the coin.
 */
function LaunchRow({ row, wallet }: Readonly<{ row: DiscoveryRow; wallet: string | null }>) {
  const ticker = row.symbol ?? "No ticker";
  const progress = row.lifecycle === "live" && row.progressBps !== null ? `${Math.floor(row.progressBps / 100)}% to graduate` : null;
  return (
    <li>
      <Link className={styles.row} data-launch-id={row.launchId} href={coinPagePath(row.coinType)} prefetch={false}>
        <CoinMark coin={{ key: row.launchId, coinType: row.coinType, iconUrl: row.iconUrl ?? "", symbol: ticker }} showInitial size={40} />
        <span className={styles.identity}>
          <span className={styles.ticker}>{ticker}{row.verifiedTeam ? <CoinVerifiedMark size="sm" /> : null}</span>
          <span className={styles.sub}>
            {row.name ?? "Unnamed coin"} · <DateStamp at={row.createdAtMs} plain />
            {wallet ? <> · <span className="sr-only">wallet </span>{shortId(wallet)}</> : null}
          </span>
        </span>
        <span className={styles.stage}>
          <Tag variant={row.lifecycle === "live" || row.lifecycle === "opening_round" ? "live" : "default"}>{LIFECYCLE_LABELS[row.lifecycle]}</Tag>
          {progress ? <span className={styles.sub}>{progress}</span> : null}
        </span>
      </Link>
    </li>
  );
}

/**
 * The launches a reader created with each of their linked wallets, newest first, each row opening
 * its coin. With several wallets the rows say which wallet, and the reader sees one empty state,
 * never one per wallet. Read in the browser, the reader's own: never in the server's HTML.
 */
export function WalletLaunches({ addresses, read = readWalletLaunchesPage }: Readonly<{ /** null while the reader's wallets are still being read. */ addresses: readonly string[] | null; read?: Read }>) {
  const [states, setStates] = useState<Readonly<Record<string, SectionState<ViewList>>>>({});
  const update = useCallback<Update>((address, next) => {
    setStates((current) => ({ ...current, [address]: next(current[address] ?? LOADING) }));
  }, []);
  // One empty state for the reader, once every wallet's read answered with no launches.
  if (addresses === null) return <div className={styles.launches}><LaunchRowsSkeleton /></div>;
  const empty = addresses.every((address) => listEmpty(states[address]));
  return (
    <div className={styles.launches}>
      {addresses.map((address) => (
        <WalletList key={address} address={address} heading={addresses.length > 1} read={read} state={states[address]} update={update} />
      ))}
      {empty ? <EmptyState
        action={<ButtonLink href="/launch" size="sm">Launch a coin</ButtonLink>}
        compact
        icon={<HelmetMark />}
        title="No launches yet"
      /> : null}
    </div>
  );
}
