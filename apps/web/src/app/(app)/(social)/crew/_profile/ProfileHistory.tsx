"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { HistoryRow } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { downloadBlob } from "#web/lib/download-blob.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { linkedWalletScope } from "#web/components/social/queries.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { historyCsv, historyPage } from "#web/components/social/profile/history.ts";
import { useAmountsHidden } from "#web/components/social/profile/use-profile-data.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const noToken = async () => null;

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
    <KitButton disabled={running} onClick={() => void save()} className={toolbar.action} size="sm" variant="line">
      {running ? "Preparing CSV…" : "Export CSV"}
    </KitButton>
  </ProfileListEnd>;
}

export function ProfileHistory({ nowMs }: Readonly<{ nowMs: number }>) {
  const { account, status, refresh, message } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn } = useSocialViewer();
  const scope = linkedWalletScope(account?.wallets);
  if (hidden) return <ProfileListNote>Show balances to see history.</ProfileListNote>;
  if (signedIn && status === "loading") return <ProfileListNote>Reading wallets…</ProfileListNote>;
  if (signedIn && status === "error") return <ProfileListEnd><DiagnosticText message={message ?? diagnosticMessage("Wallets unavailable.")} /> <KitButton size="sm" onClick={refresh}>Retry</KitButton></ProfileListEnd>;
  if (!signedIn || status !== "ready" || !scope) return <ProfileListNote>Connect a wallet to see history.</ProfileListNote>;
  return <WalletHistory nowMs={nowMs} key={scope} scope={scope} />;
}

function WalletHistory({ scope, nowMs }: Readonly<{ scope: string; nowMs: number }>) {
  const now = useNow(nowMs, 30_000);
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
    <ul className={styles.historyList}>{events.map((event) => <HistoryRow nowMs={now} key={event.id} event={event} />)}</ul>
    {failure}
    {history.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
  </>;
}
