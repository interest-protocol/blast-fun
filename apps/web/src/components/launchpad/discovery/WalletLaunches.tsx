"use client";

import { shortAddress as shortId } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, type DataListProps } from "#web/components/blast-ui/DataList.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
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

  const refreshButton = <KitButton disabled={loadingMore} loading={refreshing} loadingLabel="Refreshing launches" onClick={() => void refresh()} size="xs" variant="text">Refresh</KitButton>;
  if (state.status === "empty" || listEmpty(state)) return null;
  if (state.status === "loading") return <LaunchRows pending />;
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
      <LaunchRows items={list.rows} label={heading ? `Launches created with wallet ${address}` : undefined} wallet={heading ? address : null}
        end={list.nextCursor ? <KitButton loading={loadingMore} loadingLabel="Loading more launches" onClick={() => void more()} size="sm" variant="line">Show more</KitButton> : undefined} />
    </>
  );
}

/** One launch: its coin, where it stands, and how far it is or when it was created. The row opens the coin. */
function LaunchRow({ row, wallet }: Readonly<{ row: DiscoveryRow; wallet: string | null }>) {
  const progress = row.lifecycle === "live" && row.progressBps !== null ? `${Math.floor(row.progressBps / 100)}% to graduate` : null;
  return <CoinRow
    coin={{ type: row.coinType, symbol: row.symbol ?? "No ticker", icon: row.iconUrl, name: row.name, verified: Boolean(row.verifiedTeam), key: row.launchId }}
    href={coinPagePath(row.coinType)}
    note={progress ?? <DateStamp at={row.createdAtMs} plain />}
    sub={<><span className={wallet ? styles.named : undefined}>{row.name ?? "Unnamed coin"}{wallet ? " · " : null}</span>{wallet ? <><span className="sr-only">wallet </span>{shortId(wallet)}</> : null}</>}
    value={LIFECYCLE_LABELS[row.lifecycle]}
  />;
}

function LaunchRows({ wallet = null, items = [], label = "Your launches", ...list }: Partial<DataListProps<DiscoveryRow>> & Readonly<{ wallet?: string | null }>) {
  return <DataList {...list} columns={["Coin", "Status · Created"]} inset items={items} itemKey={row => row.launchId} label={label}
    row={row => <LaunchRow row={row} wallet={wallet} />} />;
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
  if (addresses === null) return <div className={styles.launches}><LaunchRows pending /></div>;
  const empty = addresses.every((address) => listEmpty(states[address]));
  return (
    <div className={styles.launches}>
      {addresses.map((address) => (
        <WalletList key={address} address={address} heading={addresses.length > 1} read={read} state={states[address]} update={update} />
      ))}
      {empty ? <EmptyState
        action={<KitButtonLink href="/launch" size="xs">Launch a coin</KitButtonLink>}
        compact
        icon={<HelmetMark />}
        title="No launches yet"
      /> : null}
    </div>
  );
}
