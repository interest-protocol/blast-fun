"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";

import {
  BridgeView,
  focusBridgeField,
  type BridgePanelView,
  type BridgeRecentRow,
  type BridgeViewActions,
} from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import type { PrivySourceWallets } from "#web/components/auth/privy-session.ts";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { ToastRoute, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";

import { estimatesBridgeOutReceipt } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { useBridgeCard, useBridgeStartup, type BridgeCardView } from "../../bridge/BridgeCard.tsx";
import { useBridgeForm, type BridgeFormView } from "../../bridge/BridgeForm.tsx";
import { bridgeOutReadyLine, PendingBridgeOut, useBridgeOut, type BridgeOutView } from "../../bridge/BridgeOutForm.tsx";
import { BridgeFeeSheet } from "../../bridge/BridgeFeeSheet.tsx";
import { estimatesBridgeInReceipt, quoteFacts } from "../../bridge/bridge-guard.ts";
import {
  actionDisabled,
  actionLabel,
  amountText,
  bridgeAmountField,
  bridgeBalanceText,
  DESTINATIONS,
  displayAmount,
  presetField,
  type TransferState,
} from "../../bridge/bridge-model.ts";
import { explorerLink, refundPlace, type BridgeRow, type BridgeSdk } from "../../bridge/bridge-sdk.ts";
import type { BridgeChain } from "../../bridge/bridge-config.ts";
import { useBridgeRowStatus, type OnArrived } from "../../bridge/RecentBridges.tsx";
import type { WalletCoinView } from "../../coins/coin-model.ts";
import { PrivyCoinSignerBridge } from "../../coins/signers.tsx";
import { sellPresetAtoms } from "../../trade/trade-ticket.ts";
import { BRIDGE_IDLE, bridgeStartingView } from "./bridge-starting.ts";
import {
  OTHER_WALLET,
  formStep,
  pickStep,
  plainLine,
  recentRow,
  statusStep,
  walletsStep,
  type FormInputs,
  type PickToken,
  type WalletChoice,
} from "./bridge-view.ts";

export type BridgeLiveProps = Readonly<{
  blastAddress: string | null;
  signedIn: boolean;
  onSignIn: () => void;
  onDone?: () => void;
  /** The Blast wallet's coins, as already read for the wallet. */
  coins?: readonly WalletCoinView[];
}>;

type DirectionProps = Readonly<{ card: BridgeCardView; flippedRef: RefObject<boolean>; blast: string | null; onDone?: () => void }>;

/** Which screen of the panel shows: the form, a picker, the wallet list, or one bridge's status. */
type Screen =
  | Readonly<{ kind: "form" }>
  | Readonly<{ kind: "pick"; side: "pay" | "get" }>
  | Readonly<{ kind: "wallets" }>
  | Readonly<{ kind: "status"; hash: string }>;

type Watched = Readonly<{
  state: TransferState;
  toAmount: string | null;
  seenOnSource: boolean;
  arrivedAt: number | null;
}>;
/** What this tab knew of a bridge's quote when it sent it. */
type SentQuote = Readonly<{
  fee: string | null;
  eta: number | null;
  estimate: string | null;
}>;

const FORM: Screen = { kind: "form" };
const SECOND = 1_000;

/**
 * The live Bridge panel: the V1 card's own hooks (Privy's source wallets, Mayan's SDK, the quote, guard and
 * send) drawn with the board's markup. Loaded on its own chunk when the Bridge tab opens.
 */
export default function BridgeLive(props: BridgeLiveProps) {
  const { source, failed } = useBridgeStartup();
  if (!source) return <BridgeView on={BRIDGE_IDLE} view={bridgeStartingView(failed ? "privy" : "loading")} />;
  return <ToastRoute show={showKitToast}><BridgeReady {...props} source={source} /></ToastRoute>;
}

/** The bridge card's toasts (today only its arrival) in Home's kit toast, like the rest of Home. It maps tone, text, sub, link and action; a `pending` tone, `transaction` and `mobileTargetId` have no kit form, so map them here before a bridge part sends one. */
const showKitToast: ShowToast = (title, options = {}) => {
  const text = options.titleContent ?? title;
  kitToast({
    tone: options.tone === "error" ? "err" : options.tone === "neutral" ? "neutral" : "ok",
    text: options.sub ? <>{text} · {options.sub}</> : text,
    wrapText: true,
    action: options.href ? { label: "View", ariaLabel: options.link, href: options.href, target: "_blank" } : options.action,
  }, { id: options.id });
};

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
  const shared = { card, flippedRef, blast: props.blastAddress, onDone: props.onDone };
  return outgoing ? <Outbound {...shared} coins={props.coins} /> : <Inbound {...shared} />;
}

/** The panel's own screen, the search, the open details and every bridge it watches. */
function usePanel(sdk: BridgeSdk, onArrived: OnArrived) {
  const [screen, setScreen] = useState<Screen>(FORM);
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState(false);
  const [watched, setWatched] = useState<Readonly<Record<string, Watched>>>({});
  // What each sent bridge's quote said; filled once per hash, read while drawing its status.
  const [sentQuotes] = useState(() => new Map<string, SentQuote>());
  const watch = useCallback(
    (hash: string, next: Omit<Watched, "arrivedAt">) =>
      setWatched((all) => {
        const before = all[hash];
        if (before && before.state === next.state && before.toAmount === next.toAmount && before.seenOnSource === next.seenOnSource) return all;
        const arrivedAt = before?.arrivedAt ?? (next.state === "done" && before?.state === "pending" ? Date.now() : null);
        return { ...all, [hash]: { ...next, arrivedAt } };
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
    go,
    query,
    setQuery,
    details,
    setDetails,
    watched,
    sentQuotes,
    watchers,
  };
}

type Panel = ReturnType<typeof usePanel>;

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
  onWatch: (hash: string, next: Omit<Watched, "arrivedAt">) => void;
}>) {
  const { state, toAmount: reported, seenOnSource } = useBridgeRowStatus({
    row,
    sdk,
    onArrived,
    now: Date.now,
  });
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

function rowState(row: BridgeRow, watched: Watched | undefined): Readonly<{ state: TransferState; got: string | null }> {
  const state = row.state === "pending" ? (watched?.state ?? "pending") : row.state;
  const confirmed = watched?.state === "done" ? watched.toAmount : null;
  const amount = row.state === "done" ? row.toAmount ?? confirmed : confirmed;
  return { state, got: amount ? displayAmount(amount, row.toSymbol) : null };
}

function recentRows(rows: readonly BridgeRow[], watched: Panel["watched"]): BridgeRecentRow[] {
  return rows.map((row) =>
    recentRow({
      hash: row.hash,
      chain: row.chain,
      outbound: row.outbound === true,
      sent: displayAmount(row.fromAmount, row.fromSymbol),
      ...rowState(row, watched[row.hash]),
    }),
  );
}

function statusView(row: BridgeRow, panel: Panel, now: number): BridgePanelView {
  const watched = panel.watched[row.hash];
  const sent = panel.sentQuotes.get(row.hash);
  const { state, got } = rowState(row, watched);
  const view = statusStep({
    hash: row.hash,
    chain: row.chain,
    outbound: row.outbound === true,
    sent: displayAmount(row.fromAmount, row.fromSymbol),
    state,
    got,
    seenOnSource: watched?.seenOnSource === true,
    startedAt: Date.parse(row.at),
    arrivedAt: watched?.arrivedAt ?? null,
    etaSeconds: sent?.eta ?? null,
    fee: sent?.fee ?? null,
    estimate: sent?.estimate ?? null,
    href: explorerLink(row.hash),
    now,
    refundedTo: refundPlace(row),
  });
  return {
    ...view,
    announce: state === "done" && got ? `Arrived: ${got}.` : "",
  };
}

/** Shows a just-sent bridge's status card once Mayan has its hash, and keeps what its quote said. */
function useShowSent(hash: string | undefined, panel: Panel, quote: SentQuote) {
  const shownHash = useRef<string | undefined>(undefined);
  const latest = useRef(quote);
  useEffect(() => {
    latest.current = quote;
  });
  const { go, sentQuotes } = panel;
  useEffect(() => {
    if (!hash || shownHash.current === hash) return;
    shownHash.current = hash;
    if (!sentQuotes.has(hash)) sentQuotes.set(hash, latest.current);
    go({ kind: "status", hash });
    // `go` is a fresh closure each render; the hash alone decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
}

function walletChoices(card: BridgeCardView, kind: "evm" | "solana"): WalletChoice[] {
  const { current, options } = card.form.wallets.sources[kind];
  return options.map((option) => ({
    id: option.id,
    name: option.name,
    address: option.address,
    current: option.id === current?.id,
  }));
}

function flip(card: BridgeCardView) {
  // The V1 flip restores focus only when its own button had it; this panel's flip keeps its own focus.
  card.onFlip({
    currentTarget: null,
  } as unknown as MouseEvent<HTMLButtonElement>);
}

function Inbound({ card, flippedRef, blast, onDone }: DirectionProps) {
  const form = useBridgeForm(card.form);
  const panel = usePanel(card.form.sdk, card.form.onArrived);
  const { selection, reads, send, action } = form;
  // The board opens on paying USDC for SUI (the V1 card starts on the chain's native coin).
  const opened = useRef(false);
  const { chooseToken, setToIndex } = form;
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const usdc = selection.info.tokens.find((option) => option.symbol === "USDC");
    if (!usdc) return;
    chooseToken(usdc);
    setToIndex(0);
  }, [chooseToken, setToIndex, selection.info]);
  const { chain, info, token, to } = selection;
  const facts = reads.facts;
  useShowSent(send.transfer?.hash, panel, {
    fee: facts?.fee ?? null,
    eta: reads.shown?.etaSeconds ?? null,
    estimate: facts ? `${facts.amount} ${to.symbol}` : null,
  });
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
    onPick: (key) => {
      if (panel.screen.kind === "pick" && panel.screen.side === "get") form.changed(form.setToIndex)(key === "USDC" ? 1 : 0);
      else {
        const next = (tokens.data ?? info.tokens).find((option) => option.mayan === key);
        if (next) form.changed(form.chooseToken)(next);
      }
      panel.go(FORM);
    },
    onWallet: (key) => {
      if (key === OTHER_WALLET) card.form.wallets.connect(info.kind);
      else form.changed((id: string) => card.form.wallets.choose(info.kind, id))(key);
      panel.go(FORM);
    },
    onAmount: form.changed(form.setAmount),
    onMax: () => {
      if (form.balance !== undefined) form.changed(form.setAmount)(presetField(form.balance, token, "max"));
    },
    onPickPay: () => panel.go({ kind: "pick", side: "pay" }),
    onPickGet: () => panel.go({ kind: "pick", side: "get" }),
    onFlip: () => {
      if (card.reverse) flip(card);
    },
    onPress: () => {
      if (action.kind === "connect") panel.go({ kind: "wallets" });
      else form.press();
    },
    onDetails: () => panel.setDetails((open) => !open),
    onRecent: (hash) => panel.go({ kind: "status", hash }),
    onStatusButton: () => {
      const done = shownRow && panel.watched[shownRow.hash]?.state === "done";
      send.clearTransfer();
      panel.go(FORM);
      if (done) onDone?.();
      else focusBridgeField("amount");
    },
  };

  const view = inboundView(form, card, panel, {
    tokens: tokens.data,
    shownRow,
    now,
    wallet,
    blast,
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

type InboundExtras = Readonly<{
  tokens: readonly import("../../bridge/bridge-model.ts").SourceToken[] | undefined;
  shownRow: BridgeRow | undefined;
  now: number;
  wallet: Readonly<{ name: string; address: string }> | null;
  /** The Blast wallet the coins land in. */
  blast: string | null;
  /** Sui to another chain is on here (dev origin or flag): otherwise the flip stays off. */
  reverse: boolean;
}>;

function inboundView(form: BridgeFormView, card: BridgeCardView, panel: Panel, extras: InboundExtras): BridgePanelView {
  const { selection } = form;
  const { chain, info, token, to } = selection;
  const busy = form.send.busy;
  const announce = busy && form.send.transfer ? `Confirm in ${extras.wallet?.name ?? "your wallet"}.` : "";
  if (extras.shownRow) return statusView(extras.shownRow, panel, extras.now);
  if (panel.screen.kind === "wallets")
    return {
      ...walletsStep(chain, true, walletChoices(card, info.kind), false),
      announce,
    };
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
              tokens: DESTINATIONS.map((option) => ({
                key: option.symbol,
                symbol: option.symbol,
                logo: option.logo,
              })),
              current: to.symbol,
              held: "",
            },
      ),
      announce,
    };
  }
  return { ...formStep(inboundForm(form, panel, extras)), announce };
}

function inboundUsd(form: BridgeFormView): Readonly<{ pay: number | null; get: number | null }> {
  const shown = form.reads.shown;
  const crossChain = shown?.blinkQuote?.crossChain;
  const pay = shown ? (quoteFacts(shown, form.selection.token).amountInUsd ?? null) : null;
  const out = Number(crossChain?.amountOutUsdMicros ?? 0);
  return { pay, get: out > 0 ? out / 1e6 : null };
}

function inboundLine(form: BridgeFormView): FormInputs["line"] {
  const { facts } = form.reads;
  const { to } = form.selection;
  if (form.amountError) return { text: plainLine(form.amountError), err: true };
  /* Outbound says this; inbound only changed the button label, which left the two directions wording
     the same refusal differently and the worst case on screen for an amount the trader cannot send. */
  if (form.action.kind === "short") return { text: `Not enough ${form.selection.token.symbol}.`, err: true };
  if (form.send.rateChanged && facts)
    return {
      text: form.reads.shown && estimatesBridgeInReceipt(form.reads.shown)
        ? `Rate moved. Estimated after fees: ${facts.minimum} ${to.symbol}.`
        : `Rate moved. You now get at least ${facts.minimum} ${to.symbol}.`,
      err: false,
    };
  const line = form.message.line;
  if (line && line.tone !== "busy")
    return {
      text: plainLine(line.text),
      err: line.tone === "error" || line.tone === "short",
    };
  return { text: "", err: false };
}

function inboundLabel(form: BridgeFormView, extras: InboundExtras): string {
  const { info, token } = form.selection;
  switch (form.action.kind) {
    case "busy":
      return form.send.transfer ? `Confirm in ${extras.wallet?.name ?? "your wallet"}` : "Sending";
    case "enter":
      return "Enter an amount";
    case "short":
      return `Not enough ${token.symbol}`;
    case "quoting":
      return "Getting rate";
    case "bridge":
      return `Bridge ${form.amount} ${token.symbol}`;
    default:
      return actionLabel(form.action, info, token);
  }
}

function inboundDetails(form: BridgeFormView): FormInputs["details"] {
  const { facts, shown } = form.reads;
  const { token, to, info } = form.selection;
  if (!facts || !shown) return null;
  const quoted = quoteFacts(shown, token);
  const per = quoted.amountIn && quoted.expectedAmountOut ? quoted.amountIn / quoted.expectedAmountOut : null;
  return {
    rate: per === null ? "" : `1 ${to.symbol} = ${amountText(per, token.decimals)} ${token.symbol}`,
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
  const pending = form.pending !== null || form.switchingNetwork;
  return {
    into: true,
    chain,
    pay: { symbol: token.symbol, logo: token.logo, chain },
    get: { symbol: to.symbol, logo: to.logo, chain: "sui" },
    amount: form.amount,
    balance: balance === undefined ? null : bridgeBalanceText(balance, token.decimals),
    max: balance !== undefined && presetField(balance, token, "max") !== "0" && !form.inputsDisabled,
    invalid: Boolean(form.amountError) || form.insufficient,
    payUsd: form.amount ? usd.pay : null,
    out: reads.facts?.amount ?? null,
    outUsd: reads.facts ? usd.get : null,
    quoting: reads.waiting && !reads.facts && !form.error,
    // Inbound quotes a Mayan fee as its own figure, so the row is there from the first rate.
    fees: true,
    wallet: extras.wallet,
    blast: extras.blast,
    route:
      reads.facts || (reads.waiting && !form.error)
        ? {
            type: reads.shown?.type ?? null,
            eta: reads.shown?.etaSeconds ?? null,
          }
        : null,
    line: inboundLine(form),
    action: {
      label: inboundLabel(form, extras),
      /* The same rule as outbound: no worst case on screen, nothing to press. */
      off: form.switchingNetwork || actionDisabled(form.action) || (form.action.kind === "bridge" && !form.reads.facts),
      busy: pending,
    },
    locked: form.inputsDisabled,
    flipOff: form.locked || !extras.reverse,
    details: inboundDetails(form),
    detailsOpen: panel.details,
    recent: recentRows(form.rows, panel.watched),
  };
}

function Outbound({ card, flippedRef, blast, coins, onDone }: DirectionProps & Pick<BridgeLiveProps, "coins">) {
  const form = useBridgeOut({
    ...card.form,
    chainChoice: card.form.chainChoice,
    onFlip: card.onFlip,
  });
  const panel = usePanel(card.form.sdk, card.form.onArrived);
  useShowSent(form.transfer?.hash, panel, {
    fee: null,
    eta: null,
    estimate: form.estimated ? `${form.estimated} ${form.output.symbol}` : null,
  });
  const shownRow = panel.screen.kind === "status" ? form.rows.find((row) => panel.screen.kind === "status" && row.hash === panel.screen.hash) : undefined;
  const now = useNow(shownRow !== undefined);
  const { info } = form;

  const on: BridgeViewActions = {
    ...BRIDGE_IDLE,
    onBack: () => panel.go(FORM),
    onChain: (key) => {
      form.edit(() => card.form.chainChoice.choose(key as BridgeChain));
      panel.setQuery("");
    },
    onQuery: panel.setQuery,
    onPick: (key) => {
      if (panel.screen.kind === "pick" && panel.screen.side === "get") form.edit(() => form.setTo(key === "USDC" ? "USDC" : "native"));
      else
        form.edit(() => {
          form.setFrom(key === "USDC" ? "USDC" : "SUI");
          form.setAmount("");
        });
      panel.go(FORM);
    },
    onWallet: (key) => {
      if (key === OTHER_WALLET) card.form.wallets.connect(info.kind);
      else form.edit(() => card.form.wallets.choose(info.kind, key));
      panel.go(FORM);
    },
    onAmount: (text) => form.edit(() => form.setAmount(text)),
    onMax: () => {
      if (form.balance.status !== "ready") return;
      const { atoms } = form.balance;
      form.edit(() => form.setAmount(bridgeAmountField(sellPresetAtoms("max", { atoms, decimals: form.input.decimals }), form.input.decimals)));
    },
    onPickPay: () => panel.go({ kind: "pick", side: "pay" }),
    onPickGet: () => panel.go({ kind: "pick", side: "get" }),
    onFlip: () => flip(card),
    onPress: () => {
      if (!form.retryQuote && card.form.signedIn && !form.wallet) panel.go({ kind: "wallets" });
      else form.onPress();
    },
    onDetails: () => panel.setDetails((open) => !open),
    onRecent: (hash) => panel.go({ kind: "status", hash }),
    onStatusButton: () => {
      const done = shownRow && panel.watched[shownRow.hash]?.state === "done";
      panel.go(FORM);
      if (done) onDone?.();
      else focusBridgeField("amount");
    },
  };

  const view = shownRow ? statusView(shownRow, panel, now) : outboundView(form, card, panel, { blast, holds: holdsOf(coins) });
  const { feeReview } = form;
  return (
    <>
      <PrivyCoinSignerBridge onChange={form.onPrivy} />
      {form.pending && (view.step === "form" || shownRow?.hash === form.pending.digest) ? (
        <PendingBridgeOut form={form} pending={form.pending} />
      ) : null}
      <BridgeView flippedRef={flippedRef} on={on} view={view} />
      {panel.watchers(form.rows)}
      {feeReview ? (
        <BridgeFeeSheet
          onBack={() => form.setFeeOpen(false)}
          onClosed={() => form.setFeeReview((active) => (active === feeReview ? null : active))}
          onSend={() => {
            form.setFeeOpen(false);
            if (feeReview.key === form.key) void form.send(feeReview);
          }}
          open={form.feeOpen && feeReview.key === form.key}
        />
      ) : null}
    </>
  );
}

type OutboundExtras = Readonly<{ blast: string | null; holds: Readonly<Record<string, string>> }>;

/** What the wallet's own SUI and USDC hold, by the picker's keys. Matched on the coin's identity: any coin can call itself USDC. */
function holdsOf(coins: BridgeLiveProps["coins"]): OutboundExtras["holds"] {
  return Object.fromEntries((coins ?? []).flatMap((coin) => {
    const symbol = coin.key === "sui" ? "SUI" : coin.key === "usdc" ? "USDC" : null;
    return symbol ? [[symbol, `${bridgeBalanceText(coin.atoms, coin.decimals)} ${symbol}`]] : [];
  }));
}

function outboundView(form: BridgeOutView, card: BridgeCardView, panel: Panel, extras: OutboundExtras): BridgePanelView {
  const { chain, info, from } = form;
  const announce = form.step ?? "";
  if (panel.screen.kind === "wallets")
    return {
      ...walletsStep(chain, false, walletChoices(card, info.kind), false),
      announce,
    };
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
              tokens: DESTINATIONS.map((option) => ({
                key: option.symbol,
                symbol: option.symbol,
                logo: option.logo,
              })),
              current: from,
              holds: extras.holds,
              held: form.balance.status === "ready" ? `${bridgeBalanceText(form.balance.atoms, form.input.decimals)} ${from}` : "",
            },
      ),
      announce,
    };
  }
  return { ...formStep(outboundForm(form, card, panel, extras.blast)), announce };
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

function outboundForm(form: BridgeOutView, card: BridgeCardView, panel: Panel, blast: string | null): FormInputs {
  const { chain, info, from, output } = form;
  const wallet = form.source.current;
  const atoms = form.balance.status === "ready" ? form.balance.atoms : null;
  const outLogo = form.to === "native" ? info.tokens[0].logo : info.tokens[1].logo;
  return {
    into: false,
    chain,
    pay: {
      symbol: from,
      logo: from === "SUI" ? DESTINATIONS[0].logo : DESTINATIONS[1].logo,
      chain: "sui",
    },
    get: { symbol: output.symbol, logo: outLogo, chain },
    amount: form.amount,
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
    route: !form.quoteIssue && (form.estimated || form.quote.isFetching) ? { type: null, eta: null } : null,
    line: outboundLine(form, card.form.signedIn),
    action: {
      label: form.step ?? form.actionLabel,
      off: form.locked || form.disableSend || (!form.retryQuote && Boolean(form.ask) && !form.estimated),
      busy: form.busy,
    },
    locked: form.locked,
    flipOff: form.locked,
    details: outboundDetails(form),
    detailsOpen: panel.details,
    recent: recentRows(form.rows, panel.watched),
  };
}

function outboundLine(form: BridgeOutView, signedIn: boolean): FormInputs["line"] {
  if (form.pending) return { text: "", err: false };
  if (form.quoteIssue) return { text: plainLine(form.quoteIssue.text), err: true };
  if (form.notice) return { text: plainLine(form.notice), err: true };
  if (form.amountError) return { text: plainLine(form.amountError), err: true };
  if (form.short) return { text: `Not enough ${form.from}.`, err: true };
  if (!signedIn || !form.wallet) return { text: "", err: false };
  const ready = bridgeOutReadyLine(form);
  if (ready && form.ask) return { text: plainLine(ready), err: false };
  return { text: "", err: false };
}
