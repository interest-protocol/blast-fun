"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { HistoryRow, HistorySkeleton } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HistoryIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { downloadBlob } from "#web/lib/download-blob.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { linkedWalletScope } from "#web/components/social/queries.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { historyCsv, historyPage } from "#web/components/social/profile/history.ts";
import { useAmountsHidden, useWalletPnl } from "#web/components/social/profile/use-profile-data.ts";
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
  return <>
    {failure ? <span role="alert"><DiagnosticText message={failure} /></span> : null}
    <KitButton disabled={running} onClick={() => void save()} className={toolbar.action} size="sm" variant="line">
      {running ? "Preparing CSV…" : "Export CSV"}
    </KitButton>
  </>;
}

/** Coin marks from the lifetime record the profile already read: no extra request per row. */
function useCoinIcons(address?: string) {
  const pnl = useWalletPnl(address);
  return useMemo(() => new Map(pnl.status === "ready" ? pnl.value.assets.map(asset => [asset.coin_type, asset.icon_url] as const) : []), [pnl]);
}

/** History opens on the activity itself: the title with Export CSV beside it, then every row. */
export function ProfileHistory({ nowMs, address }: Readonly<{ nowMs: number; address?: string }>) {
  return <>
    <PageHeader title="History" actions={<HistoryExport />} />
    <HistoryBody nowMs={nowMs} address={address} />
  </>;
}

/** Export waits for a ready account, like the list it saves. */
function HistoryExport() {
  const { status } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn } = useSocialViewer();
  if (!signedIn || hidden) return null;
  // While the account reads, the button holds its place (disabled) so the title row never changes when it lands.
  if (status === "loading") return <KitButton disabled className={toolbar.action} size="sm" variant="line">Export CSV</KitButton>;
  return status === "ready" ? <ExportHistory /> : null;
}

function HistoryBody({ nowMs, address }: Readonly<{ nowMs: number; address?: string }>) {
  const { account, status, refresh, message } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn } = useSocialViewer();
  const scope = linkedWalletScope(account?.wallets);
  if (hidden) return <ProfileListNote>Show balances to see history.</ProfileListNote>;
  if (signedIn && status === "loading") return <HistorySkeleton label="Reading wallets" />;
  if (signedIn && status === "error") return <ProfileListEnd><DiagnosticText message={message ?? diagnosticMessage("Wallets unavailable.")} /> <KitButton size="sm" onClick={refresh}>Retry</KitButton></ProfileListEnd>;
  if (!signedIn || status !== "ready" || !scope) return <ProfileListNote>Connect a wallet to see history.</ProfileListNote>;
  return <WalletHistory nowMs={nowMs} key={scope} scope={scope} address={address} />;
}

function WalletHistory({ scope, nowMs, address }: Readonly<{ scope: string; nowMs: number; address?: string }>) {
  const now = useNow(nowMs, 30_000);
  const icons = useCoinIcons(address);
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
  if (!history.data) return <HistorySkeleton />;
  const events = history.data.pages.flatMap((page) => page.events);
  if (!events.length) return <EmptyState icon={<HistoryIcon />} title="No activity yet">Your trades, presales and rewards appear here.</EmptyState>;
  return <>
    <ul className={styles.historyList}>{events.map((event) => <HistoryRow nowMs={now} key={event.id} event={event} icon={icons.get(event.coin_type)} />)}</ul>
    {failure}
    {history.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
    <ProfileListNote>All linked wallets.
      {history.data.pages[0]?.transfers_through ? " Some transfers may be missing; coverage varies by coin." : " Transfer history unavailable."}
    </ProfileListNote>
  </>;
}
