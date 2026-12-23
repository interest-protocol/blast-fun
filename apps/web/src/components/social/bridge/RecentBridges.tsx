"use client";

import clsx from "clsx";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { CHAINS, displayAmount, type TransferState } from "./bridge-model.ts";
import { explorerLink, refundPlace, type BridgeRow, type BridgeSdk, type TransferStatus } from "./bridge-sdk.ts";
import styles from "./bridge.module.css";
import { BridgeLogo } from "./BridgeLogo.tsx";
import { BridgeTransferProgress, type BridgeTransfer } from "./BridgeTransferProgress.tsx";

/** Mayan's docs: poll a pending swap every 2 seconds. */
const STATUS_POLL_MS = 2_000;
const STATUS_GIVE_UP_MS = 30 * 60_000;

function useSubmissionRows() {
  return useState<readonly BridgeRow[]>([]);
}

const Submissions = createContext<ReturnType<typeof useSubmissionRows> | null>(null);

/** Both directions share the same local sends until the wallet panel closes or the account changes. */
export function BridgeSubmissions({ children }: Readonly<{ children: ReactNode }>) {
  const rows = useSubmissionRows();
  return <Submissions value={rows}>{children}</Submissions>;
}

export function useBridgeSubmissions() {
  const shared = useContext(Submissions);
  const standalone = useSubmissionRows();
  return shared ?? standalone;
}

/** Sent within the time its status is followed, and not known to have ended. */
export function onItsWay(row: BridgeRow, now: number): boolean {
  return row.state === "pending" && now - Date.parse(row.at) < STATUS_GIVE_UP_MS;
}

export type OnArrived = (row: BridgeRow, toAmount: string | null) => void;

/**
 * The card's last line, one row tall: who runs the bridge until there is a
 * bridge to show, then the newest one. The rest wait behind a press.
 */
export function BridgeFooter({ focusFallback, rows, sdk, onArrived, onRetry, now, transfer }: Readonly<{
  focusFallback: RefObject<HTMLButtonElement | null>;
  rows: readonly BridgeRow[];
  sdk: BridgeSdk;
  onArrived: OnArrived;
  onRetry?: () => void;
  transfer?: BridgeTransfer | null;
  now: () => number;
}>) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) {
    return (
      <div className={styles.footer}>
        {onRetry
          ? <div className={styles.historyFailed} role="alert"><span><DiagnosticText message="Couldn’t load recent bridges. Code: bridge_history_failed." /></span><KitButton aria-label="Try again, recent bridges" onClick={onRetry} size="xs" variant="text">Try again</KitButton></div>
          : <p className={styles.powered}>Powered by Mayan</p>}
      </div>
    );
  }
  const active = rows.find((row) => transfer?.hash === row.hash);
  const ordered = active ? [active, ...rows.filter((row) => row !== active)] : rows;
  return (
    <section aria-label="Recent bridges" className={styles.footer} data-tracking={Boolean(active) || undefined}>
      {/* Every row stays mounted: a hidden one still watches its bridge arrive. */}
      <ul id={id}>
        {ordered.map((row, index) => <BridgeRowView focusFallback={focusFallback} hidden={index > 0 && !expanded} key={row.hash} now={now} onArrived={onArrived} row={row} sdk={sdk} transfer={row.hash === transfer?.hash ? transfer : undefined} />)}
      </ul>
      {onRetry ? <KitButton aria-label="Try again, recent bridges" onClick={onRetry} size="xs" variant="text">Try again</KitButton> : null}
      {rows.length > 1 ? (
        <KitButton aria-controls={id} aria-expanded={expanded} aria-label={expanded ? undefined : `+${rows.length - 1} more`} onClick={() => setExpanded((open) => !open)} size="xs" variant="text">
          {expanded ? "Less" : <span>+{rows.length - 1}<span className={styles.moreWord}> more</span></span>}
        </KitButton>
      ) : null}
    </section>
  );
}

function announceBridgeArrival(queryClient: QueryClient, onArrived: OnArrived, row: BridgeRow, toAmount: string | null) {
  const arrivalKey = ["bridge", "arrival", row.hash];
  if (queryClient.getQueryData(arrivalKey)) return;
  queryClient.setQueryData(arrivalKey, true);
  void queryClient.invalidateQueries({ queryKey: ["bridge", "balance"] });
  try {
    onArrived(row, toAmount);
  } catch (error) {
    console.error("Bridge arrival announcement failed", error);
  }
}

function BridgeRowView({ focusFallback, row, sdk, onArrived, now, hidden, transfer }: Readonly<{
  focusFallback: RefObject<HTMLButtonElement | null>;
  row: BridgeRow;
  sdk: BridgeSdk;
  onArrived: OnArrived;
  now: () => number;
  hidden: boolean;
  transfer?: BridgeTransfer;
}>) {
  const { age, refundedTo, seenOnSource, state, toAmount } = useBridgeRowStatus({ row, sdk, onArrived, now });
  const info = row.chain ? CHAINS[row.chain] : null;
  const chain = info?.label ?? "another chain";
  const sentText = displayAmount(row.fromAmount, row.fromSymbol);
  const line = statusLine(state, refundedTo, toAmount, row.toSymbol, age >= STATUS_GIVE_UP_MS);
  if (transfer && (state === "pending" || state === "done") && age < STATUS_GIVE_UP_MS) {
    return <TrackedTransferRow focusFallback={focusFallback} hash={row.hash} hidden={hidden} received={toAmount} seenOnSource={seenOnSource} state={state} transfer={transfer} />;
  }
  return (
    <li className={styles.row} data-state={state} hidden={hidden}>
      <span className={styles.rowLogo}><BridgeLogo size={24} src={info?.logo ?? null} /></span>
      <div className={styles.rowText}>
        <b><TickerText text={sentText} symbols={[row.fromSymbol]} /> {row.outbound ? "to" : "from"} {chain}</b>
        <span role={state === "pending" ? undefined : "status"}>
          {state === "failed"
            ? <DiagnosticText message={diagnosticMessage("Bridge send failed.", { code: "bridge_send_failed" })} />
            : <TickerText text={line} symbols={[row.toSymbol, "USDC"]} />}
        </span>
      </div>
      <TransactionLink href={explorerLink(row.hash)} label="View on Mayan" />
    </li>
  );
}

/**
 * One bridge's live state: Mayan's status, read every 2 seconds while it is
 * pending, the page is visible and the row is mounted, for at most 30 minutes.
 * An arrival is announced once per hash across every screen that shows it.
 */
export function useBridgeRowStatus({ row, sdk, onArrived, now }: Readonly<{ row: BridgeRow; sdk: BridgeSdk; onArrived: OnArrived; now: () => number }>) {
  const age = now() - Date.parse(row.at);
  const queryClient = useQueryClient();
  const statusKey = ["bridge", "status", row.hash] as const;
  const status = useQuery({
    queryKey: statusKey,
    queryFn: async () => {
      const before = queryClient.getQueryData<TransferStatus>(statusKey)?.state;
      const result = await sdk.status(row.hash);
      // The read can finish after the sheet closes.
      if (before !== "done" && result.state === "done" && now() - Date.parse(row.at) < STATUS_GIVE_UP_MS) {
        announceBridgeArrival(queryClient, onArrived, row, result.toAmount);
      }
      return result;
    },
    enabled: row.state === "pending",
    // Only while the page is visible; it stops once Mayan settles the swap.
    refetchInterval: (query) => (query.state.data?.state ?? "pending") === "pending" && now() - Date.parse(row.at) < STATUS_GIVE_UP_MS ? STATUS_POLL_MS : false,
    retry: 1,
  });
  const settled = row.state === "pending" ? status.data : row;
  const state = settled?.state ?? row.state;
  const toAmount = state === "pending" ? settled?.toAmount ?? row.toAmount : settled?.toAmount ?? null;
  const previousState = useRef(state);
  useEffect(() => {
    const previous = previousState.current;
    previousState.current = state;
    if (previous === "pending" && state === "done" && age < STATUS_GIVE_UP_MS) {
      announceBridgeArrival(queryClient, onArrived, row, toAmount);
    }
  }, [age, onArrived, queryClient, row, state, toAmount]);
  // Each status is short enough for one line on a phone; the title above already names the chain.
  const refundedTo = refundPlace(row);
  return { age, gaveUp: age >= STATUS_GIVE_UP_MS, unknown: unknownStatus(row, status), refundedTo, seenOnSource: status.data?.seenOnSource, state, toAmount };
}

/** Why a pending row's state is only the history's guess: Mayan's first answer is out, or never came. */
function unknownStatus(row: BridgeRow, { data, isFetched }: Pick<UseQueryResult<TransferStatus>, "data" | "isFetched">): "reading" | "unread" | null {
  if (row.state !== "pending" || data) return null;
  return isFetched ? "unread" : "reading";
}

function TrackedTransferRow({ focusFallback, hash, hidden, received, seenOnSource, state, transfer }: Readonly<{
  focusFallback: RefObject<HTMLButtonElement | null>;
  hash: string;
  hidden: boolean;
  received?: string | null;
  seenOnSource?: boolean;
  state: "pending" | "done";
  transfer: BridgeTransfer;
}>) {
  const stage = state === "done" ? "done" : (transfer.seenOnSource || seenOnSource) ? "destination" : "source";
  return (
    <li className={clsx(styles.row, styles.transferRow)} data-state={state} hidden={hidden}>
      <BridgeTransferProgress focusFallback={focusFallback} terms={transfer.terms} stage={stage} received={received} />
      <TransactionLink href={explorerLink(hash)} label="View on Mayan" />
    </li>
  );
}

export function statusLine(state: TransferState, refundedTo: string, toAmount: string | null | undefined, symbol: string, gaveUp: boolean): string {
  const received = toAmount ? displayAmount(toAmount, symbol) : null;
  if (state === "done") return `Arrived · ${received ?? symbol}`;
  if (state === "refunded") return `Refunded ${refundedTo}`;
  if (gaveUp) return "Still going. Check Mayan.";
  return received ? `On the way · ≈ ${received}` : "On the way";
}
