"use client";

import { useQuery, type QueryState, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";

import {
  BridgeView,
  type BridgeMainAction,
  type BridgePanelView,
  type BridgeRecentRow,
  type BridgeViewActions,
} from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import { bridgeField, focusBridgeField } from "#web/components/blast-ui/blocks/home/bridge/bridge-fields.ts";
import type { AddressProblem } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { changeStep } from "#web/components/blast-ui/kit/dialog-parts.ts";
import type { PrivySourceWallets } from "#web/components/auth/privy-session.ts";
import { useSharedRead } from "#web/lib/query/use-shared-read.ts";

import { estimatesBridgeOutReceipt } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { bridgeOutBalanceNote, shortNote } from "../../bridge/bridge-button.ts";
import { useBridgeCard, useBridgeStartup, type BridgeCardView } from "../../bridge/BridgeCard.tsx";
import { useBridgeHistory, useBridgeForm, type BridgeFormView } from "../../bridge/BridgeForm.tsx";
import { PendingBridgeOut, useBridgeOut, useBridgeOutHistory, type BridgeOutView, type BridgePair } from "../../bridge/BridgeOutForm.tsx";
import type { BridgeTransfer, BridgeTransferTerms } from "../../bridge/BridgeTransferProgress.tsx";
import { BridgeFeeSheet } from "../../bridge/BridgeFeeSheet.tsx";
import { estimatesBridgeInReceipt, quoteFacts } from "../../bridge/bridge-guard.ts";
import {
  amountText,
  bridgeAmountField,
  bridgeBalanceText,
  bridgeDestinations,
  displayAmount,
  lineSignature,
  presetField,
  solanaTransactionUrl,
} from "../../bridge/bridge-model.ts";
import { explorerLink, onItsWay, refundPlace, type BridgeRow, type BridgeSdk, type TransferStatus } from "../../bridge/bridge-sdk.ts";
import type { BridgeChain } from "../../bridge/bridge-config.ts";
import { BridgeSubmissions, useBridgeRowStatus, type OnArrived } from "../../bridge/RecentBridges.tsx";
import type { WalletCoinView } from "../../coins/coin-model.ts";
import { PrivyCoinSignerBridge } from "../../coins/signers.tsx";
import { sellPresetAtoms } from "../../trade/trade-ticket.ts";
import { BRIDGE_IDLE, bridgeStartingView } from "./bridge-starting.ts";
import {
  bridgeTimeline,
  formStep,
  openingToken,
  pickStep,
  recentRow,
  shortWallet,
  statusStep,
  type RowState,
  type FormInputs,
  type PickToken,
} from "./bridge-view.ts";

export type BridgeLiveProps = Readonly<{
  blastAddress: string | null;
  signedIn: boolean;
  onSignIn: () => void;
  onDone?: () => void;
  /** The Blast wallet's coins, as already read for the wallet. */
  coins?: readonly WalletCoinView[];
  /** Why `blastAddress` is null, once waiting alone won't bring it. */
  addressProblem?: AddressProblem | null;
}>;

type DirectionProps = Readonly<{ panel: Panel; card: BridgeCardView; pair: BridgePair; setPair: (pair: BridgePair) => void; flippedRef: RefObject<boolean>; blast: string | null; onDone?: () => void }> & Pick<BridgeLiveProps, "addressProblem">;

/** Which screen of the panel shows: the form, a picker or one bridge's status. */
type Screen =
  | Readonly<{ kind: "form" }>
  | Readonly<{ kind: "pick"; side: "pay" | "get" }>
  | Readonly<{ kind: "status"; hash: string }>;

type Watched = Readonly<{
  /** `reading` or `unread` while the history's "pending" is only a guess: Mayan's first answer is out, or never came. */
  state: RowState;
  toAmount: string | null;
  seenOnSource: boolean;
}>;

const FORM: Screen = { kind: "form" };
const SECOND = 1_000;

/**
 * The live Bridge panel: the V1 card's own hooks (Privy's source wallets, Mayan's SDK, the quote, guard and
 * send) drawn with the board's markup. Loaded on its own chunk when the Bridge tab opens.
 */
export default function BridgeLive(props: BridgeLiveProps) {
  const { source, failed } = useBridgeStartup();
  const turn = useAccountTurn(props.signedIn ? props.blastAddress : null);
  if (!source) return <BridgeView on={BRIDGE_IDLE} view={bridgeStartingView(failed ? "privy" : "loading")} />;
  return <BridgeReady key={turn} {...props} source={source} />;
}

/**
 * Another account starts the panel over. The first account's address landing, or a visitor signing in,
 * does not: it would clear the amount they typed and take their focus.
 */
function useAccountTurn(account: string | null): number {
  const [turn, setTurn] = useState({ account, count: 0 });
  if (turn.account === account) return turn.count;
  const next = { account, count: turn.account === null ? turn.count : turn.count + 1 };
  setTurn(next);
  return next.count;
}

function BridgeReady(props: BridgeLiveProps & Readonly<{ source: PrivySourceWallets }>) {
  const card = useBridgeCard({
    blastAddress: props.blastAddress,
    signedIn: props.signedIn,
    onSignIn: props.onSignIn,
    source: props.source,
  });
  const outgoing = card.outgoing && card.reverse;
  // Each direction is its own view, so what says "just flipped" lives above both.
  const flippedRef = useRef(false);
  // Turning the bridge round keeps both coins. It opens on USDC for SUI.
  const [pair, setPair] = useState<BridgePair>({ sui: "SUI", chain: "USDC" });
  const panel = usePanel(card.form.sdk, card.form.onArrived);
  const shared = { panel, card, pair, setPair, flippedRef, blast: props.blastAddress, onDone: props.onDone, addressProblem: props.addressProblem };
  return <BridgeSubmissions>{outgoing ? <Outbound {...shared} coins={props.coins} /> : <Inbound {...shared} />}</BridgeSubmissions>;
}

function secondsTaken(read: QueryState<TransferStatus> | undefined): TransferStatus["durationSeconds"] {
  return read?.data?.durationSeconds;
}

/** The panel's own screen, the search, the open details and every bridge it watches. */
function usePanel(sdk: BridgeSdk, onArrived: OnArrived) {
  const [screen, setScreen] = useState<Screen>(FORM);
  // Only the open receipt needs timing, which the reads that follow it already have.
  const hash = screen.kind === "status" ? screen.hash : null;
  const statusSeconds = useSharedRead(["bridge", "status", hash], secondsTaken);
  const receiptSeconds = useSharedRead(["bridge", "receipt", hash], secondsTaken);
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState(false);
  // Each direction is its own view, so what keeps the room for a rate open across a flip lives here.
  const [typed, setTyped] = useState(false);
  const [watched, setWatched] = useState<Readonly<Record<string, Watched>>>({});
  // Store only the terms tied to the submitted hash. Editing the next quote cannot change a receipt.
  const [sentQuotes] = useState(() => new Map<string, BridgeTransferTerms>());
  const watch = useCallback(
    (hash: string, next: Watched) =>
      setWatched((all) => {
        const before = all[hash];
        if (before && before.state === next.state && before.toAmount === next.toAmount && before.seenOnSource === next.seenOnSource) return all;
        return { ...all, [hash]: next };
      }),
    [],
  );
  const go = (next: Screen) => {
    setQuery("");
    setScreen(next);
  };
  const watchers = (rows: readonly BridgeRow[]) => rows.map((row) => <RowWatch key={row.hash} showing={screen.kind === "status" && screen.hash === row.hash} onArrived={onArrived} onWatch={watch} row={row} sdk={sdk} />);
  return {
    screen,
    durationSeconds: statusSeconds ?? receiptSeconds,
    go,
    query,
    setQuery,
    details,
    setDetails,
    typed,
    setTyped,
    watched,
    sentQuotes,
    /**
     * `rows`: every bridge known so far, each followed at once. `recent`: what the list shows. Both
     * directions' past bridges land there together, or the second answer would push the first one's
     * rows down. One still on its way shows without waiting, and is followed however many are newer.
     */
    timeline: (current: HistoryRead, other: HistoryRead, sent: readonly BridgeRow[]) => {
      const now = Date.now();
      const moving = (row: BridgeRow) => onItsWay(row, now) || watched[row.hash]?.state === "pending";
      const rows = bridgeTimeline(current.rows, other.rows, sent, (row) => row.hash === hash || moving(row));
      const settled = answered(current.read) && answered(other.read);
      return { rows, recent: settled ? rows : rows.filter(moving) };
    },
    watchers,
  };
}

type Panel = ReturnType<typeof usePanel>;

/** One direction's past bridges and the read they come from. */
type HistoryRead = Readonly<{ rows: readonly BridgeRow[]; read: Pick<UseQueryResult, "isFetched" | "isLoading"> }>;

/** True from a read's first answer or failure on, and while it is off. A failed read asked again is not a first wait. */
function answered({ isFetched, isLoading }: HistoryRead["read"]): boolean {
  return isFetched || !isLoading;
}

/** One row's live state through the V1 hook: Mayan's status every 2 s while pending and visible, never after it settles. */
function RowWatch({
  showing,
  row,
  sdk,
  onArrived,
  onWatch,
}: Readonly<{
  showing: boolean;
  row: BridgeRow;
  sdk: BridgeSdk;
  onArrived: OnArrived;
  onWatch: (hash: string, next: Watched) => void;
}>) {
  const { state: known, toAmount: reported, seenOnSource, unknown } = useBridgeRowStatus({
    row,
    sdk,
    onArrived,
    now: Date.now,
  });
  const state = unknown ?? known;
  // The explorer can mark arrival before indexing the payout. Check once on an open receipt, never poll a completed transfer.
  const receipt = useQuery({
    queryKey: ["bridge", "receipt", row.hash],
    queryFn: () => sdk.status(row.hash),
    enabled: showing && state === "done" && !reported,
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
  const toAmount = state === "done" ? reported ?? (receipt.data?.state === "done" ? receipt.data.toAmount : null) : null;
  useEffect(() => {
    onWatch(row.hash, {
      state,
      toAmount: toAmount ?? null,
      seenOnSource: seenOnSource === true,
    });
  }, [onWatch, row.hash, state, toAmount, seenOnSource]);
  return null;
}

/** A clock for the status card's countdown: ticks once a second only while a bridge is on the way on screen. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), SECOND);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

function rowState(row: BridgeRow, { watched: all, sentQuotes }: Panel): Readonly<{ state: RowState; got: string | null }> {
  const watched = all[row.hash];
  const live = row.state === "pending" ? (watched?.state ?? "reading") : row.state;
  // This panel's own send is on its way while it is first read; any other row may have arrived days ago.
  const state = live === "reading" && sentQuotes.has(row.hash) ? "pending" : live;
  const confirmed = watched?.state === "done" ? watched.toAmount : null;
  const amount = row.state === "done" ? row.toAmount ?? confirmed : confirmed;
  return { state, got: amount ? displayAmount(amount, row.toSymbol) : null };
}

function recentRows(rows: readonly BridgeRow[], panel: Panel): BridgeRecentRow[] {
  return rows.map((row) =>
    recentRow({
      hash: row.hash,
      chain: row.chain,
      outbound: row.outbound === true,
      sent: displayAmount(row.fromAmount, row.fromSymbol),
      ...rowState(row, panel),
    }),
  );
}

function statusView(row: BridgeRow, panel: Panel, now: number): BridgePanelView {
  const watched = panel.watched[row.hash];
  const sent = panel.sentQuotes.get(row.hash);
  const { state, got } = rowState(row, panel);
  const view = statusStep({
    hash: row.hash,
    chain: row.chain,
    outbound: row.outbound === true,
    sent: displayAmount(row.fromAmount, row.fromSymbol),
    state,
    got,
    seenOnSource: watched?.seenOnSource === true,
    startedAt: Date.parse(row.at),
    durationSeconds: row.durationSeconds ?? panel.durationSeconds,
    etaSeconds: sent?.etaSeconds ?? null,
    wallets: sent?.sender ? {
      from: { text: shortWallet(sent.sender), address: sent.sender },
      to: { text: shortWallet(sent.recipient), address: sent.recipient },
    } : undefined,
    fee: sent?.fee ?? null,
    estimate: sent?.receive.estimated ? sent.receive.estimated + " " + sent.receive.asset.symbol : null,
    href: explorerLink(row.hash),
    now,
    refundedTo: refundPlace(row),
  });
  return {
    ...view,
    unverifiedSymbols: !row.outbound,
    announce: state === "done" && got ? `Arrived: ${got}.` : "",
  };
}

/** Shows a just-sent bridge's status card once Mayan has its hash, and keeps what its quote said. */
function useShowSent(transfer: BridgeTransfer | null, panel: Panel) {
  const { go, sentQuotes } = panel;
  useEffect(() => {
    if (!transfer?.hash || sentQuotes.has(transfer.hash)) return;
    sentQuotes.set(transfer.hash, transfer.terms);
    go({ kind: "status", hash: transfer.hash });
  }, [go, sentQuotes, transfer]);
}

function flip({ card, panel, setPair }: Pick<DirectionProps, "card" | "panel" | "setPair">, pair: BridgePair) {
  setPair(pair);
  panel.setDetails(false);
  // The V1 flip restores focus only when its own button had it; this panel's flip keeps its own focus.
  card.onFlip({
    currentTarget: null,
  } as unknown as MouseEvent<HTMLButtonElement>);
}

function Inbound({ panel, card, pair, setPair, flippedRef, blast, onDone, addressProblem }: DirectionProps) {
  const current = useBridgeForm(card.form);
  const other = useBridgeOutHistory(blast, card.reverse && card.form.signedIn);
  const { history } = current.reads;
  const form = { ...current, ...panel.timeline({ rows: history.data ?? [], read: history }, { rows: other.rows, read: other.history }, current.send.sent) };
  const { selection, send } = form;
  // The V1 card starts on the chain's native coin.
  const opened = useRef(false);
  const { chooseToken, setToIndex } = form;
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const { tokens: choices } = selection.info;
    chooseToken(pair.chain === "USDC" ? openingToken(choices) : choices[0]);
    setToIndex(pair.sui === "USDC" ? 1 : 0);
  }, [chooseToken, setToIndex, selection.info, pair]);
  const { chain, info, token } = selection;
  useShowSent(send.transfer, panel);
  const tokens = useQuery({
    queryKey: ["bridge", "tokens", chain],
    queryFn: () => card.form.sdk.tokens(chain),
    enabled: panel.screen.kind === "pick" && panel.screen.side === "pay",
    staleTime: 30 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const shownRow = panel.screen.kind === "status" ? form.rows.find((row) => panel.screen.kind === "status" && row.hash === panel.screen.hash) : undefined;
  const now = useNow(shownRow !== undefined);
  const wallet = form.source.current;

  const on: BridgeViewActions = {
    ...BRIDGE_IDLE,
    onBack: () => panel.go(FORM),
    onChain: (key) => {
      form.changed(form.chooseChain)(key as BridgeChain);
      panel.setQuery("");
    },
    onQuery: panel.setQuery,
    onPick: (key) => changeStep(() => {
      if (panel.screen.kind === "pick" && panel.screen.side === "get") form.changed(form.setToIndex)(key === "USDC" ? 1 : 0);
      else {
        const next = (tokens.data ?? info.tokens).find((option) => option.mayan === key);
        if (next) form.changed(form.chooseToken)(next);
      }
      panel.go(FORM);
    }, amountField),
    onAmount: (text) => {
      panel.setTyped(true);
      form.changed(form.setAmount)(text);
    },
    onMax: () => {
      if (form.balance === undefined) return;
      panel.setTyped(true);
      form.changed(form.setAmount)(presetField(form.balance, token, "max"));
    },
    onPickPay: () => panel.go({ kind: "pick", side: "pay" }),
    onPickGet: () => panel.go({ kind: "pick", side: "get" }),
    onFlip: () => {
      // Only the network's own coin and USDC can come out of Sui.
      if (card.reverse) flip({ card, panel, setPair }, { sui: selection.to.symbol, chain: token.symbol === "USDC" ? "USDC" : "native" });
    },
    onDetails: () => panel.setDetails((open) => !open),
    onRecent: (hash) => panel.go({ kind: "status", hash }),
    onStatusButton: () => {
      const done = shownRow && panel.watched[shownRow.hash]?.state === "done";
      const toForm = () => {
        send.clearTransfer();
        panel.go(FORM);
      };
      if (!done) return changeStep(toForm, amountField);
      toForm();
      onDone?.();
    },
  };

  const view = inboundView(form, panel, {
    tokens: tokens.data,
    shownRow,
    now,
    wallet,
    blast,
    addressProblem,
    recent: form.recent,
    reverse: card.reverse,
  });
  return (
    <>
      <BridgeView flippedRef={flippedRef} on={on} view={view} />
      {panel.watchers(form.rows)}
      {send.feeReview ? (
        <BridgeFeeSheet onBack={send.dismissFee} onClosed={() => send.clearFee(send.feeReview!)} onSend={send.confirmFee} open={send.feeOpen} />
      ) : null}
    </>
  );
}

const amountField = () => bridgeField("amount");
const focusAmount = () => focusBridgeField("amount");

type InboundExtras = Readonly<{
  tokens: readonly import("../../bridge/bridge-model.ts").SourceToken[] | undefined;
  shownRow: BridgeRow | undefined;
  now: number;
  wallet: Readonly<{ name: string; address: string }> | null;
  /** The Blast wallet the coins land in. */
  blast: string | null;
  addressProblem: BridgeLiveProps["addressProblem"];
  recent: readonly BridgeRow[];
  /** Sui to another chain is on here (dev origin or flag): otherwise the flip stays off. */
  reverse: boolean;
}>;

function inboundView(form: BridgeFormView, panel: Panel, extras: InboundExtras): BridgePanelView {
  const { selection } = form;
  const { chain, info, token, to } = selection;
  if (extras.shownRow) return statusView(extras.shownRow, panel, extras.now);
  if (panel.screen.kind === "pick") {
    const held = form.balance === undefined ? "" : `${bridgeBalanceText(form.balance, token.decimals)} ${token.symbol}`;
    const pay = panel.screen.side === "pay";
    const sourceTokens: PickToken[] = (extras.tokens ?? info.tokens).map((option) => ({
      key: option.mayan,
      symbol: option.symbol,
      name: option.name,
      logo: option.logo,
      address: option.mayan,
      native: option.native,
    }));
    return {
      ...pickStep(
        pay
          ? {
              title: "From",
              chain,
              chains: true,
              query: panel.query,
              tokens: sourceTokens,
              current: token.mayan,
              held,
            }
          : {
              title: "Get on Sui",
              chain: "sui",
              chains: false,
              query: "",
              tokens: Object.values(bridgeDestinations()).map((option) => ({
                key: option.symbol,
                symbol: option.symbol,
                logo: option.logo,
              })),
              current: to.symbol,
              held: "",
            },
      ),
      announce: "",
    };
  }
  return { ...formStep(inboundForm(form, panel, extras)), announce: "" };
}

function inboundUsd(form: BridgeFormView): Readonly<{ pay: number | null; get: number | null }> {
  const shown = form.reads.shown;
  const crossChain = shown?.blinkQuote?.crossChain;
  const pay = shown ? (quoteFacts(shown, form.selection.token).amountInUsd ?? null) : null;
  const out = Number(crossChain?.amountOutUsdMicros ?? 0);
  return { pay, get: out > 0 ? out / 1e6 : null };
}

/** The rate a press found lower, once it is the rate of the amount on screen. */
function movedRate({ send, reads, selection }: BridgeFormView): string | null {
  const { current, facts, shown } = reads;
  if (!send.rateChanged || !current || !facts || !shown) return null;
  const minimum = `${facts.minimum} ${selection.to.symbol}`;
  return estimatesBridgeInReceipt(shown) ? `Rate moved. Estimated after fees: ${minimum}.` : `Rate moved. You now get at least ${minimum}.`;
}

function inboundLine(form: BridgeFormView, button: BridgeMainAction): FormInputs["line"] {
  const { line } = form.message;
  // An earlier send that is not settled leads: nothing about this amount or its rate matters before it.
  if (!form.held) {
    const wrong = form.amountError ?? shortNote(form.insufficient, button, form.selection.token.symbol);
    if (wrong) return { text: wrong, err: true };
    const moved = line?.tone === "error" ? null : movedRate(form);
    if (moved) return { text: moved, err: false };
  }
  if (line) {
    const signature = lineSignature(line, form.signature);
    return {
      text: line.text,
      err: line.tone === "error",
      href: signature ? solanaTransactionUrl(signature) : undefined,
    };
  }
  return { text: "", err: false };
}

/** The button waits for an address that is not coming by itself: it asks again instead, and the line says why. */
function withoutAddress({ message, onRetry }: AddressProblem): Pick<FormInputs, "line" | "action"> {
  return {
    line: { text: message, err: true },
    action: { verb: "Bridge", onPress: onRetry, block: { reason: "Try again", fix: onRetry } },
  };
}

/** `quoting`: the figures on hand are the previous amount's, and the view only keeps their places. */
function inboundDetails(form: BridgeFormView, quoting: boolean): FormInputs["details"] {
  const { current, facts, shown } = form.reads;
  const { token, to, info } = form.selection;
  if (!facts || !shown || !(current || quoting)) return null;
  // Its own send keeps its terms on screen while the wallet asks.
  if (form.held && !form.send.transfer) return null;
  const quoted = quoteFacts(shown, token);
  const per = quoted.amountIn && quoted.expectedAmountOut ? quoted.amountIn / quoted.expectedAmountOut : null;
  return {
    rate: per === null || !current ? "" : `1 ${to.symbol} = ${amountText(per, token.decimals)} ${token.symbol}`,
    minimum: `${facts.minimum} ${to.symbol}`,
    mayChange: estimatesBridgeInReceipt(shown),
    fee: facts.fee,
    slippage: `${shown.slippageBps / 100}%`,
    // Mayan's refunds page: a Blink order refunds on the source chain; an auction route refunds USDC on Sui.
    // A direct USDC route has no refund to state (as the V1 form).
    refund: shown.type === "BLINK" ? `Refund on ${info.label}` : shown.hasAuction ? "USDC back on Sui" : null,
  };
}

function inboundForm(form: BridgeFormView, panel: Panel, extras: InboundExtras): FormInputs {
  const { selection, reads, balance } = form;
  const { chain, token, to } = selection;
  const usd = inboundUsd(form);
  const action = form.mainAction(focusAmount);
  // Until the rate for this amount arrives, the figures on hand are the previous amount's.
  const facts = reads.current ? reads.facts : null;
  const rate = reads.current ? reads.shown : null;
  const quoting = reads.waiting && !facts && !form.error;
  return {
    into: true,
    chain,
    pay: { symbol: token.symbol, logo: token.logo, chain },
    get: { symbol: to.symbol, logo: to.logo, chain: "sui" },
    amount: form.amount,
    typed: panel.typed,
    balance: balance === undefined ? null : bridgeBalanceText(balance, token.decimals),
    max: balance !== undefined && presetField(balance, token, "max") !== "0" && !form.inputsDisabled,
    invalid: Boolean(form.amountError) || form.insufficient,
    payUsd: form.amount && facts ? usd.pay : null,
    out: facts?.amount ?? null,
    outUsd: facts ? usd.get : null,
    quoting,
    // Inbound quotes a Mayan fee as its own figure, so the row is there from the first rate.
    fees: true,
    wallet: extras.wallet,
    blast: extras.blast,
    route:
      reads.facts || (reads.waiting && !form.error)
        ? {
            type: rate?.type ?? null,
            eta: rate?.etaSeconds ?? null,
          }
        : null,
    line: inboundLine(form, action),
    action,
    locked: form.inputsDisabled,
    flipOff: form.locked || !extras.reverse,
    coinsLocked: form.locked,
    details: inboundDetails(form, quoting),
    detailsOpen: panel.details,
    recent: recentRows(extras.recent, panel),
    ...(extras.addressProblem && form.action.kind === "wait" && withoutAddress(extras.addressProblem)),
  };
}

function Outbound({ panel, card, pair, setPair, flippedRef, blast, coins, onDone, addressProblem }: DirectionProps & Pick<BridgeLiveProps, "coins">) {
  const current = useBridgeOut({
    ...card.form,
    chainChoice: card.form.chainChoice,
    onFlip: card.onFlip,
    opening: pair,
  });
  const other = useBridgeHistory(card.form.sdk, card.form.signedIn && current.sheetOpen ? blast : null, null);
  const form = { ...current, ...panel.timeline({ rows: current.listed, read: current.history }, { rows: other.data ?? [], read: other }, current.sent) };
  useShowSent(form.transfer, panel);
  const shownRow = panel.screen.kind === "status" ? form.rows.find((row) => panel.screen.kind === "status" && row.hash === panel.screen.hash) : undefined;
  const now = useNow(shownRow !== undefined);

  const on: BridgeViewActions = {
    ...BRIDGE_IDLE,
    onBack: () => panel.go(FORM),
    onChain: (key) => {
      form.edit(() => card.form.chainChoice.choose(key as BridgeChain));
      panel.setQuery("");
    },
    onQuery: panel.setQuery,
    onPick: (key) => changeStep(() => {
      if (panel.screen.kind === "pick" && panel.screen.side === "get") form.edit(() => form.setTo(key === "USDC" ? "USDC" : "native"));
      else
        form.edit(() => {
          form.setFrom(key === "USDC" ? "USDC" : "SUI");
          form.setAmount("");
        });
      panel.go(FORM);
    }, amountField),
    onAmount: (text) => {
      panel.setTyped(true);
      form.edit(() => form.setAmount(text));
    },
    onMax: () => {
      if (form.balance.status !== "ready") return;
      const { atoms } = form.balance;
      panel.setTyped(true);
      form.edit(() => form.setAmount(bridgeAmountField(sellPresetAtoms("max", { atoms, decimals: form.input.decimals }), form.input.decimals)));
    },
    onPickPay: () => panel.go({ kind: "pick", side: "pay" }),
    onPickGet: () => panel.go({ kind: "pick", side: "get" }),
    onFlip: () => flip({ card, panel, setPair }, { sui: form.from, chain: form.to }),
    onDetails: () => panel.setDetails((open) => !open),
    onRecent: (hash) => panel.go({ kind: "status", hash }),
    onStatusButton: () => {
      const done = shownRow && panel.watched[shownRow.hash]?.state === "done";
      const toForm = () => panel.go(FORM);
      if (!done) return changeStep(toForm, amountField);
      toForm();
      onDone?.();
    },
  };

  const view = shownRow ? statusView(shownRow, panel, now) : outboundView(form, card, panel, { blast, addressProblem, holds: holdsOf(coins), recent: form.recent });
  const { feeReview } = form;
  return (
    <>
      <PrivyCoinSignerBridge onChange={form.onPrivy} />
      {form.pending && (view.step === "form" || shownRow?.hash === form.pending.digest) ? (
        <PendingBridgeOut form={form} onCheck={view.step === "form" ? undefined : form.checkLastSend} pending={form.pending} />
      ) : null}
      <BridgeView flippedRef={flippedRef} on={on} view={view} />
      {panel.watchers(form.rows)}
      {feeReview ? (
        <BridgeFeeSheet
          onBack={() => form.setFeeOpen(false)}
          onClosed={() => form.setFeeReview((active) => (active === feeReview ? null : active))}
          onSend={() => {
            form.setFeeOpen(false);
            if (form.reviewing) void form.send(feeReview);
          }}
          open={form.reviewing}
        />
      ) : null}
    </>
  );
}

type OutboundExtras = Readonly<{ blast: string | null; addressProblem: BridgeLiveProps["addressProblem"]; holds: Readonly<Record<string, string>>; recent: readonly BridgeRow[] }>;

/** What the wallet's own SUI and USDC hold, by the picker's keys. Matched on the coin's identity: any coin can call itself USDC. */
function holdsOf(coins: BridgeLiveProps["coins"]): OutboundExtras["holds"] {
  return Object.fromEntries((coins ?? []).flatMap((coin) => {
    const symbol = coin.key === "sui" ? "SUI" : coin.key === "usdc" ? "USDC" : null;
    return symbol ? [[symbol, `${bridgeBalanceText(coin.atoms, coin.decimals)} ${symbol}`]] : [];
  }));
}

function outboundView(form: BridgeOutView, card: BridgeCardView, panel: Panel, extras: OutboundExtras): BridgePanelView {
  const { chain, info, from } = form;
  if (panel.screen.kind === "pick") {
    const get = panel.screen.side === "get";
    const [native, usdc] = info.tokens;
    return {
      ...pickStep(
        get
          ? {
              title: "To",
              chain,
              chains: true,
              query: panel.query,
              tokens: [
                {
                  key: "native",
                  symbol: native.symbol,
                  name: native.name,
                  logo: native.logo,
                  native: true,
                },
                {
                  key: "USDC",
                  symbol: usdc.symbol,
                  name: usdc.name,
                  logo: usdc.logo,
                  address: usdc.mayan,
                },
              ],
              current: form.to,
              held: "",
            }
          : {
              title: "Send from Blast",
              chain: "sui",
              chains: false,
              query: "",
              tokens: Object.values(bridgeDestinations()).map((option) => ({
                key: option.symbol,
                symbol: option.symbol,
                logo: option.logo,
              })),
              current: from,
              holds: extras.holds,
              held: form.balance.status === "ready" ? `${bridgeBalanceText(form.balance.atoms, form.input.decimals)} ${from}` : "",
            },
      ),
      announce: "",
    };
  }
  return { ...formStep(outboundForm(form, card, panel, extras)), announce: "" };
}

function outboundDetails(form: BridgeOutView): FormInputs["details"] {
  if (!form.estimated || !form.minimum || form.quoteIssue) return null;
  return {
    rate: "",
    minimum: `${form.minimum} ${form.output.symbol}`,
    mayChange: form.ask ? estimatesBridgeOutReceipt(form.ask) : false,
    fee: "",
    slippage: form.slippageBps === undefined ? "" : `${form.slippageBps / 100}%`,
    refund: form.refund ? `At least ${form.refund} USDC on ${form.info.label} after fees` : null,
  };
}

function outboundForm(form: BridgeOutView, card: BridgeCardView, panel: Panel, { blast, addressProblem, recent }: OutboundExtras): FormInputs {
  const { chain, info, from, output } = form;
  const wallet = form.source.current;
  const atoms = form.balance.status === "ready" ? form.balance.atoms : null;
  const action = form.mainAction(focusAmount);
  const outLogo = form.to === "native" ? info.tokens[0].logo : info.tokens[1].logo;
  return {
    into: false,
    chain,
    pay: {
      symbol: from,
      logo: bridgeDestinations()[from].logo,
      chain: "sui",
    },
    get: { symbol: output.symbol, logo: outLogo, chain },
    amount: form.amount,
    typed: panel.typed,
    balance: atoms === null ? null : bridgeBalanceText(atoms, form.input.decimals),
    max: atoms !== null && atoms > 0n && !form.locked,
    invalid: Boolean(form.amountError) || form.short,
    payUsd: null,
    out: form.quoteIssue ? "—" : form.estimated,
    outUsd: null,
    quoting: (form.waitingForAmount || form.quote.isFetching) && !form.estimated && Boolean(form.ask),
    // Mayan takes its fees out of the minimum above, so outbound has no fee of its own to state.
    fees: false,
    wallet,
    blast,
    route: !form.quoteIssue && (form.estimated || form.quote.isFetching) ? { type: form.estimated ? "FAST_MCTP" : null, eta: null } : null,
    line: outboundLine(form, action, card.form.signedIn),
    action,
    locked: form.locked,
    flipOff: form.locked,
    coinsLocked: form.locked,
    details: outboundDetails(form),
    detailsOpen: panel.details,
    recent: recentRows(recent, panel),
    // A send that is not settled leads.
    ...(addressProblem && !blast && card.form.signedIn && !form.pending && withoutAddress(addressProblem)),
  };
}

function outboundLine(form: BridgeOutView, button: BridgeMainAction, signedIn: boolean): FormInputs["line"] {
  if (form.pending) return { text: "", err: false };
  if (form.quoteIssue) return { text: form.quoteIssue.text, err: true };
  if (form.notice) return { text: form.notice, err: true };
  if (form.amountError) return { text: form.amountError, err: true };
  const short = shortNote(form.short, button, form.from);
  if (short) return { text: short, err: true };
  const unread = signedIn && form.wallet && form.ask ? bridgeOutBalanceNote(form) : null;
  return { text: unread ?? "", err: false };
}
