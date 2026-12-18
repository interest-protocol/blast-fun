"use client";

import { useState } from "react";
import { vestingPath, type VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { historyDate, historyLine } from "#web/lib/vesting/history-copy.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { DiagnosticText } from "../../DiagnosticText.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { ExternalIcon } from "../../Icons.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { ClaimsLoadError } from "./ClaimsLoadError.tsx";
import { HistorySkeleton } from "./HistoryRow.tsx";
import { ProfileListEnd } from "./ProfileBoard.tsx";
import rowStyles from "./HistoryRow.module.css";
import listStyles from "./Profile.module.css";

/** What the History list shows: events once read (null before), and whether more can load. */
export type VestingHistoryView = Readonly<{
  events: readonly VestingHistoryEvent[] | null;
  failed: boolean;
  retry: () => void;
  more: Readonly<{ loading: boolean; failed: boolean; message?: string | null; load: () => void }> | null;
}>;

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

/**
 * Vesting History: every claim and every schedule created, canceled or closed, newest first,
 * each with its coin, figures, date and transaction. Show more reads the next page.
 */
export function VestingHistoryList({ view, wallet, hidden = false, nowMs }: Readonly<{
  view: VestingHistoryView;
  wallet: string;
  hidden?: boolean;
  /** Fixed in examples; the reader's clock otherwise. */
  nowMs?: number;
}>) {
  const [clock] = useState(Date.now);
  if (view.failed) return <ClaimsLoadError title="Vesting history unavailable" retry={view.retry} />;
  if (!view.events) return <HistorySkeleton label="Reading vesting history" count={6} />;
  if (!view.events.length) return <EmptyState title={`${shortAddress(wallet)} has no vesting claims or schedule changes`} />;
  return <>
    <ul className={listStyles.historyList}>
      {view.events.map((event) => <HistoryItem key={event.event_id} event={event} wallet={wallet} nowMs={nowMs ?? clock} hidden={hidden} />)}
    </ul>
    {view.more ? <ProfileListEnd>
      {view.more.failed ? <DiagnosticText message={view.more.message ?? diagnosticMessage("More vesting history unavailable.")} /> : null}
      <KitButton size="sm" disabled={view.more.loading} onClick={view.more.load}>{view.more.failed ? "Try again" : "Show more"}</KitButton>
    </ProfileListEnd> : null}
  </>;
}
