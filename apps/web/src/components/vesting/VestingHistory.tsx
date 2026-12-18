"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { vestingPath, type VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { walletVestingHistorySchema } from "@blast/core/modules/vesting/responses.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { HistorySkeleton } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";
import { ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import rowStyles from "#web/components/blast-ui/blocks/profile/HistoryRow.module.css";
import listStyles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { historyDate, historyLine } from "./vesting-history.ts";

/** The signer's vesting events, newest first, a page at a time. */
export function useVestingHistory(wallet: string) {
  const viewer = useSocialViewer();
  return useInfiniteQuery({
    queryKey: ["blast", "me", "vesting", "history", wallet],
    enabled: viewer.signedIn && !viewer.sessionPending,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const body = unwrapApiResult(await callSocialApi(
        { getAccessToken: viewer.getAccessToken ?? (async () => null), signal },
        "/api/social/me/vesting/history" + (pageParam ? "?cursor=" + encodeURIComponent(pageParam) : ""),
        { method: "GET" },
        walletVestingHistorySchema,
      ));
      if (body.wallet !== wallet) throw new Error("Schedule wallet changed");
      return body;
    },
    getNextPageParam: (last) => last.next,
    staleTime: 30_000,
  }, useAppQueryClient());
}

function Explorer({ digest }: Readonly<{ digest: string }>) {
  const { explorer } = useDevicePrefs();
  const url = useExplorerUrl("tx", digest);
  if (!url) return <span className={rowStyles.explorer} />;
  return <a aria-label={`View transaction on ${EXPLORER_NAMES[explorer]}`} className={rowStyles.explorer} href={url} rel="noopener noreferrer" target="_blank"><ExternalIcon /></a>;
}

function HistoryItem({ event, wallet, nowMs, hidden }: Readonly<{ event: VestingHistoryEvent; wallet: string; nowMs: number; hidden: boolean }>) {
  const words = historyLine(event, wallet, hidden);
  const time = new Date(Number(event.timestamp_ms));
  return <li className={rowStyles.row}>
    <Tile decorative loading="lazy" size="sm" symbol={words.symbol} src={event.coin_icon_url ?? undefined} toneKey={event.coin_type} />
    <span className={rowStyles.what}>
      <span className={rowStyles.title}>
        <b><IntentLink aria-label={`${words.symbol} vesting schedule`} href={vestingPath(event.schedule_id)}>{words.symbol}</IntentLink></b>
        <span className={rowStyles.side} data-tone={words.tone ?? undefined}>{words.side}</span>
      </span>
      <small>
        <time dateTime={time.toISOString()} title={time.toISOString().slice(0, 16).replace("T", " ") + " UTC"}>{historyDate(time, nowMs)}</time>
        {words.peer ? <> · {words.peer}</> : null}
      </small>
    </span>
    <span className={rowStyles.amount}>
      <b>{words.lead}</b>
      {words.line ? <small>{words.line}</small> : null}
    </span>
    <Explorer digest={event.digest} />
  </li>;
}

/** The History tab: every claim and every schedule created, canceled or closed, newest first. */
export function VestingHistory({ wallet, hidden }: Readonly<{ wallet: string; hidden: boolean }>) {
  const history = useVestingHistory(wallet);
  const [nowMs] = useState(Date.now);
  if (!history.data && history.isError) return <ClaimsLoadError title="Vesting history unavailable" retry={() => void history.refetch()} />;
  if (!history.data) return <HistorySkeleton label="Reading vesting history" count={6} />;
  const events = history.data.pages.flatMap((page) => page.events);
  if (!events.length) return <EmptyState title={`${shortAddress(wallet)} has no vesting claims or schedule changes`} />;
  return <>
    <ul className={listStyles.historyList}>
      {events.map((event) => <HistoryItem key={event.event_id} event={event} wallet={wallet} nowMs={nowMs} hidden={hidden} />)}
    </ul>
    {history.isFetchNextPageError ? <ProfileListEnd>
      <DiagnosticText message={publicErrorMessage(history.error, "More vesting history unavailable.")} />
    </ProfileListEnd> : null}
    {history.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
  </>;
}
