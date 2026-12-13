"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { downloadBlob } from "#web/lib/download-blob.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { historyCsv, historyPage } from "./history";
import { useAmountsHidden } from "./use-profile-data";
import styles from "./Profile.module.css";

const labels = { trade_buy: "Bought", trade_sell: "Sold", presale_claim: "Claimed", presale_commit: "Committed" };
const noToken = async () => null;

function eventUsd(event: HistoryEvent) {
  if (event.kind === "presale_claim") return null;
  const amount = exactDecimal(event.usd_value);
  if (!amount) return "USD unavailable";
  const value = fixedExact(amount, 2);
  return value === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(value);
}

function EventRow({ event }: Readonly<{ event: HistoryEvent }>) {
  const time = new Date(Number(event.timestamp_ms));
  return <li className={styles.historyRow}>
    <span><b>{labels[event.kind]} {event.symbol}</b>
      <small><time dateTime={time.toISOString()}>{time.toISOString().slice(0, 16).replace("T", " ")} UTC</time> · {shortAddress(event.wallet)}</small>
    </span>
    <span>{eventUsd(event)}<small>{event.venue}</small></span>
  </li>;
}

function ExportHistory() {
  const capture = useCaptureViewerScope();
  const controller = useRef<AbortController | null>(null);
  const { getAccessToken = noToken } = useSocialViewer();
  const [status, setStatus] = useState<"ready" | "running" | "failed">("ready");
  useEffect(() => () => controller.current?.abort(), []);
  async function save() {
    if (controller.current) return;
    const current = capture();
    const job = new AbortController();
    controller.current = job;
    const active = () => current() && !job.signal.aborted;
    setStatus("running");
    try {
      const file = await historyCsv((cursor) => historyPage({ getAccessToken, signal: job.signal }, cursor), active);
      if (active()) {
        downloadBlob(file, "blast-trades-and-presales.csv");
        setStatus("ready");
      }
    } catch {
      if (active()) setStatus("failed");
    }
    controller.current = null;
  }
  return <ProfileListEnd>
    {status === "failed" ? <span role="alert">Export failed. Try again.</span> : null}
    <KitButton disabled={status === "running"} onClick={() => void save()} size="sm" variant="line">
      {status === "running" ? "Preparing CSV…" : "Export CSV"}
    </KitButton>
  </ProfileListEnd>;
}

export function ProfileHistory() {
  const { account, status } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn, getAccessToken = noToken } = useSocialViewer();
  const scope = account?.wallets.map((wallet) => wallet.address).sort().join(",") ?? "";
  const enabled = signedIn && !hidden && status === "ready" && Boolean(scope);
  const history = useInfiniteQuery({
    queryKey: queryKeys.me.accountHistory(scope),
    queryFn: ({ pageParam, signal }) => historyPage({ getAccessToken, signal }, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    staleTime: 60_000, enabled,
  }, useAppQueryClient());
  if (hidden) return <ProfileListNote>Show balances to see history.</ProfileListNote>;
  if (signedIn && status === "loading") return <ProfileListNote>Reading wallets…</ProfileListNote>;
  if (!enabled) return <ProfileListNote>Connect a wallet to see history.</ProfileListNote>;
  if (history.isError) return <ProfileListEnd>History unavailable. <KitButton size="sm" onClick={() => void history.refetch()}>Retry</KitButton></ProfileListEnd>;
  if (!history.data) return <ProfileListNote>Reading history…</ProfileListNote>;
  const events = history.data.pages.flatMap((page) => page.events);
  return <>
    <ProfileListNote>Blast trades and presales · All linked wallets. Transfers and other rewards are excluded.</ProfileListNote>
    {events.length ? <ExportHistory key={scope} /> : <ProfileListNote>No indexed activity yet.</ProfileListNote>}
    <ul className={styles.historyList}>{events.map((event) => <EventRow key={event.id} event={event} />)}</ul>
    {history.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
  </>;
}
