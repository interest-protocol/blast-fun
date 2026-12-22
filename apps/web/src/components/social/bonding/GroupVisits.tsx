"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { groupActivitySchema, type GroupActivity, type GroupEvent } from "@blast/core/web/contracts/group-activity.ts";
import { atomsText, atomsValue, countWords, shortQty } from "@blast/core/web/format.ts";
import type { LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { holderAddress } from "#web/components/blast-ui/blocks/coin/holder-address.ts";
import { activityTime } from "#web/components/blast-ui/blocks/profile/activity-time.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useEndReached } from "#web/lib/use-end-reached.ts";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTrigger } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { CopyControl } from "#web/components/blast-ui/kit/CopyControl.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { callSocialApi } from "../social-api.ts";
import { createVisitStore, dayOf, matchesRead, nextRead, reportVisit, visitOf, type NextRead, type Visit, type VisitReport } from "./map-visit.ts";
import styles from "./GroupVisits.module.css";

const actions = { trade_buy: "Bought", trade_sell: "Sold", transfer_in: "Received", transfer_out: "Sent", transfer_internal: "Sent within the group" };

function quantity(atoms: bigint, units: LinkedUnits) {
  const figure = atomsValue(atoms, units.decimals);
  if (figure === null) return atoms.toLocaleString("en-US") + " atoms";
  return shortQty(figure) + " " + units.symbol;
}

function Proof({ event, units, now }: Readonly<{
  event: GroupEvent; units: LinkedUnits; now: number;
}>) {
  const receipt = useExplorerUrl("tx", event.digest);
  const date = new Date(Number(event.timestamp_ms));
  const wallet = (address: string) => {
    return <span className={styles.wallet}>
      <a href={"/wallet/" + address} title={address}>{holderAddress(address)}</a>
      <CopyControl value={address} aria-label={"Copy address " + holderAddress(address)} />
    </span>;
  };
  return <li>
    <div className={styles.trade}>
      <strong data-kind={event.kind}>{actions[event.kind]}</strong>
      <strong title={units.decimals === null ? event.coin_atoms : atomsText(event.coin_atoms, units.decimals)}>{quantity(BigInt(event.coin_atoms), units)}</strong>
      {"settlement" in event && event.settlement === "gross" && <span className={styles.note}>Gross</span>}
      <time dateTime={date.toISOString()}>{activityTime(date, now)}</time>
      {receipt && <IconButtonLink href={receipt} target="_blank" rel="noreferrer" aria-label="View transaction" title="View transaction"><ExternalIcon /></IconButtonLink>}
    </div>
    <div className={styles.route}>{"wallet" in event ? wallet(event.wallet) : <>{wallet(event.from)} → {wallet(event.to)}</>}</div>
  </li>;
}

export function VisitEvidence({ report, units, about = false }: Readonly<{
  report: VisitReport; units: LinkedUnits;
  /** The read covers about the period asked for, and nothing in it shows that it reached the start. */
  about?: boolean;
}>) {
  const [limit, setLimit] = useState(20);
  const [opened] = useState(Date.now);
  const now = useBoundaryClock(ms => ms + 60_000, opened);
  const more = limit < report.events.length;
  const end = useEndReached(more ? () => setLimit(n => n + 20) : null, limit, 200, "[data-visit-scroll]");
  return <>
    {about && report.events.length > 0 && <span className={styles.note}>The first hours may be missing</span>}
    {[...report.participants].map(([kind, wallets]) => <p className={styles.headline} key={kind}>
      {countWords(wallets.size, "wallet", "wallets")} <strong data-kind={kind}>{actions[kind].toLowerCase()}</strong>{" "}
      <strong>{quantity(report.totals[kind], units)}</strong>
    </p>)}
    {report.gross && <span className={styles.note}>Gross trades are shown before fees.</span>}
    {report.events.length ? <>
      <ul>{report.events.slice(0, limit).map(event => <Proof key={event.id} event={event} units={units} now={now} />)}</ul>
      {more && <div ref={end} className={styles.end} aria-hidden="true" />}
    </> : report.complete && <p className={styles.empty}>{about ? "No changes in about a day" : "No changes"}</p>}
  </>;
}

type ReadProps = Readonly<{
  coin: string; storageKey: string; previous: Visit; target: Visit;
  /** Events before this time are left out. */
  since?: number;
}>;
type VisitProps = ReadProps & Readonly<{
  /** The time of the map this report ends at. */
  until: number; links: CoinLinks; units: LinkedUnits; store: ReturnType<typeof createVisitStore>; saved: boolean | null;
}>;

function ActivityResult({ pending, last, report, units, about }: Readonly<{
  pending: boolean; last: GroupActivity | undefined; report: VisitReport; units: LinkedUnits; about?: boolean;
}>) {
  if (pending) return <p><SkeletonLine label="Checking receipts" /></p>;
  if (last?.status === "behind") return <p>History is catching up.</p>;
  if (!report.consistent || !last) return <p role="status">History unavailable.</p>;
  return <VisitEvidence report={report} units={units} about={about} />;
}

/** `reading`: the reader has this report open, so its later pages load. */
function useGroupActivity({ coin, storageKey, previous, target, since }: ReadProps, reading: boolean) {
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
    gcTime: 300_000, staleTime: Infinity, refetchOnWindowFocus: false, retry: false,
  }, useAppQueryClient());
  const report = useMemo(() => reportVisit(read.data?.pages ?? [], previous, target, since), [read.data, previous, target, since]);
  const last = read.data?.pages.at(-1);
  const settled = !read.isError && !read.isFetching;
  const { hasNextPage, fetchNextPage } = read;
  useEffect(() => {
    if (!reading || !settled || !hasNextPage || !report.consistent) return;
    const timer = setTimeout(() => void fetchNextPage({ cancelRefetch: false }), 350);
    return () => clearTimeout(timer);
  }, [reading, settled, hasNextPage, report, fetchNextPage]);
  return { read, report, last, settled };
}
type Activity = ReturnType<typeof useGroupActivity>;

function VisitRecovery({ saved, store }: Pick<VisitProps, "saved" | "store">) {
  if (saved === true) return <p role="status">Your next comparison starts here.</p>;
  if (saved === false) return null;
  return <details>
    <summary>Skip missing activity</summary>
    <p>Future comparisons will skip this visit’s missing activity.</p>
    <KitButton size="sm" onClick={store.save}>Compare from now on</KitButton>
  </details>;
}

function ReadProgress({ read, report, last, settled }: Activity) {
  if (read.hasNextPage && report.consistent && !read.isError)
    return <span className={styles.note}>Totals so far <SkeletonLine label="Loading activity" /></span>;
  if (settled && !read.hasNextPage && !report.complete && report.consistent && last)
    return <span role="status" className={styles.note}>Some activity is unavailable</span>;
  return null;
}

const STALE_MS = 15 * 60_000;

/** When the map a report ends at is old. A newer map never moves the end of a report already read. Mounted only while the dialog is open. */
function Until({ at }: Readonly<{ at: number }>) {
  const [opened] = useState(Date.now);
  return opened - at < STALE_MS ? null : <p className={styles.note}>Up to {activityTime(new Date(at), opened)}, when this map was read</p>;
}

function ActivityEvidence({ units, until, activity, about, children }: Pick<VisitProps, "units" | "until"> & Readonly<{ activity: Activity; about?: boolean; children?: ReactNode }>) {
  const { read, report, last } = activity;
  return <div data-visit-scroll="" className={styles.evidence}>
    <Until at={until} />
    <ReadProgress {...activity} />
    {(!read.isError || last) && <ActivityResult pending={read.isPending || (read.isRefetching && !report.events.length)} last={last} report={report} units={units} about={about} />}
    {read.isError && <p role="alert">Couldn’t load all activity. <KitButton size="sm" onClick={() => {
      if (read.isFetchNextPageError) void read.fetchNextPage();
      else void read.refetch();
    }}>Retry</KitButton></p>}
    {children}
  </div>;
}

function SinceVisit({ units, until, saved, store, activity }: Pick<VisitProps, "units" | "until" | "saved" | "store"> & { activity: Activity }) {
  const { read, report, last, settled } = activity;
  const missing = settled && !read.hasNextPage && !report.complete &&
    (report.consistent || last?.status === "unavailable") && report.gaps.some(gap => !gap.endsWith("_lag"));
  return <ActivityEvidence units={units} until={until} activity={activity}>
    {missing && <VisitRecovery saved={saved} store={store} />}
    {saved === false && <span className={styles.note}>Couldn’t save this visit on this device.</span>}
  </ActivityEvidence>;
}

/** What today's groups did in 24 hours. Read when opened, so a first visit has something to compare too. */
function LastDay({ links, units, storageKey }: Pick<VisitProps, "links" | "units" | "storageKey">) {
  const [{ exact, until, ...period }] = useState(() => ({ ...dayOf(links), target: visitOf(links), until: links.timestampMs }));
  const activity = useGroupActivity({ coin: links.coin, storageKey, ...period }, true);
  return <ActivityEvidence units={units} until={until} activity={activity} about={!exact && !activity.report.reached && !activity.read.hasNextPage} />;
}

const DAY = "Last 24 hours";
const PERIODS = [{ value: "visit", label: "Since last visit" }, { value: "day", label: DAY }] as const;

function ActivityDialog({ label, name, pending = false, open, onOpenChange, children }: Readonly<{
  label: ReactNode; name?: string; pending?: boolean; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
}>) {
  return <section className={styles.visit} aria-label="Group activity">
    <KitDialog open={open} onOpenChange={onOpenChange}>
      <KitDialogTrigger disabled={pending} render={<KitButton variant="line" size="xl" block aria-label={name} />}>{label}</KitDialogTrigger>
      <KitDialogPopup wide solid>
        <KitDialogHeader title="What linked groups did" />
        {children}
      </KitDialogPopup>
    </KitDialog>
  </section>;
}

function FirstVisit(props: Pick<VisitProps, "links" | "units" | "storageKey">) {
  const [open, setOpen] = useState(false);
  return <ActivityDialog label={DAY} name="Group activity, last 24 hours" open={open} onOpenChange={setOpen}>
    <p className={styles.period}>{DAY}</p>
    <LastDay {...props} />
  </ActivityDialog>;
}

function VisitStart({ storageKey, links, units }: Readonly<{ storageKey: string; links: CoinLinks; units: LinkedUnits }>) {
  const [{ store, until }] = useState(() => ({ until: links.timestampMs, store: createVisitStore(visitOf(links), {
    read: () => readBrowserStorage("local", storageKey),
    write: value => writeBrowserStorage("local", storageKey, value),
  }) }));
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, () => undefined);
  if (!snapshot) return null;
  const { baseline, saved } = snapshot;
  const { target } = store;
  if (!baseline || BigInt(target.checkpoint) <= BigInt(baseline.checkpoint))
    return links.clusters.length ? <FirstVisit links={links} units={units} storageKey={storageKey} /> : null;
  return <VisitButton coin={links.coin} links={links} storageKey={storageKey} previous={baseline} target={target} until={until} store={store} units={units} saved={saved} />;
}

function VisitButton(props: VisitProps) {
  const { links, units, storageKey, store } = props;
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<"visit" | "day">("visit");
  const reading = open && period === "visit";
  const activity = useGroupActivity(props, reading);
  const { read, report, settled } = activity;
  useEffect(() => {
    // Peeking at the first page, or reading the last day instead, must never clear unread activity.
    if (report.complete && settled && (reading || !report.events.length)) store.save();
  }, [report.complete, report.events.length, settled, reading, store]);
  const quiet = settled && report.complete && !report.events.length && props.saved !== false && links.clusters.length > 0;
  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) setPeriod(quiet ? "day" : "visit");
    // The preview may have reached the indexer before it covered this visit.
    if (next && settled && !report.complete && !read.hasNextPage) void read.refetch();
  }
  return <ActivityDialog open={open} onOpenChange={changeOpen} pending={read.isPending}
    name={quiet ? "Group activity, last 24 hours. No changes since your last visit" : "Since your last visit"}
    label={read.isPending ? <SkeletonLine label="Checking activity" /> : quiet ? DAY : "Since last visit"}>
    {links.clusters.length > 0 && <Seg aria-label="Period" className={styles.period} value={period} onValueChange={setPeriod} items={PERIODS} />}
    {period === "day" ? <LastDay links={links} units={units} storageKey={storageKey} />
      : <SinceVisit activity={activity} units={units} until={props.until} store={store} saved={props.saved} />}
  </ActivityDialog>;
}

/** Mount only for visible, verified maps. Freeze the visit while the background map refreshes. */
export function GroupVisits({ links, expected, units }: Readonly<{ links: CoinLinks; expected: ExpectedDeployment; units: LinkedUnits }>) {
  const key = ["blast.map-visit.v1", expected.network, expected.deployment, links.coin].join("/");
  return <VisitStart key={key} storageKey={key} links={links} units={units} />;
}
