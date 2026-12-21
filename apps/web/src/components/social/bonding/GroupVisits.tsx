"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { groupActivitySchema, type GroupActivity, type GroupEvent } from "@blast/core/web/contracts/group-activity.ts";
import { atomsText, atomsValue, shortAddress, shortQty } from "@blast/core/web/format.ts";
import type { LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { CopyControl } from "#web/components/blast-ui/kit/CopyControl.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { callSocialApi } from "../social-api.ts";
import { createVisitStore, matchesRead, nextRead, reportVisit, visitOf, type NextRead, type Visit, type VisitReport } from "./map-visit.ts";
import styles from "./GroupVisits.module.css";

const actions = { trade_buy: "Bought", trade_sell: "Sold", transfer_in: "Received", transfer_out: "Sent", transfer_internal: "Between members" };
const warnings: Record<GroupActivity["gaps"][number], string> = {
  early_history: "Earlier history unavailable", receipts_lag: "Transfers catching up",
  market_lag: "Market catching up", presale_lag: "Presales catching up", window_limit: "More history available",
  receipt_coverage_missing: "Transfer history unavailable", checkpoint_history_missing: "Some history is missing",
  unclassified_movements: "Some movements have no verified sender or recipient",
};

function quantity(atoms: bigint, units: LinkedUnits) {
  const figure = atomsValue(atoms, units.decimals);
  if (figure === null) return atoms.toLocaleString("en-US") + " atoms";
  return shortQty(figure) + " " + units.symbol;
}

function utc(ms: string) {
  return new Date(Number(ms)).toISOString().replace("T", " ").replace("Z", " UTC");
}

function Proof({ event, units, groups }: Readonly<{ event: GroupEvent; units: LinkedUnits; groups: ReadonlyMap<string, number> }>) {
  const receipt = useExplorerUrl("tx", event.digest);
  const wallet = (address: string) => {
    const group = groups.get(address);
    return <span className={styles.wallet}>
      <a href={"/wallet/" + address} title={address}>{group ? "G" + group + " · " : ""}{shortAddress(address)}</a>
      <CopyControl value={address} aria-label={"Copy address " + shortAddress(address)} />
    </span>;
  };
  return <li>
    <div><strong>{actions[event.kind]}{"settlement" in event && event.settlement === "gross" && " · Gross"}</strong>
      <strong title={units.decimals === null ? event.coin_atoms : atomsText(event.coin_atoms, units.decimals)}>{quantity(BigInt(event.coin_atoms), units)}</strong>
    </div>
    <div><span>{"wallet" in event ? wallet(event.wallet) : <>{wallet(event.from)} → {wallet(event.to)}</>}</span>
      {receipt && <a href={receipt} target="_blank" rel="noreferrer">Receipt</a>}
    </div>
    <small>{utc(event.timestamp_ms)}</small>
  </li>;
}

export function VisitEvidence({ report, units }: Readonly<{ report: VisitReport; units: LinkedUnits }>) {
  const [limit, setLimit] = useState(10);
  return <>
    {report.gaps.length > 0 && <p role="status">{report.gaps.map(gap => warnings[gap]).join(" · ")}</p>}
    {report.events.length ? <>
      <p><strong>{report.count} {report.count === 1 ? "transaction" : "transactions"}</strong>{!report.complete && " · Partial history"}</p>
      <dl>{(Object.keys(actions) as GroupEvent["kind"][]).map(kind => report.totals[kind] > BigInt(0) && <div key={kind}>
        <dt>{actions[kind]}</dt><dd>{quantity(report.totals[kind], units)}</dd>
      </div>)}</dl>
      {report.gross && <small>Totals include gross trades. Wallet amounts may differ after fees.</small>}
      <small>G1, G2… are groups from your last visit. Transfers within this list count once.</small>
      <ul>{report.events.slice(0, limit).map(event => <Proof key={event.id} event={event} groups={report.groups} units={units} />)}</ul>
      {limit < report.events.length && <KitButton size="sm" onClick={() => setLimit(n => n + 10)}>Older receipts</KitButton>}
    </> : report.complete ? <p>No trades or direct transfers found in this period.</p> : <p>History is incomplete.</p>}
  </>;
}

type ReadProps = Readonly<{ coin: string; storageKey: string; units: LinkedUnits; previous: Visit; store: ReturnType<typeof createVisitStore>; saved: boolean | null }>;

function ActivityResult({ pending, last, report, units }: Readonly<{
  pending: boolean; last: GroupActivity | undefined; report: VisitReport; units: LinkedUnits;
}>) {
  if (pending) return <p><SkeletonLine label="Checking receipts" /></p>;
  if (last?.status === "behind") return <p>History is catching up. Your last visit is saved.</p>;
  if (!report.consistent || !last) return <p role="status">History unavailable. Your last visit is saved.</p>;
  return <VisitEvidence report={report} units={units} />;
}

function useVisitActivity({ coin, storageKey, previous, store }: ReadProps) {
  const { target } = store;
  const wallets = useMemo(() => previous.groups.flat(), [previous]);
  const read = useInfiniteQuery({
    queryKey: ["blast", "public", "group-activity", storageKey, previous, target.checkpoint],
    initialPageParam: { after_checkpoint: previous.checkpoint } as NextRead,
    queryFn: async ({ pageParam, signal }) => {
      const body = { ...pageParam, map_checkpoint: target.checkpoint, wallets };
      const path = "/api/social/coins/" + encodeURIComponent(coin) + "/group-activity";
      return unwrapApiResult(await callSocialApi({ getAccessToken: async () => null, signal }, path, { method: "POST", body },
        groupActivitySchema.refine(page => matchesRead(page, coin, body))));
    },
    getNextPageParam: nextRead,
    gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, retry: false,
  }, useAppQueryClient());
  const report = useMemo(() => reportVisit(read.data?.pages ?? [], previous, target), [read.data, previous, target]);
  const last = read.data?.pages.at(-1);
  const settled = !read.isError && !read.isFetching;
  useEffect(() => {
    if (report.complete && settled) store.save();
  }, [report.complete, settled, store]);
  return { read, report, last, settled, walletCount: wallets.length };
}

function SinceVisit(props: ReadProps) {
  const { previous, units, store, saved } = props;
  const [reset, setReset] = useState(false);
  const { read, report, last, settled, walletCount } = useVisitActivity(props);
  return <div className={styles.evidence}>
    <small>{walletCount} wallets from {previous.groups.length} previous {previous.groups.length === 1 ? "group" : "groups"} · Includes wallets that exited</small>
    <ActivityResult pending={read.isPending} last={last} report={report} units={units} />
    {read.isError && <p role="alert">Couldn’t load all activity. <KitButton size="sm" onClick={() => {
      if (read.isFetchNextPageError) void read.fetchNextPage();
      else void read.refetch();
    }}>Retry</KitButton></p>}
    {read.hasNextPage && report.consistent && !read.isError && <KitButton size="sm" loading={read.isFetching} loadingLabel="Loading more receipts"
      onClick={() => void read.fetchNextPage()}>Continue history</KitButton>}
    {report.gaps.length > 0 && !report.complete && !read.hasNextPage && settled && !reset && <>
      <small>Keep this visit to retry later. Starting from this map skips the missing history for future comparisons.</small>
      <KitButton variant="line" size="sm" onClick={() => { store.save(); setReset(true); }}>Start from this map</KitButton>
    </>}
    {reset && saved && <p role="status">Future comparisons will start from this map.</p>}
    {saved === false && <small>This device couldn’t save the update or another tab changed it.</small>}
  </div>;
}

function VisitStart({ storageKey, links, units }: Readonly<{ storageKey: string; links: CoinLinks; units: LinkedUnits }>) {
  const [store] = useState(() => createVisitStore(visitOf(links), {
    read: () => readBrowserStorage("local", storageKey),
    write: value => writeBrowserStorage("local", storageKey, value),
  }));
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, () => undefined);
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  if (snapshot?.baseline == null) return null;
  const { baseline, saved } = snapshot;
  const { target } = store;
  const ready = baseline && BigInt(target.checkpoint) > BigInt(baseline.checkpoint);
  return <section className={styles.visit} aria-label="Since your last visit">
    {ready && baseline ? <>
      <KitButton variant="line" size="sm" aria-expanded={open} onClick={() => { setStarted(true); setOpen(value => !value); }}>
        {open ? "Hide activity" : "Since your last visit"}
      </KitButton>
      <div hidden={!open}>{started && <SinceVisit coin={links.coin} storageKey={storageKey} previous={baseline} store={store} units={units} saved={saved} />}</div>
    </> : <small>{!baseline ? "Enable device storage to compare visits." : BigInt(target.checkpoint) < BigInt(baseline.checkpoint)
      ? "Map catching up to your last visit." : "Groups saved on this device. Check back for buys, sales and transfers."}</small>}
  </section>;
}

/** Mount only for visible, verified maps. Freeze the visit while the background map refreshes. */
export function GroupVisits({ links, expected, units }: Readonly<{ links: CoinLinks; expected: ExpectedDeployment; units: LinkedUnits }>) {
  const key = ["blast.map-visit.v1", expected.network, expected.deployment, links.coin].join("/");
  return <VisitStart key={key} storageKey={key} links={links} units={units} />;
}
