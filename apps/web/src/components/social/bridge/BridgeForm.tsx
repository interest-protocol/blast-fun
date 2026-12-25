"use client";

import { beforeTransaction, fromPress, type TransactionPress } from "#web/components/social/transaction-delay.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { track } from "@vercel/analytics";
import clsx from "clsx";
import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEventHandler, type ReactNode, type Ref } from "react";

import type { Quote } from "@mayanfinance/swap-sdk";

import { NO_VALUE } from "@blast/core/web/format.ts";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import type { BridgeMainAction } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import { OwnAmount } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { useSheetOpen } from "#web/components/blast-ui/Sheet.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "#web/components/social/SignInGate.tsx";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { PublicError } from "#web/lib/errors.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { typedPreset } from "../trade/trade-ticket.ts";
import coinStyles from "../coins/coins.module.css";

import { BRIDGE_CHAINS, type BridgeChain } from "./bridge-config.ts";
import { bridgeInReceipt, bridgeInReceiptText, estimatesBridgeInReceipt, guardQuote, quoteFacts, refundsOnSui, type BridgeRequest } from "./bridge-guard.ts";
import {
  parseBridgeAmount,
  BALANCE_FAILED_TEXT,
  bridgeAction,
  bridgeBalanceText,
  type BridgeAction,
  type CardLine,
  cardLine,
  lineSignature,
  solanaTransactionUrl,
  CHAINS,
  bridgeDestinations,
  exceedsBalance,
  isPausedError,
  PAUSED_TEXT,
  presetField,
  QUOTE_FAILED_TEXT,
  quoteErrorText,
  amountText,
  quoteRows,
  SEND_FAILED_TEXT,
  SEND_UNSECURED_TEXT,
  sourceAddressKey,
  type ChainInfo,
  type DestinationToken,
  type QuoteRows,
  type SourceToken,
  unconfirmedSendText,
  usdBand,
} from "./bridge-model.ts";
import { explorerLink, mergeRows, pressSignal, type BridgeRow, type BridgeSdk, type EvmWallet, type SolanaWallet, type SourceWallet } from "./bridge-sdk.ts";
import { bridgeInButton, shortNote } from "./bridge-button.ts";
import { BridgeDirection } from "./BridgeDirection.tsx";
import { ChainChoice } from "./ChainChoice.tsx";
import styles from "./bridge.module.css";
import { BridgeLogo } from "./BridgeLogo.tsx";
import { BridgeFeeSheet } from "./BridgeFeeSheet.tsx";
import { BridgeQuoteLoading, BridgeQuoteSummary, type BridgeQuoteDetails } from "./BridgeQuoteSummary.tsx";
import { BridgeTransferProgress, type BridgeTransfer, type BridgeTransferTerms } from "./BridgeTransferProgress.tsx";
import { clearEvmSubmission, evmSubmission, readEvmSubmission, withEvmSubmissionLock } from "./evm-submission.ts";
import { useBridgeSubmissions, BridgeFooter, type OnArrived } from "./RecentBridges.tsx";
import { announceSendRecords, isSendRecordUnavailable, subscribeSendRecords } from "./send-record.ts";
import { SourceTokenPicker } from "./SourceTokenPicker.tsx";
import { readSolanaSubmission, solanaSubmissionSignature, withSolanaSubmissionLock } from "./solana-submission.ts";
import type { SourceKind } from "./source-wallets.ts";
import { SourceWalletMenu, type WalletOptions } from "./SourceWalletMenu.tsx";

/** The source chains' wallets: the one that pays for each kind, and how to change it. The Blast wallet is not one of them. */
export type BridgeWallets = Readonly<{
  evm: EvmWallet | null;
  solana: SolanaWallet | null;
  sources: Readonly<Record<SourceKind, WalletOptions>>;
  connect(kind: SourceKind): void;
  choose(kind: SourceKind, id: string): void;
  /** Bridge stops using the wallet of this kind it uses now. */
  disconnect(kind: SourceKind): void;
}>;

export type BridgeChainChoice = Readonly<{
  chain: BridgeChain;
  choose: (chain: BridgeChain) => void;
  switchNetwork?: () => void;
  switching?: boolean;
  networkError?: string | null;
}>;

export type BridgeFormProps = Readonly<{
  sdk: BridgeSdk;
  wallets: BridgeWallets;
  /** The Blast account's Sui address; null while it loads or when signed out. */
  blastAddress: string | null;
  signedIn: boolean;
  onSignIn: () => void;
  /** A bridge this card watched has arrived: refresh balances, say so once. */
  onArrived: OnArrived;
  now?: () => number;
  flipRef?: Ref<HTMLButtonElement>;
  onFlip?: MouseEventHandler<HTMLButtonElement>;
  chainChoice?: BridgeChainChoice;
}>;

const QUOTE_DEBOUNCE_MS = 400;
const QUOTE_FRESH_MS = 60_000;
const BALANCE_FRESH_MS = 60_000;
/** Ours: the history list is not in Mayan's docs, and is only re-asked while it lacks a hash this tab just sent. */
const INDEXING_POLL_MS = 5_000;
const INDEXING_WINDOW_MS = 60_000;
const PREPARING_TEXT = "Preparing bridge.";
const BUSY_TEXT = "Confirm in your wallet.";
const CHECKING_TEXT = "Checking Solana transfer.";
/** A wallet No is the person's own choice: a quiet note, and the button stays Bridge. */
const CANCELLED_TEXT = "Cancelled in your wallet. Nothing was sent.";

/**
 * Retry only what may pass on a second try: network and server errors, never a
 * rate limit (the SDK drops the HTTP status; a refused quote carries `data`, a
 * server error does not).
 */
function retryable(error: unknown): boolean {
  if (isPausedError(error)) return false;
  const { message } = (error ?? {}) as { message?: unknown };
  if (error instanceof Error) return error instanceof TypeError || message === "Internal server error";
  // The SDK throws plain objects. Every refusal, a 429 too, has a `data` key, even an empty one;
  // Mayan's own 5xx answer has none.
  return typeof message === "string" && !("data" in (error as object));
}

/** The wallet said no: back to the button, no banner. */
function rejected(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 4001 || code === "ACTION_REJECTED" || (typeof message === "string" && /user (rejected|denied|declined|cancell?ed)/i.test(message));
}

type Selection = Readonly<{ chain: BridgeChain; info: ChainInfo; token: SourceToken; to: DestinationToken }>;

type ReadArgs = Readonly<{
  sdk: BridgeSdk;
  selection: Selection;
  wallet: SourceWallet | null;
  blastAddress: string | null;
  atoms: bigint | null;
  paused: boolean;
  onPaused: (error: unknown) => void;
  /** When an EVM send that got no clear answer was asked, ms. */
  unconfirmedAt: number | null;
}>;

/** Mayan's quote for what is typed, the source balance, the router allowance and the Blast address's history. */
function useBridgeReads(args: ReadArgs) {
  const quoted = useBridgeQuote(args);
  const source = useSourceReads(args, quoted);
  const history = useBridgeHistory(args.sdk, args.blastAddress, args.unconfirmedAt);
  const { token, to } = args.selection;
  const facts = quoted.shown ? quoteRows(quoteFacts(quoted.shown, token), token, to) : null;
  const refreshing = facts !== null && (quoted.quote.isFetching || quoted.typing);
  const retryHistory = history.isError && !history.isFetching ? () => { void history.refetch(); } : undefined;
  return { ...quoted, ...source, facts, refreshing, history, retryHistory };
}

/** Mayan's quote for the settled amount, bound to the source wallet and the Blast address once both are known. */
function useBridgeQuote({ sdk, selection, wallet, blastAddress, atoms, paused, onPaused, unconfirmedAt }: ReadArgs) {
  const { chain, token, to } = selection;
  const typed = atoms?.toString() ?? null;
  const settled = useDebouncedValue(typed, QUOTE_DEBOUNCE_MS);
  const typing = settled !== typed;
  const canQuote = !paused && unconfirmedAt === null && typed !== null;
  // A bound quote names the source wallet and the Blast address.
  const swapper = wallet && blastAddress ? wallet.address : undefined;
  const destination = swapper ? blastAddress! : undefined;
  const quoteKey = ["bridge", "quote", chain, token.mayan, settled, to.coinType, swapper ?? null, destination ?? null] as const;
  const quote = useQuery({
    queryKey: quoteKey,
    queryFn: async () => {
      try {
        return await sdk.quote({ chain, token, to, amountIn64: settled!, swapper, destination });
      } catch (error) {
        if (isPausedError(error)) onPaused(error);
        throw error;
      }
    },
    // While a send may be on its way, the numbers stay and nothing is asked again: each bound quote opens an order.
    enabled: canQuote && !typing,
    // No interval: each bound quote opens an order at Mayan. A stale one is re-asked when the tab returns.
    staleTime: QUOTE_FRESH_MS,
    refetchOnWindowFocus: true,
    // Only the amount may differ. Never show a previous pair's amounts under a new coin.
    placeholderData: (previous, query) => (
      query?.queryKey.every((part, index) => index === 4 || part === quoteKey[index]) ? previous : undefined
    ),
    retry: (count, error) => count < 3 && retryable(error),
    retryDelay: (attempt) => 1000 * 2 ** attempt,
  });
  const shown: Quote | undefined = atoms === null ? undefined : quote.data;
  const current = shown !== undefined && !quote.isPlaceholderData && !typing;
  const waiting = canQuote && (typing || quote.isFetching);
  return { typing, waiting, quote, quoteKey, shown, current, settled, bound: swapper !== undefined };
}

/** The source wallet's balance and, for an ERC-20 on the right chain, whether the router may spend the amount. */
function useSourceReads({ sdk, selection, wallet }: ReadArgs, { quote, settled, current, bound }: ReturnType<typeof useBridgeQuote>) {
  const { chain, info, token, to } = selection;
  const balanceKey = ["bridge", "balance", chain, token.mayan, wallet?.address ?? null] as const;
  const balance = useQuery({
    queryKey: balanceKey,
    queryFn: () => sdk.balance(chain, token, wallet!.address),
    enabled: wallet !== null,
    staleTime: BALANCE_FRESH_MS,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const evmWallet = wallet?.kind === "evm" ? wallet : null;
  const wrongChain = evmWallet !== null && evmWallet.chainId !== info.chainId;
  const allowanceKey = ["bridge", "allowance", chain, token.mayan, evmWallet?.address ?? null, settled, to.coinType, quote.data?.type ?? null] as const;
  const allowance = useQuery({
    queryKey: allowanceKey,
    queryFn: () => sdk.allowanceEnough(quote.data!, evmWallet!, chain),
    enabled: evmWallet !== null && !token.native && !wrongChain && current && bound,
    staleTime: Infinity,
    retry: 1,
  });
  return { balance, balanceKey, evmWallet, wrongChain, allowance, allowanceKey };
}

function recentSubmissionKey(blastAddress: string) {
  return `blast:bridge-submissions:${blastAddress.toLowerCase()}`;
}

/** Tab-local index hints expire after one minute. Mayan supplies all amounts and status. */
function recentSubmissions(blastAddress: string) {
  const cutoff = Date.now() - INDEXING_WINDOW_MS;
  return (readBrowserStorage("session", recentSubmissionKey(blastAddress)) ?? "").split(",").flatMap((entry) => {
    const [at, hash] = entry.split(":");
    return Number(at) > cutoff && hash ? [{ at, hash }] : [];
  });
}

function rememberSubmission(blastAddress: string, hash: string) {
  const existing = recentSubmissions(blastAddress);
  if (existing.some((entry) => entry.hash === hash)) return;
  const recent = [{ at: Date.now(), hash }, ...existing].slice(0, 5);
  writeBrowserStorage("session", recentSubmissionKey(blastAddress), recent.map((entry) => `${entry.at}:${entry.hash}`).join(","));
}

function forgetSubmission(blastAddress: string, hash: string) {
  const remaining = recentSubmissions(blastAddress).filter((entry) => entry.hash !== hash);
  writeBrowserStorage("session", recentSubmissionKey(blastAddress), remaining.map((entry) => `${entry.at}:${entry.hash}`).join(","));
}

/** Bridges Mayan lists for the Blast address. */
export function useBridgeHistory(sdk: BridgeSdk, blastAddress: string | null, unconfirmedAt: number | null) {
  return useQuery({
    queryKey: ["bridge", "history", blastAddress],
    queryFn: () => sdk.history(blastAddress!),
    enabled: blastAddress !== null,
    // Read on open. Only tabs with a recent submission not listed yet, or one a wallet left unconfirmed, read again.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      // A send with no clear answer has no hash to wait for: look for the minute Mayan may take to list it.
      if (unconfirmedAt !== null && Date.now() - unconfirmedAt < INDEXING_WINDOW_MS) return INDEXING_POLL_MS;
      const listed = query.state.data ?? [];
      return blastAddress && recentSubmissions(blastAddress).some(({ hash }) => !listed.some((row) => row.hash === hash)) ? INDEXING_POLL_MS : false;
    },
    retry: 1,
  });
}

type SendKeys = Readonly<{ quoteKey: readonly unknown[]; allowanceKey: readonly unknown[]; balanceKey: readonly unknown[] }>;

function sendLockMessage(): string {
  return navigator.locks ? SEND_UNSECURED_TEXT : "Check pending sends, then use another browser. Code: bridge_send_unsecured.";
}

/** The record of a send from this wallet whose outcome is not known yet. */
function openSend({ kind, address }: SourceWallet) {
  return kind === "solana" ? readSolanaSubmission(address) : readEvmSubmission(address);
}

/** `row` in front, unless its send is already listed. */
function withRow(rows: readonly BridgeRow[], row: BridgeRow): readonly BridgeRow[] {
  return rows.some((known) => known.hash === row.hash) ? rows : [row, ...rows];
}

/** Show a new route, a change in receipt terms or a lower amount and ask again. */
function quoteNeedsReview(fresh: Quote, agreed: Quote | undefined) {
  return agreed !== undefined && (
    fresh.type !== agreed.type ||
    estimatesBridgeInReceipt(fresh) !== estimatesBridgeInReceipt(agreed) ||
    bridgeInReceipt(fresh) < bridgeInReceipt(agreed)
  );
}

/** A send waiting on the second press: the estimate that was shown before the fee review. */
type FeeReview = Readonly<{ inputs: string; agreed: Quote; ask: BridgeRequest; source: SourceWallet; amount: string }>;

/** The wallets on the card, and what they still have on the way. */
type SendAccounts = Readonly<{
  /** The wallet app and its address: two apps can hold one address. */
  sourceId: string | null;
  blastAddress: string | null;
  /** The saved record of an EVM send with no clear answer, from any tab. */
  held: string | null;
  solanaAddress: string | null;
  /** The Solana send still pending, from any tab. */
  solanaSignature: string | null;
}>;

/** What the card says about the last press, while that still concerns the wallet, account and inputs on it. */
function useSendNotes({ inputs, sourceId, blastAddress, held, solanaAddress, solanaSignature }: SendAccounts & Readonly<{ inputs: string }>) {
  const [failure, setFailure] = useState<Readonly<{ text: string; record: string | null; accounts: string }> | null>(null);
  // The inputs for a fresh route or lower rate that needs review.
  const [rateChangedFor, setRateChangedFor] = useState<string | null>(null);
  // The inputs of the send the wallet said no to; new inputs or the next press clear it.
  const [cancelledFor, setCancelledFor] = useState<string | null>(null);
  const [solanaNotice, setSolanaNotice] = useState<Readonly<{ address: string; text: string; error: boolean; signature: string | null }> | null>(null);
  // A newer send ends what was said about an older one, for good.
  if (solanaSignature && solanaNotice && solanaNotice.signature !== solanaSignature) setSolanaNotice(null);
  /** The wallet that sends and the account that receives. */
  const accounts = [sourceId, blastAddress].join("|");
  /** The send from this wallet that is not settled, from any tab. */
  const record = held ?? solanaSignature;
  // A send recorded since the press began leads: that press's failure must not hide its warning.
  // It says nothing about another wallet or account either.
  if (failure && (failure.record !== record || failure.accounts !== accounts)) setFailure(null);
  const began = useRef({ record, accounts });
  const setFailed = (text: string) => setFailure({ text, ...began.current });
  const dismissFailed = () => {
    setFailure(null);
    setSolanaNotice(null);
  };
  /** A press starts: what it says later is about this wallet, account and record. */
  const begin = () => {
    began.current = { record, accounts };
    setCancelledFor(null);
    dismissFailed();
  };
  const notice = solanaNotice?.address === solanaAddress ? solanaNotice : null;
  return {
    failed: failure?.text ?? (notice?.error ? notice.text : null),
    solanaNotice: notice?.error ? null : notice,
    rateChanged: rateChangedFor === inputs,
    cancelled: cancelledFor === inputs,
    begin, setFailed, setSolanaNotice, setRateChangedFor, setCancelledFor, dismissFailed,
  };
}

/** One press at a time: it starts, asks the wallet, and ends. */
function useBridgePress({ inputs, sourceId, solanaAddress, solanaSignature, notes, onPaused }: Pick<SendAccounts, "sourceId" | "solanaAddress" | "solanaSignature"> & Readonly<{
  inputs: string;
  notes: ReturnType<typeof useSendNotes>;
  onPaused: (error: unknown) => void;
}>) {
  const { begin, setFailed, setSolanaNotice, setCancelledFor } = notes;
  const queryClient = useQueryClient();
  const [walletPending, setWalletPending] = useState(false);
  const latest = useRef({ solana: solanaAddress, inputs });
  useLayoutEffect(() => { latest.current = { solana: solanaAddress, inputs }; }, [solanaAddress, inputs]);
  const running = useRef(false);
  // The person's no in the wallet, or a press that may no longer open one: neither is a failure.
  const ended = useRef(false);
  // Closing the sheet or changing the source wallet aborts any wallet request that has not started,
  // including one the SDK is still preparing. The closing animation keeps the card mounted.
  const sheetOpen = useSheetOpen();
  const life = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, [sheetOpen, sourceId]);
  /** False once the card shows other coins, another amount or another wallet than at this press. */
  const inputsShown = () => latest.current.inputs === inputs;
  const solanaShown = (address: string) => latest.current.solana === address;
  /** For the SDK, which prepares a while and asks `gone` right before each wallet request. */
  const whileWanted = (gone: () => boolean) => pressSignal(gone, () => { ended.current = true; });

  // One wallet step at a time; its pending state is the card's busy state.
  const step = useMutation({
    mutationFn: ({ work, press }: Readonly<{ work: (press: AbortSignal) => Promise<void>; press: AbortSignal; switching?: boolean; checkingAddress?: string }>) => work(press),
    // Run now even offline: the quote fails with its copy, instead of pausing and prompting the wallet on reconnect.
    networkMode: "always",
    onError: (error, { checkingAddress, press }) => {
      if (press.aborted || ended.current) return;
      console.error("Bridge failed", error);
      const lockError = isSendRecordUnavailable(error) ? sendLockMessage() : null;
      if (checkingAddress) {
        if (solanaShown(checkingAddress)) {
          setSolanaNotice({ address: checkingAddress, text: lockError ?? "Couldn’t check Solana. Try again. Code: bridge_solana_status_failed.", error: true, signature: solanaSignature });
        }
        return;
      }
      if (lockError) {
        setFailed(lockError);
        return;
      }
      if (isPausedError(error)) onPaused(error);
      setFailed(isPausedError(error) ? PAUSED_TEXT : error instanceof PublicError ? error.message : SEND_FAILED_TEXT);
    },
    // An approval or a bridge spends from the source wallet, gas included.
    // Not awaited, so the button frees up before the balance comes back.
    onSuccess: (_result, { checkingAddress }) => {
      if (!checkingAddress) void queryClient.invalidateQueries({ queryKey: ["bridge", "balance"] });
    },
    onSettled: () => { running.current = false; },
  });
  const run = (work: (press: AbortSignal) => Promise<void>, options: Readonly<{ switching?: boolean; checkingAddress?: string }> = {}) => {
    // The ref also stops a second press that lands before the busy render.
    // The sheet still draws the card while it closes: a key press then starts nothing.
    const press = life.current?.signal;
    if (running.current || !press || press.aborted) return;
    running.current = true;
    ended.current = false;
    begin();
    step.mutate({ work, press, ...options });
  };
  /** A press that asks the wallet for a transaction. Until then Escape stops it, as closing the card does. */
  const runTransaction = (work: (press: TransactionPress) => Promise<void>) => run((card) => fromPress((press) => {
    press.signal.addEventListener("abort", () => { ended.current = true; }, { once: true });
    card.addEventListener("abort", () => press.abort(), { once: true });
    return work(press);
  }));
  const walletStep = async <Result,>(work: () => Promise<Result>) => {
    setWalletPending(true);
    try {
      const result = await work();
      setWalletPending(false);
      return result;
    } catch (error) {
      setWalletPending(false);
      if (rejected(error)) {
        ended.current = true;
        setCancelledFor(inputs);
      }
      throw error;
    }
  };

  const waitingText = walletPending ? BUSY_TEXT : PREPARING_TEXT;
  return {
    busy: step.isPending,
    switching: step.isPending && step.variables.switching === true,
    busyText: step.variables?.checkingAddress ? CHECKING_TEXT : waitingText,
    run, runTransaction, walletStep, whileWanted, inputsShown, solanaShown,
  };
}

/** Approve, switch and bridge: each re-asks Mayan for a bound quote and checks it before any wallet call. */
function useBridgeSend({ sdk, selection, keys, shown, now, onPaused, onSent, sourceId, blastAddress, held, solanaAddress, solanaSignature }: Readonly<{
  sdk: BridgeSdk;
  selection: Selection;
  keys: SendKeys;
  shown: Quote | undefined;
  now: () => number;
  onPaused: (error: unknown) => void;
  onSent: () => void;
}> & SendAccounts) {
  const { chain, info, token, to } = selection;
  const queryClient = useQueryClient();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const [feeReview, setFeeReview] = useState<FeeReview | null>(null);
  const [feeOpen, setFeeOpen] = useState(false);
  const [sent, setSent] = useBridgeSubmissions();
  const [transfer, setTransfer] = useState<BridgeTransfer | null>(null);
  const inputs = [...keys.quoteKey, sourceId].join("|");
  const notes = useSendNotes({ inputs, sourceId, blastAddress, held, solanaAddress, solanaSignature });
  const { setFailed, setSolanaNotice, setRateChangedFor } = notes;
  const { run, runTransaction, walletStep, whileWanted, inputsShown, solanaShown, ...state } = useBridgePress({ inputs, sourceId, solanaAddress, solanaSignature, notes, onPaused });
  /** True when no wallet may open for this press: the card closed, it shows other coins, another amount or another wallet, or the latest balance no longer covers the amount. */
  const abandoned = (ask: BridgeRequest, press: AbortSignal) => {
    if (press.aborted || !inputsShown()) return true;
    const balance = queryClient.getQueryData<bigint>(keys.balanceKey);
    return balance !== undefined && exceedsBalance(BigInt(ask.amountIn64), balance, token);
  };

  /** The guard that runs before a wallet call; a refusal says so on the card. */
  const guarded = (quote: Quote, ask: BridgeRequest): boolean => {
    const checked = guardQuote(quote, ask, now());
    if (checked.ok) return true;
    console.error("Bridge quote refused before signing", checked.reason);
    setFailed(QUOTE_FAILED_TEXT);
    return false;
  };

  // Quote errors get quote copy here; anything after this point gets the send copy in `run`.
  const freshQuote = async (ask: BridgeRequest, press: AbortSignal): Promise<Quote | null> => {
    let fresh: Quote;
    try {
      fresh = await sdk.quote({ chain, token, to, amountIn64: ask.amountIn64, swapper: ask.sourceAddress, destination: ask.blastAddress });
    } catch (error) {
      if (press.aborted) return null;
      if (isPausedError(error)) onPaused(error);
      console.error("Bridge quote failed before signing", error);
      setFailed(quoteErrorText(error, info, token, ask.amountIn64));
      return null;
    }
    if (press.aborted) return null;
    return guarded(fresh, ask) ? fresh : null;
  };

  const approve = (ask: BridgeRequest, source: EvmWallet) => runTransaction(async (press) => {
    // Another tab can start a send meanwhile. It settles before this wallet is asked for more.
    const gone = () => abandoned(ask, press.signal) || Boolean(openSend(source));
    const fresh = await freshQuote(ask, press.signal);
    if (!fresh) return;
    if (shown && fresh.type !== shown.type) {
      queryClient.setQueryData(keys.quoteKey, fresh);
      setRateChangedFor(inputs);
      return;
    }
    if (gone()) return;
    if (!await beforeTransaction("Approval", press.signal, press) || gone() || !guarded(fresh, ask)) return;
    await sdk.approve(fresh, ask, source, whileWanted(gone), walletStep);
    // The approval succeeded. If the read fails, refresh the saved allowance independently.
    try {
      queryClient.setQueryData(keys.allowanceKey, await sdk.allowanceEnough(fresh, source, chain));
    } catch {
      void queryClient.invalidateQueries({ queryKey: keys.allowanceKey, exact: true });
    }
  });

  /** A sent amount clears, unless another Solana wallet is shown by now. */
  const clearSentAmount = (source: SourceWallet) => {
    if (source.kind !== "solana" || solanaShown(source.address)) onSent();
  };

  /** Use the quote and any fee warning the person saw at the press. */
  const sendBridge = async (ask: BridgeRequest, source: SourceWallet, fromAmount: string, agreed: Quote | undefined, feeAccepted: boolean, press: TransactionPress) => {
    if (openSend(source)) return;
    const fresh = await freshQuote(ask, press.signal);
    if (!fresh) return;
    queryClient.setQueryData(keys.quoteKey, fresh);
    if (quoteNeedsReview(fresh, agreed)) {
      setRateChangedFor(inputs);
      return;
    }
    // This press accepted the new numbers, so the note goes even if the wallet then says no.
    setRateChangedFor(null);
    if (source.kind === "evm" && !token.native && !(await sdk.allowanceEnough(fresh, source, chain))) {
      queryClient.setQueryData(keys.allowanceKey, false);
      return;
    }
    // The wallet or the clock may have moved while the allowance was read.
    if (abandoned(ask, press.signal) || !guarded(fresh, ask)) return;
    if (!feeAccepted && estimatesBridgeInReceipt(fresh)) {
      setFeeReview({ inputs, agreed: fresh, ask, source, amount: fromAmount });
      setFeeOpen(true);
      return;
    }
    if (!await beforeTransaction("Bridge", press.signal, press) || abandoned(ask, press.signal) || !guarded(fresh, ask)) return;
    await sendQuotedBridge(fresh, ask, source, fromAmount, press.signal);
  };

  const sendQuotedBridge = async (fresh: Quote, ask: BridgeRequest, source: SourceWallet, fromAmount: string, press: AbortSignal) => {
    const sameViewer = captureViewer();
    const terms: BridgeTransferTerms = {
      send: { amount: fromAmount, asset: token, chain: info.label },
      receive: {
        asset: to, chain: "Sui", estimated: amountText(fresh.expectedAmountOut, to.decimals),
        floor: bridgeInReceiptText(fresh, to.decimals), mayChange: estimatesBridgeInReceipt(fresh),
      },
      sender: ask.sourceAddress,
      recipient: ask.blastAddress,
      etaSeconds: fresh.etaSeconds,
      fee: quoteRows(quoteFacts(fresh, token), token, to).fee,
    };
    setTransfer({ terms });
    let signedHash: string | undefined;
    let onTheWay = true;
    const recordHash = (hash: string) => {
      signedHash = hash;
      setTransfer({ terms, hash });
      rememberSubmission(ask.blastAddress, hash);
      setSent((rows) => withRow(rows, { hash, chain, fromAmount, fromSymbol: token.symbol, toAmount: null, toSymbol: to.symbol, state: "pending", refundOnSui: refundsOnSui(fresh), at: new Date(now()).toISOString() }));
    };
    try {
      const hash = await sdk.send(fresh, ask, source, recordHash, whileWanted(() => abandoned(ask, press)), walletStep);
      if (!signedHash) recordHash(hash);
    } catch (error) {
      if (!signedHash) setTransfer(null);
      if (source.kind === "evm" && readEvmSubmission(source.address)) {
        // The wallet may have sent it. The record holds the next send, and the card says so.
        console.error("The wallet gave no clear answer to the bridge send", error);
        queryClient.removeQueries({ queryKey: ["bridge", "allowance"] });
        return;
      }
      if (source.kind !== "solana" || !signedHash) throw error;
      onTheWay = false;
      console.error("Solana bridge submission could not be confirmed", error);
    }
    routeEvent(fresh, chain, token);
    clearSentAmount(source);
    // The arrival updates this toast (`BridgeCard`).
    if (signedHash && sameViewer()) toast(`Sending ${fromAmount} ${token.symbol} from ${info.label}`, {
      id: `bridge:${signedHash}`,
      sub: onTheWay ? "On the way to your Blast wallet" : "Solana has not confirmed it yet",
      transaction: { digest: signedHash, status: "pending" },
      href: explorerLink(signedHash),
    });
    // The send spent the allowance; the same amount again must check it afresh.
    queryClient.removeQueries({ queryKey: ["bridge", "allowance"] });
  };

  const submit = (ask: BridgeRequest, source: SourceWallet, amount: string, agreed: Quote | undefined, feeAccepted: boolean) => runTransaction((press) => {
    const lock = source.kind === "solana" ? withSolanaSubmissionLock : withEvmSubmissionLock;
    return lock(source.address, () => sendBridge(ask, source, amount, agreed, feeAccepted, press));
  });
  const bridge = (ask: BridgeRequest, source: SourceWallet, amount: string) => submit(ask, source, amount, shown, false);
  // The second press rechecks the quoted receipt.
  const confirmFee = () => {
    if (!feeReview || !feeOpen || feeReview.inputs !== inputs) return;
    setFeeOpen(false);
    submit(feeReview.ask, feeReview.source, feeReview.amount, feeReview.agreed, true);
  };

  const checkSolana = (address: string, blastAddress: string) => run(async (press) => {
    const result = await sdk.checkSolanaSubmission(address, press);
    if (!result) return;
    if (result.state === "failed") {
      forgetSubmission(blastAddress, result.signature);
      setSent((rows) => rows.filter((row) => row.hash !== result.signature));
    }
    if (press.aborted || !solanaShown(address)) return;
    if (result.state === "failed") {
      setSolanaNotice({ address, text: "Solana send failed. You can bridge again. Code: bridge_solana_not_sent.", error: true, signature: result.signature });
    } else if (result.state === "confirmed") {
      onSent();
      setSolanaNotice({ address, text: "Confirmed on Solana.", error: false, signature: result.signature });
      void queryClient.invalidateQueries({ queryKey: ["bridge", "history", blastAddress] });
      void queryClient.invalidateQueries({ queryKey: ["bridge", "balance", "solana"] });
    } else {
      setSolanaNotice({ address, text: "Solana hasn’t confirmed it yet.", error: false, signature: result.signature });
    }
  }, { checkingAddress: address });

  // Only the person can say what their wallet did. The lock refuses while a card still waits on that wallet.
  // The amount clears, so another send is typed again and a double press cannot make one.
  const checkedWallet = (address: string, saved: string) => run(() => withEvmSubmissionLock(address, async () => {
    // A newer send than the card shows (another tab's, its storage event not here yet): keep it held and draw it now.
    if (readEvmSubmission(address) !== saved) return announceSendRecords();
    clearEvmSubmission(address);
    onSent();
  }));

  const switchTo = (source: EvmWallet) => run(() => walletStep(() => source.switchChain(info.chainId!)), { switching: true });

  return {
    ...state,
    failed: notes.failed, dismissFailed: notes.dismissFailed, solanaNotice: notes.solanaNotice, rateChanged: notes.rateChanged, cancelled: notes.cancelled,
    sent, transfer, clearTransfer: () => setTransfer(null),
    approve, bridge, checkSolana, checkedWallet, switchTo,
    feeReview, feeOpen: feeOpen && feeReview?.inputs === inputs, confirmFee, dismissFee: () => setFeeOpen(false),
    clearFee: (closing: FeeReview) => setFeeReview((review) => review === closing ? null : review),
  };
}

/**
 * One `bridge_route` event per started bridge: Mayan's route, the source and a
 * coarse USD band (never an amount or a wallet), to measure how often amounts
 * near the BLINK cap come up.
 */
function routeEvent(quote: Quote, chain: BridgeChain, token: SourceToken) {
  try {
    track("bridge_route", { route: quote.type, source: `${chain}:${token.symbol}`, band: usdBand(quoteFacts(quote, token).amountInUsd) });
  } catch {
    // Analytics never breaks the card.
  }
}

/** The chain, coins and amount the user picked; a new coin starts with an empty amount. */
function useBridgeInputs(choice?: BridgeChainChoice) {
  const [localChain, setLocalChain] = useState<BridgeChain>(BRIDGE_CHAINS[0]);
  const chain = choice?.chain ?? localChain;
  const setChain = choice?.choose ?? setLocalChain;
  const [token, setToken] = useState<SourceToken>(() => CHAINS[chain].tokens[0]);
  const [toIndex, setToIndex] = useState<0 | 1>(0);
  const [amount, setAmount] = useState("");
  const info = CHAINS[chain];
  const selection: Selection = { chain, info, token, to: bridgeDestinations()[toIndex === 0 ? "SUI" : "USDC"] };
  const chooseChain = (next: BridgeChain) => {
    if (next === chain) return choice?.switchNetwork?.();
    const pinned = info.tokens.findIndex((item) => sourceAddressKey(chain, item.mayan) === sourceAddressKey(chain, token.mayan));
    const nextToken = CHAINS[next].tokens[pinned === 1 ? 1 : 0];
    setChain(next);
    setToken(nextToken);
    if (pinned < 0 || nextToken.symbol !== token.symbol) setAmount("");
  };
  const chooseToken = (next: SourceToken) => {
    if (next.mayan === token.mayan) return;
    setToken(next);
    setToIndex(next.mayan === info.tokens[1].mayan ? 1 : 0);
    setAmount("");
  };
  return { selection, toIndex, setToIndex, amount, setAmount, chooseChain, chooseToken };
}

type ActionInputs = Readonly<{
  reads: ReturnType<typeof useBridgeReads>;
  send: ReturnType<typeof useBridgeSend>;
  selection: Selection;
  wallet: SourceWallet | null;
  atoms: bigint | null;
  paused: boolean;
  /** The signature of a Solana send not settled yet. */
  solanaSignature: string | null;
  unconfirmed: ReturnType<typeof evmSubmission>;
  switchingNetwork: boolean;
  networkError: string | null;
  signedIn: boolean;
  blastAddress: string | null;
}>;

/** The button's step and the one line above it. */
function formAction({ reads, send, selection, wallet, atoms, paused, signedIn, blastAddress, solanaSignature, unconfirmed, switchingNetwork, networkError }: ActionInputs) {
  const { info, token } = selection;
  const quoteSettled = reads.quote.isError && !reads.quote.isFetching && atoms !== null && !reads.typing && !paused;
  const quoteError = quoteSettled ? quoteErrorText(reads.quote.error, info, token, atoms.toString()) : null;
  const insufficient = reads.balance.isSuccess && atoms !== null && exceedsBalance(atoms, reads.balance.data, token);
  const next = bridgeAction({
    paused,
    signedIn,
    blastAddress,
    sourceConnected: wallet !== null,
    // A chain the wallet reports in the middle of a step changes nothing until that step ends.
    wrongChain: (reads.wrongChain && !send.busy) || send.switching || switchingNetwork,
    atoms,
    balanceReady: reads.balance.isSuccess,
    insufficient,
    quoting: reads.typing || reads.quote.isFetching,
    quoteFailed: quoteError === QUOTE_FAILED_TEXT,
    quoteRefused: quoteError !== null && quoteError !== QUOTE_FAILED_TEXT,
    hasQuote: reads.current,
    busy: send.busy,
    solanaPending: solanaSignature !== null,
    evmUnconfirmed: unconfirmed !== null,
    needsApproval: reads.allowance.data === false,
    rateChanged: send.rateChanged,
  });
  // A failure takes the quote’s place, so the next press only clears it. A press that sends shows the quote above it.
  const action: BridgeAction = send.failed !== null && (next.kind === "bridge" || next.kind === "requote") ? { kind: "retry" } : next;
  const balanceFailed = wallet !== null && reads.balance.isError && !reads.balance.isFetching;
  const error = formError({
    unsettled: unconfirmed !== null || solanaSignature !== null, paused, failed: send.failed,
    other: networkError ?? quoteError ?? (balanceFailed ? BALANCE_FAILED_TEXT : null),
  });
  const line = cardLine({
    error,
    // The record exists while its own wallet prompt is open too, and then the button leads.
    busy: send.busy,
    held: heldLine(unconfirmed),
    note: solanaLine(send.solanaNotice, solanaSignature) ?? cancelledLine(send.cancelled),
  });
  const balance = reads.balance.isSuccess ? reads.balance.data : undefined;
  const balanceLoading = wallet !== null && balance === undefined && !balanceFailed;
  return { action, balance, balanceFailed, balanceLoading, error, insufficient, message: formMessage(line, reads, selection) };
}

/** The one failure to show. A send that is not settled leads, so only what the last press did takes its line. */
function formError({ unsettled, paused, failed, other }: Readonly<{ unsettled: boolean; paused: boolean; failed: string | null; other: string | null }>): string | null {
  if (unsettled) return failed;
  return paused ? PAUSED_TEXT : failed ?? other;
}

/** What the button shows while a step runs. */
function workingWords(send: ReturnType<typeof useBridgeSend>, { switchingTo, wallet }: Readonly<{ switchingTo: string | null; wallet: string | undefined }>): string | null {
  if (switchingTo !== null) return `Switching to ${switchingTo}…`;
  if (!send.busy) return null;
  return send.busyText === BUSY_TEXT ? `Confirm in ${wallet ?? "your wallet"}…` : send.busyText.replace(/\.$/, "…");
}

/** The warning that leads while an EVM send has no clear answer, naming its chain when the record does. */
function heldLine(unconfirmed: ReturnType<typeof evmSubmission>): string | null {
  if (!unconfirmed) return null;
  return unconfirmedSendText(unconfirmed.chain ? CHAINS[unconfirmed.chain].label : null);
}

/** What the card says about a Solana send that is still on its way. */
function cancelledLine(cancelled: boolean): CardLine | null {
  return cancelled ? { tone: "note", text: CANCELLED_TEXT } : null;
}

function solanaLine(notice: Readonly<{ text: string; signature: string | null }> | null, signature: string | null): CardLine | null {
  const text = notice?.text ?? (signature ? "Last Solana send is pending." : null);
  // Once it confirms the saved record is gone, so the notice carries its own signature.
  return text ? { tone: "note", text, signature: notice?.signature ?? undefined } : null;
}

function formMessage(line: CardLine | null, reads: ReturnType<typeof useBridgeReads>, selection: Selection) {
  const quote = line ? null : inboundQuoteDetails(reads, selection);
  return { hasDescription: quote !== null || line !== null, line, quote };
}

/** The same summary in both directions, with refunds described by each quote. */
function inboundQuoteDetails(reads: ReturnType<typeof useBridgeReads>, { info, to }: Selection): BridgeQuoteDetails | null {
  const { current, facts, shown } = reads;
  if (!current || !facts || !shown) return null;
  const refund = shown.type === "BLINK"
    ? { asset: { logo: info.logo, symbol: `${info.label} wallet` } }
    : shown.hasAuction
      ? { asset: bridgeDestinations().USDC, label: "To your Blast wallet", afterFees: true as const }
      : undefined;
  return {
    receive: { amount: bridgeInReceiptText(shown, to.decimals), asset: to, estimate: estimatesBridgeInReceipt(shown) },
    slippageBps: shown.slippageBps,
    refund,
  };
}

/** The pop-up for the second press; it stays mounted while it closes. */
function FeeStep({ send }: Readonly<{ send: ReturnType<typeof useBridgeSend> }>) {
  const { feeReview } = send;
  if (!feeReview) return null;
  return <BridgeFeeSheet onBack={send.dismissFee} onClosed={() => send.clearFee(feeReview)} onSend={send.confirmFee} open={send.feeOpen} />;
}

/**
 * Everything the bridge-in card decides: the inputs, Mayan's quote, the
 * source reads, the send and the one action. `BridgeForm` draws it; the V2
 * Home wallet draws the same state with the board's markup.
 */
export function useBridgeForm({ sdk, wallets, blastAddress, signedIn, onSignIn, chainChoice, now = Date.now }: BridgeFormProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const { selection, toIndex, setToIndex, amount, setAmount, chooseChain, chooseToken } = useBridgeInputs(chainChoice);
  const { chain, info, token } = selection;
  const [paused, setPaused] = useState(false);
  const onPaused = useCallback((error: unknown) => {
    setPaused(true);
    console.error("Mayan refused this SDK version: upgrade @mayanfinance/swap-sdk", error);
  }, []);

  const wallet: SourceWallet | null = wallets[info.kind];
  const source = wallets.sources[info.kind];
  const { solanaAddress, signature, solanaPending } = usePendingSolanaSubmission(wallet);
  const unconfirmed = useUnconfirmedEvmSend(wallet);
  const { atoms, error: amountError } = parseBridgeAmount(amount, token.decimals);
  const reads = useBridgeReads({ sdk, selection, wallet, blastAddress, atoms: solanaPending ? null : atoms, paused, onPaused, unconfirmedAt: unconfirmed?.at ?? null });
  const send = useBridgeSend({ sdk, selection, keys: reads, shown: reads.shown, now, onPaused, onSent: () => setAmount(""), sourceId: source.current?.id ?? null, blastAddress, held: unconfirmed?.saved ?? null, solanaAddress, solanaSignature: signature });
  const switchingNetwork = chainChoice?.switching === true;
  const { action, balance, balanceFailed, balanceLoading, error, insufficient, message } = formAction({
    reads, send, selection, wallet, atoms, paused, signedIn, blastAddress, solanaSignature: signature, unconfirmed,
    switchingNetwork, networkError: chainChoice?.networkError ?? null,
  });

  const request = (): BridgeRequest => ({ chain, token, to: selection.to, amountIn64: atoms!.toString(), blastAddress: blastAddress!, sourceAddress: wallet!.address });
  const press = () => pressAction(action.kind, {
    signIn: onSignIn,
    connect: () => wallets.connect(info.kind),
    switch: () => {
      if (chainChoice?.switchNetwork) chainChoice.switchNetwork();
      else if (reads.evmWallet) send.switchTo(reads.evmWallet);
    },
    retry: () => {
      send.dismissFailed();
      void reads.quote.refetch();
    },
    approve: () => { if (reads.evmWallet) send.approve(request(), reads.evmWallet); },
    checkSolana: () => send.checkSolana(solanaAddress!, blastAddress!),
    checkedWallet: () => { if (reads.evmWallet && unconfirmed) send.checkedWallet(reads.evmWallet.address, unconfirmed.saved); },
    bridge: () => { if (wallet) send.bridge(request(), wallet, amount.replace(/,/g, "")); },
  });

  // Nothing to change while a wallet is asked or Mayan has paused this SDK. The wallet menu stays open to a paused card: leaving a wallet needs no Mayan.
  const locked = send.busy || switchingNetwork || paused;
  /** An earlier send from this wallet has no known result yet. */
  const held = solanaPending || unconfirmed !== null;
  const inputsDisabled = locked || held;
  /** A new choice leaves the last send's error behind. */
  const changed = <T,>(change: (next: T) => void) => (next: T) => {
    change(next);
    send.clearTransfer();
    send.dismissFailed();
  };
  const retryBalance = () => { void reads.balance.refetch(); };
  const working = workingWords(send, { switchingTo: switchingNetwork ? info.label : null, wallet: source.current?.name });
  /** The main button. `focusAmount` is where a press on a missing or wrong amount leads. */
  const mainAction = (focusAmount: () => void): BridgeMainAction => ({
    ...bridgeInButton(action, { chain: info, token, atoms, invalid: amountError !== undefined, balanceFailed, working }, { press, focusAmount, retryBalance }),
    asPressed: true,
    // The app too: two apps can hold one address, and only the one on screen may be asked.
    terms: [chain, token.mayan, toIndex, atoms, source.current?.id, wallet?.address, blastAddress].join(" "),
  });
  const rows = mergeRows(send.sent, reads.history.data ?? []);
  const tracking = rows.some((row) => row.hash === send.transfer?.hash);
  return {
    id, button, selection, toIndex, setToIndex, amount, setAmount, chooseChain, chooseToken, paused, wallet, solanaAddress, signature,
    solanaPending, unconfirmed, amountError, atoms, reads, send, switchingNetwork, action, balance, balanceFailed, balanceLoading, error,
    insufficient, message, mainAction, retryBalance, locked, held, inputsDisabled, changed, source, rows, tracking,
  };
}

export type BridgeFormView = ReturnType<typeof useBridgeForm>;

export function BridgeForm(props: BridgeFormProps) {
  const { sdk, wallets, blastAddress, onArrived, flipRef, onFlip, now = Date.now } = props;
  const {
    id, button, selection, toIndex, setToIndex, amount, setAmount, chooseChain, chooseToken, signature, amountError, reads, send,
    switchingNetwork, balance, balanceFailed, balanceLoading, error, insufficient, message, mainAction, retryBalance, locked,
    inputsDisabled, changed, source, rows, tracking,
  } = useBridgeForm(props);
  const { chain, info, token } = selection;
  const noteId = `${id}-bridge-note`;
  const go = mainAction(() => document.getElementById(`${id}-amount`)?.focus());
  const footer = <BridgeFooter key="bridge-history" focusFallback={button} now={now} onArrived={onArrived} onRetry={reads.retryHistory} rows={rows} sdk={sdk} transfer={send.transfer} />;

  return (
    <div className={styles.form}>
      <div className={styles.body}>
        {tracking ? footer : null}
        <div className={styles.panels} hidden={Boolean(send.transfer && !send.transfer.hash)}>
          <SendPanel
            amount={amount}
            amountError={amountError}
            amountWarning={shortNote(insufficient, go, token.symbol)}
            balance={balance}
            balanceFailed={balanceFailed}
            balanceLoading={balanceLoading}
            busy={inputsDisabled}
            chain={chain}
            id={id}
            onAmount={changed(setAmount)}
            onRetryBalance={retryBalance}
            short={insufficient}
            onToken={changed(chooseToken)}
            sdk={sdk}
            token={token}
          >
            <ChainChoice side="From" chain={chain} disabled={locked} onChange={changed(chooseChain)} />
            {source.current ? (
              <SourceWalletMenu
                current={source.current}
                disabled={send.busy || switchingNetwork}
                fallbackFocus={button}
                onChoose={changed((next: string) => wallets.choose(info.kind, next))}
                onConnect={() => wallets.connect(info.kind)}
                onDisconnect={() => { wallets.disconnect(info.kind); send.clearTransfer(); send.dismissFailed(); }}
                options={source.options}
              />
            ) : null}
          </SendPanel>
          <BridgeDirection chain={chain} disabled={send.busy || switchingNetwork} flipRef={flipRef} onFlip={onFlip} />
          <GetPanel
            blastAddress={blastAddress}
            busy={inputsDisabled}
            facts={reads.facts}
            onTo={changed(setToIndex)}
            refreshing={reads.refreshing}
            toIndex={toIndex}
            waiting={reads.waiting && !error}
          />
        </div>
        {/* The button's "Bridge at new rate" says it on screen. */}
        {send.rateChanged ? <p className="sr-only" role="status">The quote changed. Review it before continuing.</p> : null}
        {send.transfer && !send.transfer.hash ? (
          <div className={styles.messageSlot} id={noteId}>
            <BridgeTransferProgress focusFallback={button} terms={send.transfer.terms} stage="wallet" instruction={send.busyText} />
          </div>
        ) : <MessageLine line={message.line} noteId={noteId} quote={message.quote} refreshing={reads.refreshing} signature={signature} waiting={reads.waiting && !error} />}
        {!tracking ? footer : null}
      </div>
      <MainAction
        {...go}
        aria-describedby={message.hasDescription ? noteId : undefined}
        id={`${id}-go`}
        ref={button}
      />
      <FeeStep send={send} />
    </div>
  );
}

/** The quote and any action note above the button. */
function MessageLine({ line, noteId, quote, signature, refreshing, waiting }: Readonly<{
  line: CardLine | null;
  noteId: string;
  quote: BridgeQuoteDetails | null;
  refreshing: boolean;
  waiting: boolean;
  signature: string | null;
}>) {
  return (
    <div className={styles.messageSlot} id={noteId}>
      <div className={styles.quoteMessage}>
        {quote ? <BridgeQuoteSummary quote={quote} refreshing={refreshing} /> : waiting ? <BridgeQuoteLoading /> : null}
        {line ? <MessageText line={line} signature={lineSignature(line, signature)} /> : null}
      </div>
    </div>
  );
}

function MessageText({ line, signature }: Readonly<{ line: CardLine; signature: string | null }>) {
  return (
    <p className={styles.message} data-tone={line.tone} role={line.tone === "error" ? "alert" : "status"}>
      <DiagnosticText message={line.text} />
      {signature ? <> <a href={solanaTransactionUrl(signature)} rel="noopener noreferrer" target="_blank">View on Solana</a></> : null}
    </p>
  );
}

const noSubscription = () => () => undefined;

function usePendingSolanaSubmission(wallet: SourceWallet | null) {
  const solanaAddress = wallet?.kind === "solana" ? wallet.address : null;
  const signature = useSyncExternalStore(
    solanaAddress ? subscribeSendRecords : noSubscription,
    () => solanaAddress ? solanaSubmissionSignature(readSolanaSubmission(solanaAddress)) : null,
    () => null,
  );
  return { solanaAddress, signature, solanaPending: signature !== null };
}

/** The connected EVM wallet's send that got no clear answer, if any. */
function useUnconfirmedEvmSend(wallet: SourceWallet | null) {
  const address = wallet?.kind === "evm" ? wallet.address : null;
  const saved = useSyncExternalStore(
    address ? subscribeSendRecords : noSubscription,
    () => address ? readEvmSubmission(address) : null,
    () => null,
  );
  return evmSubmission(saved);
}

type PressHandlers = Readonly<{ signIn(): void; connect(): void; switch(): void; retry(): void; approve(): void; checkSolana(): void; checkedWallet(): void; bridge(): void }>;

function pressAction(kind: BridgeAction["kind"], handlers: PressHandlers): void {
  switch (kind) {
    case "signIn":
    case "connect":
    case "switch":
    case "retry":
    case "approve":
    case "checkSolana":
    case "checkedWallet":
    case "bridge":
      return handlers[kind]();
    case "requote":
      return handlers.bridge();
    default:
      return;
  }
}

function SendPresets({ amount, balance, busy, onAmount, token }: Readonly<{
  amount: string;
  balance: bigint | undefined;
  busy: boolean;
  onAmount: (amount: string) => void;
  token: SourceToken;
}>) {
  if (balance === undefined) return <AmountPresets />;
  const figure = (preset: AmountPick) => presetField(balance, token, preset);
  return <AmountPresets
    disabled={busy}
    off={() => figure("max") === "0"}
    selected={(percents) => typedPreset(amount, (text) => parseBridgeAmount(text, token.decimals).atoms, figure, percents)}
    onPick={(preset) => onAmount(figure(preset))}
  />;
}

function SendPanel({ id, amount, amountError, amountWarning, onAmount, balance, balanceFailed, balanceLoading, onRetryBalance, busy, chain, sdk, short, token, onToken, children }: Readonly<{
  id: string;
  amount: string;
  amountError?: string;
  amountWarning: string | null;
  /** More than the wallet holds. */
  short: boolean;
  onAmount: (amount: string) => void;
  balance: bigint | undefined;
  balanceFailed: boolean;
  balanceLoading: boolean;
  onRetryBalance: () => void;
  busy: boolean;
  chain: BridgeChain;
  sdk: BridgeSdk;
  token: SourceToken;
  onToken: (token: SourceToken) => void;
  /** The source chain and its wallet. */
  children: ReactNode;
}>) {
  // No wallet, or a read that failed, shows no figure.
  const balanceText = balance === undefined ? null : <>Balance <OwnAmount text={bridgeBalanceText(balance, token.decimals)} /> {token.symbol}</>;
  const amountNote = amountError ?? amountWarning;
  return (
    <div className={coinStyles.amt}>
      <div className={styles.sourceRow}>{children}</div>
      <label className="sr-only" htmlFor={`${id}-amount`}>You send</label>
      <div className={coinStyles.amtRow}>
        <AmountFit value={amount}>
          <TextField
            line
            // Without a note the button names what is wrong.
            aria-describedby={amountNote ? `${id}-amount-note` : (short && `${id}-go`) || undefined}
            aria-invalid={Boolean(amountError) || short || undefined}
            autoComplete="off"
            className={styles.amountInput}
            data-coin-focus=""
            disabled={busy}
            id={`${id}-amount`}
            inputMode="decimal"
            {...decimalFieldProps(onAmount)}
            placeholder="0"
            value={amount}
          />
        </AmountFit>
        <SourceTokenPicker chain={chain} disabled={busy} key={chain} onChange={onToken} sdk={sdk} token={token} />
      </div>
      <div className={clsx(coinStyles.amtFoot, styles.amountBalance)}>
        {amountNote ? <span className={styles.amountError} id={`${id}-amount-note`} role={amountError ? "alert" : "status"}><DiagnosticText message={amountNote} /></span> : null}
        {!amountError && (balanceLoading || balanceText !== null) ? <span>{balanceLoading ? <SkeletonText>Balance 0.0000 {token.symbol}</SkeletonText> : balanceText}</span> : null}
      </div>
      <div className={styles.amountPresets}>
        {balanceFailed ? (
          <KitButton disabled={busy} aria-label="Try again, balance" onClick={onRetryBalance} size="xs" variant="text">Try again</KitButton>
        ) : <SendPresets amount={amount} balance={balance} busy={busy} onAmount={onAmount} token={token} />}
      </div>
    </div>
  );
}

function GetPanel({ facts, waiting, refreshing, toIndex, onTo, busy, blastAddress }: Readonly<{
  facts: QuoteRows | null;
  /** An amount is typed and nothing went wrong: a quote is on its way. */
  waiting: boolean;
  refreshing: boolean;
  toIndex: 0 | 1;
  onTo: (index: 0 | 1) => void;
  busy: boolean;
  blastAddress: string | null;
}>) {
  const amount = facts?.amount ?? NO_VALUE;
  const value = !facts && waiting ? <SkeletonText>0.0000</SkeletonText> : amount;
  return (
    <div aria-live="polite" className={coinStyles.amt}>
      <div className={coinStyles.amtTop}>
        <span className={coinStyles.lbl}>Estimated on Sui</span>
      </div>
      <div className={coinStyles.amtRow}>
        <AmountFit value={amount}>
          <b className={clsx(coinStyles.amtVal, "num", !facts && coinStyles.zero, refreshing && coinStyles.pending)}>{value}</b>
        </AmountFit>
        <Seg
          aria-label="Coin to receive"
          className={styles.coinPick}
          disabled={busy}
          fit
          items={Object.values(bridgeDestinations()).map(({ logo, symbol }, index) => ({ value: String(index), label: <Named logo={logo} name={symbol} /> }))}
          onValueChange={(index) => onTo(Number(index) as 0 | 1)}
          size="sm"
          value={String(toIndex)}
        />
      </div>
      <div className={clsx(coinStyles.amtFoot, styles.recipient)}>
        {blastAddress ? <CopyAddress copyLabel="Copy address" label="Your Blast wallet" value={blastAddress} /> : <span>Your Blast wallet</span>}
      </div>
      {/* Always laid out, so a first price moves nothing. */}
      <dl className={clsx(styles.facts, refreshing && styles.stale)} data-empty={!facts || undefined}>
        <div><dt>Fee</dt><dd>{facts?.fee ?? NO_VALUE}</dd></div>
        <div><dt>Arrives</dt><dd>{facts?.eta ?? NO_VALUE}</dd></div>
      </dl>
    </div>
  );
}

function Named({ logo, name }: Readonly<{ logo: string; name: string }>) {
  return <span className={styles.named}><BridgeLogo size={16} src={logo} />{name}</span>;
}
