"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { atomsGrouped } from "@blast/core/web/format.ts";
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

const labels = { trade_buy: "Bought", trade_sell: "Sold", presale_claim: "Claimed", presale_commit: "Committed", transfer_in: "Received", transfer_out: "Sent", reward_paid: "Reward paid" };
const noToken = async () => null;

function quantityOf(event: HistoryEvent) {
  const tokens = event.coin_atoms && event.coin_atoms !== "0"
    ? (event.decimals === null ? event.coin_atoms + " atoms" : atomsGrouped(event.coin_atoms, event.decimals)) + " " + event.symbol : null;
  const quote = event.kind === "reward_paid" ? event.quote_atoms : event.refund_atoms;
  if (!quote || quote === "0") return tokens;
  const amount = event.quote_decimals == null ? quote + " atoms" : atomsGrouped(quote, event.quote_decimals);
  const unit = event.quote_symbol || event.quote_type?.split("::").at(-1);
  const payment = <>{event.kind === "presale_claim" ? "Refund " : ""}{amount} {unit}</>;
  return tokens ? <>{tokens}<small>+ {payment}</small></> : payment;
}

function eventUsd(event: HistoryEvent) {
  if (event.kind === "transfer_in" || event.kind === "transfer_out" || event.kind === "reward_paid" || event.kind === "presale_claim") {
    return quantityOf(event);
  }
  const amount = exactDecimal(event.usd_value);
  if (!amount) return "USD unavailable";
  const value = fixedExact(amount, 2);
  return value === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(value);
}

function EventRow({ event }: Readonly<{ event: HistoryEvent }>) {
  const time = new Date(Number(event.timestamp_ms));
  const detail = event.counterparty ? <CopyAddress inline
    label={event.kind === "transfer_in" ? "From" : "To"} copyLabel="Copy counterparty address" value={event.counterparty} />
    : event.settlement === "gross" ? "Gross · " + (event.venue ?? "Trade") : event.venue;
  return <li className={styles.historyRow}>
    <b>{labels[event.kind]} {event.symbol}</b>
    <span>{eventUsd(event)}</span>
    <small><time dateTime={time.toISOString()}>{time.toISOString().slice(0, 16).replace("T", " ")} UTC</time> <CopyAddress inline label="Wallet" copyLabel="Copy wallet address" value={event.wallet} /></small>
    {detail ? <small>{detail}</small> : null}
  </li>;
}

async function downloadHistory(client: Parameters<typeof historyPage>[0], active: () => boolean) {
  try {
    const file = await historyCsv((cursor) => historyPage(client, cursor), active);
    if (active()) downloadBlob(file, "blast-history.csv");
    return null;
  } catch (error) {
    return publicErrorMessage(error, "Export failed. Try again.");
  }
}

function ExportHistory() {
  const capture = useCaptureViewerScope();
  const controller = useRef<AbortController | null>(null);
  const { getAccessToken = noToken } = useSocialViewer();
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function save() {
    if (controller.current) return;
    const current = capture();
    const job = new AbortController();
    controller.current = job;
    const active = () => current() && !job.signal.aborted;
    setFailure(null);
    setRunning(true);
    const message = await downloadHistory({ getAccessToken, signal: job.signal }, active);
    controller.current = null;
    if (active()) {
      setFailure(message);
      setRunning(false);
    }
  }
  return <ProfileListEnd>
    {failure ? <span role="alert"><DiagnosticText message={failure} /></span> : null}
    <KitButton disabled={running} onClick={() => void save()} size="sm" variant="line">
      {running ? "Preparing CSV…" : "Export CSV"}
    </KitButton>
  </ProfileListEnd>;
}

export function ProfileHistory() {
  const { account, status, refresh, message } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn } = useSocialViewer();
  const scope = account?.wallets.map((wallet) => wallet.address).sort().join(",") ?? "";
  if (hidden) return <ProfileListNote>Show balances to see history.</ProfileListNote>;
  if (signedIn && status === "loading") return <ProfileListNote>Reading wallets…</ProfileListNote>;
  if (signedIn && status === "error") return <ProfileListEnd><DiagnosticText message={message ?? diagnosticMessage("Wallets unavailable.")} /> <KitButton size="sm" onClick={refresh}>Retry</KitButton></ProfileListEnd>;
  if (!signedIn || status !== "ready" || !scope) return <ProfileListNote>Connect a wallet to see history.</ProfileListNote>;
  return <WalletHistory key={scope} scope={scope} />;
}

function WalletHistory({ scope }: Readonly<{ scope: string }>) {
  const { getAccessToken = noToken } = useSocialViewer();
  const history = useInfiniteQuery({
    queryKey: queryKeys.me.accountHistory(scope),
    queryFn: ({ pageParam, signal }) => historyPage({ getAccessToken, signal }, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    staleTime: 60_000,
  }, useAppQueryClient());
  const failure = history.isError ? <ProfileListEnd>
    <DiagnosticText message={publicErrorMessage(history.error, "History unavailable.")} />
    {!history.isFetchNextPageError || !history.hasNextPage
      ? <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.refetch()}>Retry</KitButton> : null}
  </ProfileListEnd> : null;
  if (!history.data && failure) return failure;
  if (!history.data) return <ProfileListNote>Reading history…</ProfileListNote>;
  const events = history.data.pages.flatMap((page) => page.events);
  return <>
    <ProfileListNote>All linked wallets · Trades, presales and rewards.
      {history.data.pages[0]?.transfers_through ? " Some transfers may be missing. Coverage varies by coin." : " Transfer history unavailable."}
    </ProfileListNote>
    {events.length ? <ExportHistory /> : <ProfileListNote>No indexed activity yet.</ProfileListNote>}
    <ul className={styles.historyList}>{events.map((event) => <EventRow key={event.id} event={event} />)}</ul>
    {failure}
    {history.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
  </>;
}
