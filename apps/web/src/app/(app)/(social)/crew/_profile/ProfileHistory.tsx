"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { HistoryRow } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";
import { ListFrame } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { HISTORY_COLUMNS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { DataList, MissingRows, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HistoryScreen } from "#web/components/social/history/HistoryScreen.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { downloadBlob } from "#web/lib/download-blob.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SignInLink, useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { linkedWalletScope } from "#web/components/social/queries.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { historyCsv, historyPage } from "#web/components/social/profile/history.ts";
import { useAmountsHidden, useWalletPnl } from "#web/components/social/profile/use-profile-data.ts";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { readAgain, readsOn } from "#web/components/blast-ui/reads-on.ts";
import { AMOUNTS_HIDDEN } from "./ProfileTrades.tsx";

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
    <KitButton loading={running} loadingLabel="Preparing CSV" onClick={() => void save()} className={toolbar.action} size="sm" variant="line">
      Export CSV
    </KitButton>
  </>;
}

/** Coin marks from the lifetime record the profile already read: no extra request per row. */
function useCoinIcons(address?: string) {
  const pnl = useWalletPnl(address);
  return useMemo(() => new Map(pnl.status === "ready" ? pnl.value.assets.map(asset => [asset.coin_type, asset.icon_url] as const) : []), [pnl]);
}

export function ProfileHistory({ address, initialTab }: Readonly<{ address?: string; initialTab?: "coins" | "transactions" }>) {
  return <HistoryScreen initialTab={initialTab} exportAction={<HistoryExport />} transactions={<HistoryBody address={address} />} />;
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

function TransactionsFrame({ empty }: Readonly<{ empty?: ReactNode }>) {
  return <ListFrame action columns={HISTORY_COLUMNS.transactions} empty={empty} label="Transactions" />;
}

function HistoryBody({ address }: Readonly<{ address?: string }>) {
  const { account, status, refresh, message } = useSocialAccount();
  const hidden = useAmountsHidden();
  const { signedIn } = useSocialViewer();
  const scope = linkedWalletScope(account?.wallets);
  if (!signedIn) return <TransactionsFrame empty={<EmptyState title="Sign in to see your transactions" action={<SignInLink />} />} />;
  if (hidden) return <TransactionsFrame empty={AMOUNTS_HIDDEN} />;
  if (status === "loading") return <TransactionsFrame />;
  if (status === "error") return <TransactionsFrame empty={<ActivityError title="Wallets couldn’t load" retry={refresh}>
    <DiagnosticText message={message ?? diagnosticMessage("Something went wrong on our side.")} /></ActivityError>} />;
  if (status !== "ready" || !scope) return <TransactionsFrame empty={<EmptyState title="Connect a wallet to see transactions" />} />;
  return <WalletHistory key={scope} scope={scope} address={address} />;
}

function WalletHistory({ scope, address }: Readonly<{ scope: string; address?: string }>) {
  const now = useChartClock(30_000, true);
  const icons = useCoinIcons(address);
  const { getAccessToken = noToken } = useSocialViewer();
  const { field, matches, searching, clear } = useListSearch("profile:history:transactions", "Transactions");
  const history = useInfiniteQuery({
    queryKey: queryKeys.me.accountHistory(scope),
    queryFn: ({ pageParam, signal }) => historyPage({ getAccessToken, signal }, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    staleTime: 60_000,
  }, useAppQueryClient());
  const events = history.data?.pages.flatMap((page) => page.events) ?? [];
  const shown = events.filter(event => matches(event.symbol, event.coin_type));
  const pending = history.isPending || now === null || (!events.length && readsOn(history));
  // A page that failed at the end has its own retry there.
  const stale = history.isError && !history.isFetchNextPageError && events.length > 0;
  let empty = <EmptyActivity title="No activity yet" />;
  if (searching && events.length) empty = <NoMatches what="transactions" onClear={clear} />;
  else if (history.isError) empty = <ActivityError title="Transactions couldn’t load" retry={history.hasNextPage ? undefined : () => readAgain(history)}>
    <DiagnosticText message={publicErrorMessage(history.error, "Something went wrong on our side.")} /></ActivityError>;
  return <DataList action columns={HISTORY_COLUMNS.transactions} empty={empty} items={shown} itemKey={event => event.id} label="Transactions" pending={pending}
    row={event => <HistoryRow event={event} icon={icons.get(event.coin_type)} nowMs={now ?? 0} />}
    search={field(!pending)}
    end={stale || history.hasNextPage ? <>
      {stale ? <MissingRows text="New transactions couldn’t load." retry={() => readAgain(history)} /> : null}
      {history.hasNextPage ? <MoreRows query={history} /> : null}
    </> : undefined}
    virtual />;
}
