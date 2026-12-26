"use client";

import { OwnAmount } from "#web/components/blast-ui/use-shell-prefs.ts";
import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import clsx from "clsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { hexlify, toUtf8Bytes } from "ethers";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEventHandler, type RefObject } from "react";

import { shortAddress } from "@blast/core/web/format.ts";
import { exactNumber, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { mayanBridgeOutput, type MayanBridgeNetwork, type MayanBridgeOutput } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import {
  estimatesBridgeOutReceipt,
  MAYAN_BRIDGE_OUT_APPROVAL_MS,
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS,
  MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS,
  mayanBridgeOutMessage,
  mayanBridgeOutQuoteRequest,
  type MayanBridgeOutQuoteDisplay,
  mayanBridgeOutReceipt,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import type { BridgeMainAction } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { useSheetOpen } from "#web/components/blast-ui/Sheet.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { readBrowserStorage } from "#web/lib/browser-storage.ts";
import { diagnosticMessage, publicErrorMessage, withoutDiagnostic } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";

import { accountSwitchSignal } from "../account-selection.ts";
import { blastWalletSigner } from "../commit/commit-signers.ts";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { useBalancesContext } from "../coins/balances.tsx";
import coinStyles from "../coins/coins.module.css";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers.tsx";
import { useWalletCoinBalance, walletCoinBalanceQuery, type WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate.tsx";
import { sendSponsored, signExactly } from "../sponsored-transaction.ts";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { sellPresetAtoms, typedPreset } from "../trade/trade-ticket.ts";
import { useWalletSession } from "../WalletSession.tsx";

import { bridgeOutBalanceNote, bridgeOutButton, shortNote } from "./bridge-button.ts";
import { BridgeDirection } from "./BridgeDirection.tsx";
import type { BridgeChainChoice, BridgeFormProps } from "./BridgeForm.tsx";
import { ChainChoice } from "./ChainChoice.tsx";
import { BridgeLogo } from "./BridgeLogo.tsx";
import { BridgeQuoteLoading, BridgeQuoteSummary } from "./BridgeQuoteSummary.tsx";
import { BridgeTransferProgress, type BridgeTransfer, type BridgeTransferTerms } from "./BridgeTransferProgress.tsx";
import { BridgeFeeSheet } from "./BridgeFeeSheet.tsx";
import { bridgeBalanceText, bridgeDestinations, CHAINS, parseBridgeAmount, sourceAddressKey } from "./bridge-model.ts";
import { bridgeOutAbort, BridgeMinimumError, prepareBridgeOut, previewBridgeOut, recentBridgeOut, settleBridgeOut, sponsoredBridgeOutBytes } from "./bridge-out-client.ts";
import { alignEvmChain, explorerLink, mergeRows, pressSignal, type BridgeRow, type SourceWallet } from "./bridge-sdk.ts";
import { useBridgeSubmissions, BridgeFooter } from "./RecentBridges.tsx";
import { dropSendRecord, saveSendRecord, subscribeSendRecords, withSendLock } from "./send-record.ts";
import { SourceWalletMenu } from "./SourceWalletMenu.tsx";
import styles from "./bridge.module.css";
import { viewerSession } from "../viewer-session";

type Approval = MayanBridgeOutTerms["approval"];
type OutboundQuote = Readonly<{ approval: Approval; display?: MayanBridgeOutQuoteDisplay }>;
/** The coin on Sui and the coin on the other network, whichever way the bridge runs. */
export type BridgePair = Readonly<{ sui: "SUI" | "USDC"; chain: MayanBridgeOutput }>;

export type BridgeOutFormProps = BridgeFormProps & Readonly<{ chainChoice: BridgeChainChoice; onFlip: MouseEventHandler<HTMLButtonElement>; opening?: BridgePair }>;
type FeeReview = Readonly<{ pressKey: string; approval: Approval }>;
const noToken = async () => null;
const ZERO_ATOMS = 0n;
const NO_ROUTE = diagnosticMessage("No route for this amount. Try a different amount.", { code: "bridge_no_route" });

function coin(symbol: string, logo: string | null) {
  return <span className={styles.named}><BridgeLogo size={16} src={logo} />{symbol}</span>;
}

function decimal(atoms: string, scale: number) {
  return exactText({ n: BigInt(atoms), scale });
}

function parseReceipt(raw: string | null) {
  if (!raw) return null;
  try {
    return mayanBridgeOutReceipt.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

function shouldPollReceipt(pending: ReturnType<typeof parseReceipt>) {
  return pending && Date.now() <= pending.expiresAtMs + MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS + 10_000;
}

function terminalSettlement(state: string) {
  return state === "expired" || state === "executed" || state === "failed_execution";
}

type BridgeOutSession = Readonly<{
  wallet: SourceWallet;
  signer: NonNullable<ReturnType<typeof blastWalletSigner>>;
  current: () => boolean;
  signal: AbortSignal;
  getAccessToken: NonNullable<ReturnType<typeof useSocialViewer>["getAccessToken"]>;
  terms: MayanBridgeOutTerms;
  onStep: (step: string) => void;
  onSubmit: (receipt: string, digest: string) => void;
}>;

async function confirmRecipient({ wallet, terms, current, onStep }: Pick<BridgeOutSession, "wallet" | "terms" | "current" | "onStep">): Promise<string | null> {
  const { chain } = terms.ask;
  const { label } = CHAINS[chain];
  const bytes = toUtf8Bytes(mayanBridgeOutMessage(terms));
  if (wallet.kind === "solana") {
    onStep("Confirm Solana wallet");
    return current() && wallet.signMessage ? hexlify(await wallet.signMessage(bytes)) : null;
  }

  const provider = await alignEvmChain(wallet, chain, current, () => onStep(`Switch to ${label}`));
  if (!provider || !current()) return null;
  onStep(`Confirm ${label} wallet`);
  const proof = await provider.request({ method: "personal_sign", params: [hexlify(bytes), wallet.address] });
  return typeof proof === "string" ? proof : null;
}

/** Only a no in the wallet is a cancel (no code); a failed or changed signature is a failure and carries its code. */
function unsignedNotice(reason: "rejected" | "sign_failed" | "mismatch") {
  if (reason === "rejected") return { status: "notice", text: "Sui signature cancelled. Nothing was sent." } as const;
  if (reason === "mismatch") return { status: "notice", text: diagnosticMessage("Your Sui wallet signed a different transaction. Nothing was sent.", { code: "invalid_response" }) } as const;
  return { status: "notice", text: diagnosticMessage("Your Sui wallet couldn’t sign it. Nothing was sent. Try again.", { code: "sign_failed" }) } as const;
}

async function executeBridgeOut({ wallet, signer, current, signal, getAccessToken, terms, onStep, onSubmit }: BridgeOutSession) {
  const proof = await confirmRecipient({ wallet, terms, current, onStep });
  if (!current()) return null;
  // Null is a missing signer or chain switch, not necessarily a no: say it did not finish.
  if (proof === null) return { status: "notice", text: diagnosticMessage("Wallet confirmation didn’t finish. Nothing was sent. Try again.", { code: "wallet_confirmation_incomplete" }) } as const;

  onStep("Preparing bridge");
  const prepared = await prepareBridgeOut({ getAccessToken, signal }, terms, proof);
  if (!current()) return null;
  if (prepared.status !== "ok") {
    if (prepared.code === "rate_limited") return { status: "notice", text: diagnosticMessage("Bridge limit reached. Try again later.", prepared) } as const;
    if (prepared.code === "bridge_withdraw_conflict") {
      return { status: "notice", text: diagnosticMessage("A bridge is already being prepared. Try again shortly.", prepared) } as const;
    }
    return { status: "notice", text: diagnosticMessage("Couldn’t prepare your bridge. Try again.", prepared) } as const;
  }
  if (prepared.body.status === "no_route") return { status: "notice", text: NO_ROUTE } as const;
  if (prepared.body.status === "rate_changed") return prepared.body;

  const sponsorship = prepared.body.sponsorship;
  const expiredQuote = { status: "notice", text: diagnosticMessage("That quote expired. Try again.", { code: "bridge_quote_expired" }) } as const;
  const transaction = sponsoredBridgeOutBytes(sponsorship, terms.sender);
  const expired = () => sponsorship.expires_at_ms <= Date.now();
  if (expired()) return expiredQuote;
  if (!transaction) throw new Error("Bridge signing data changed");
  onStep("Sign in Sui wallet");
  // A Sui wallet can take a while to load or reconnect, so the signer asks once more before it opens.
  const signed = await signExactly(signer, transaction.bytes, pressSignal(() => !current() || expired()));
  if (!current()) return null;
  if (expired()) return expiredQuote;
  if (signed.status !== "signed") return unsignedNotice(signed.reason);

  // Keep the digest and reservation before asking the server to submit.
  const receipt = JSON.stringify({
    digest: transaction.digest,
    reservationId: sponsorship.reservation_id,
    expiresAtMs: sponsorship.expires_at_ms,
  });
  onSubmit(receipt, transaction.digest);
  onStep("Sending");
  const outcome = await sendSponsored({ getAccessToken, signal }, sponsorship.reservation_id, signed.signature);
  return { status: "sent", digest: transaction.digest, receipt, outcome } as const;
}

function bridgeOutComplete(result: NonNullable<Awaited<ReturnType<typeof executeBridgeOut>>>) {
  return result.status === "sent" && result.outcome.status === "executed" &&
    result.outcome.digest === result.digest && result.outcome.executed === "success";
}

function bridgeOutDefinite(result: Extract<NonNullable<Awaited<ReturnType<typeof executeBridgeOut>>>, { status: "sent" }>) {
  return result.outcome.status === "refused" ||
    (result.outcome.digest === result.digest && result.outcome.executed !== "unknown");
}

function outcomeMessage(complete: boolean, receipt: string | null, label: string) {
  if (complete) return `On the way to ${label}.`;
  return receipt ? "Checking your Sui send." : diagnosticMessage("The bridge didn’t go through. Try again.", { code: "bridge_send_failed" });
}

type BridgeOutFlow = Omit<BridgeOutSession, "signer" | "terms"> & Readonly<{
  terms: Omit<MayanBridgeOutTerms, "idempotencyKey" | "expiresAtMs">;
  accountKey: string;
  getSigner: () => ReturnType<typeof blastWalletSigner>;
}>;

async function runBridgeOut({ accountKey, getSigner, terms, ...session }: BridgeOutFlow) {
  session.onStep("Preparing bridge");
  return withSendLock(accountKey, async () => {
    if (!session.current() || parseReceipt(readBrowserStorage("local", accountKey))) return null;
    if (!await beforeTransaction("Bridge", session.signal) || !session.current()) return null;
    const signer = getSigner();
    if (!signer) return { status: "notice", text: "Your Blast wallet is getting ready. Try again." } as const;
    const result = await executeBridgeOut({
      ...session, signer,
      terms: { ...terms, idempotencyKey: crypto.randomUUID(), expiresAtMs: Date.now() + MAYAN_BRIDGE_OUT_APPROVAL_MS },
    });
    if (result?.status === "sent" && bridgeOutDefinite(result) && readBrowserStorage("local", accountKey) === result.receipt) {
      dropSendRecord(accountKey);
    }
    return result;
  });
}

/** The wallet lists both directions. Reading past transfers never starts recovery or signing. */
export function useBridgeOutHistory(address: string | null, signedIn: boolean) {
  const sender = address ? normalizeSuiAddress(address) : null;
  const viewer = useSocialViewer();
  const { sessionIdentity } = viewer;
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const queryClient = useAppQueryClient();
  const sheetOpen = useSheetOpen();
  const historyKey = ["bridge", "out", "recent", sessionIdentity, sender] as const;
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => recentBridgeOut({ getAccessToken, signal }).then(unwrapApiResult),
    enabled: Boolean(sheetOpen && signedIn && sender),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    retry: false,
  }, queryClient);
  const rows: BridgeRow[] = (signedIn && sender ? history.data ?? [] : []).map((row) => ({
    at: row.at, hash: row.digest, chain: row.chain, fromAmount: decimal(row.amountIn64, MAYAN_BRIDGE_OUT_INPUTS[row.from].decimals),
    fromSymbol: row.from, toSymbol: mayanBridgeOutput(row.chain, row.to).symbol, toAmount: null, outbound: true,
    state: row.state === "failed_execution" ? "failed" : "pending",
  }));
  return { history, historyKey, rows };
}

function useBridgeOutRecovery({ sender, signedIn, sheetOpen, setNotice }: {
  sender: string | null;
  signedIn: boolean;
  sheetOpen: boolean;
  setNotice: (text: string) => void;
}) {
  const viewer = useSocialViewer();
  const { sessionIdentity } = viewer;
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const queryClient = useAppQueryClient();
  const { changed: balancesChanged } = useBalancesContext();
  const toast = useToast();
  const accountKey = sender ? `blast:mayan-send:${sender}` : null;
  const recorded = useSyncExternalStore(subscribeSendRecords, () => accountKey ? readBrowserStorage("local", accountKey) : null, () => null);
  const pending = parseReceipt(recorded);
  const { history, historyKey, rows } = useBridgeOutHistory(sender, signedIn);
  const settlement = useQuery({
    queryKey: ["bridge", "out", "settlement", sessionIdentity, sender, pending?.reservationId],
    queryFn: ({ signal }) => settleBridgeOut({ getAccessToken, signal }, pending!.reservationId).then(unwrapApiResult),
    enabled: Boolean(sheetOpen && signedIn && pending),
    refetchInterval: () => shouldPollReceipt(pending) ? 10_000 : false,
    retry: false,
  }, queryClient);
  const resolution = settlement.data;
  useLayoutEffect(() => {
    if (!accountKey || !recorded || !resolution || resolution.digest !== parseReceipt(recorded)?.digest ||
        !terminalSettlement(resolution.state)) return;
    const controller = new AbortController();
    void withSendLock(accountKey, async () => {
      if (controller.signal.aborted || readBrowserStorage("local", accountKey) !== recorded) return;
      dropSendRecord(accountKey);
      if (resolution.state === "executed") {
        balancesChanged();
        toast("Bridge transfer sent", { id: `bridge:${resolution.digest}`, transaction: { digest: resolution.digest, status: "confirmed" } });
      }
      void queryClient.invalidateQueries({ queryKey: ["bridge", "out", "recent", sessionIdentity, sender] });
    }, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) console.error("Couldn’t clear the settled bridge record", error);
    });
    return () => controller.abort();
  }, [accountKey, balancesChanged, queryClient, recorded, resolution, sender, sessionIdentity, toast]);

  function acknowledge() {
    if (settlement.isError || settlement.isFetching || !accountKey || !recorded || !resolution?.canAcknowledge || resolution.digest !== pending?.digest) return;
    void withSendLock(accountKey, async () => {
      if (readBrowserStorage("local", accountKey) !== recorded) return;
      dropSendRecord(accountKey);
      void queryClient.invalidateQueries({ queryKey: historyKey });
    }).catch(() => setNotice("Close the bridge in your other tab and try again."));
  }

  return { accountKey, acknowledge, history, historyKey, pending, resolution, rows, settlement };
}

function readBridgeOutQuote(quote: UseQueryResult<OutboundQuote | null>, ready: boolean, repriced: OutboundQuote | undefined, decimals: number) {
  const quoted = ready ? repriced ?? quote.data : null;
  const approval = quoted?.approval;
  const expected = exactNumber(quoted?.display?.expectedAmountOut ?? Number.NaN);
  const estimatedAtoms = expected && unitsAt(expected, decimals, "floor");
  const estimated = approval && estimatedAtoms !== null && estimatedAtoms >= BigInt(approval.minimumOut)
    ? exactText({ n: estimatedAtoms, scale: decimals }) : null;
  const quoteIssue = bridgeOutQuoteIssue(quote, { ready, repriced: Boolean(repriced), incomplete: Boolean(approval && !estimated) });
  // Never authorize a wallet prompt with a floor alone, including after a rate change.
  if (!approval || !estimated || quoteIssue) return { quoteIssue, approval: null, estimated: null, minimum: null, refund: null, slippageBps: undefined };
  return {
    quoteIssue, approval, estimated,
    slippageBps: quoted?.display?.slippageBps,
    minimum: decimal(approval.minimumOut, decimals),
    refund: approval.minimumRefundUsdc == null ? null : decimal(approval.minimumRefundUsdc, 6),
  };
}

function sourceBalance(balance: WalletCoinBalance, atoms: bigint | null, from: MayanBridgeOutTerms["ask"]["from"]) {
  // A value or nothing: a skeleton while the read is out, nothing once it failed (Refresh balance says what to do).
  if (balance.status !== "ready") return { balanceLabel: balance.status === "loading" ? <>Balance <SkeletonLine label="Checking balance" /></> : null, short: false };
  const { decimals } = MAYAN_BRIDGE_OUT_INPUTS[from];
  return {
    balanceLabel: <>Balance <OwnAmount text={bridgeBalanceText(balance.atoms, decimals)} /> {from}</>,
    short: atoms !== null && atoms > balance.atoms,
  };
}

function bridgeOutSendInput({ wallet, sender, recipient, ask, approval, amount, blocked }: {
  wallet: SourceWallet | null;
  sender: string | null;
  recipient: string | null;
  ask: MayanBridgeOutTerms["ask"] | null;
  approval: Approval | null | undefined;
  amount: string | undefined;
  blocked: boolean;
}) {
  if (!wallet || !sender || !recipient || !ask || !approval || ask.amountIn64 !== amount || blocked) return null;
  if (wallet.kind === "solana" && !wallet.signMessage) return null;
  return { wallet, sender, recipient, ask, approval };
}

function useBridgeOutQuote({ chain, from, to, amount, sender, recipient, signedIn, sheetOpen, paused, changed }: {
  chain: MayanBridgeNetwork;
  from: MayanBridgeOutTerms["ask"]["from"];
  to: MayanBridgeOutTerms["ask"]["to"];
  amount: string;
  sender: string | null;
  recipient: string | null;
  signedIn: boolean;
  sheetOpen: boolean;
  paused: boolean;
  changed: Readonly<{ key: string; quote: OutboundQuote }> | null;
}) {
  const queryClient = useAppQueryClient();
  const input = MAYAN_BRIDGE_OUT_INPUTS[from];
  const output = mayanBridgeOutput(chain, to);
  const { atoms, error: amountError } = parseBridgeAmount(amount, input.decimals);
  const atomText = atoms?.toString() ?? "";
  const settled = useDebouncedValue(atomText, 350);
  const parsed = mayanBridgeOutQuoteRequest.safeParse({ chain, from, to, amountIn64: atomText });
  const ask = parsed.success ? parsed.data : null;
  const key = [chain, from, to, atomText, sender, recipient].join("|");
  const waitingForAmount = atomText !== settled;
  const balance = useWalletCoinBalance(sender, input.contract, sheetOpen && signedIn);
  const quote = useQuery({
    queryKey: ["bridge", "out", "quote", sender, recipient, chain, from, to, settled],
    queryFn: ({ signal }) => previewBridgeOut(ask!, sender, recipient, signal),
    enabled: Boolean(sheetOpen && ask && !waitingForAmount && !paused),
    staleTime: 15_000,
    retry: false,
  }, queryClient);
  const repriced = changed?.key === key ? changed.quote : undefined;
  const rate = readBridgeOutQuote(quote, Boolean(ask && !waitingForAmount), repriced, output.decimals);
  const { balanceLabel, short } = sourceBalance(balance, atoms, from);
  return { ...rate, amountError, ask, atoms, balance, balanceLabel, input, key, output, quote, repriced, short, waitingForAmount };
}

function bridgeOutQuoteIssue(quote: UseQueryResult<OutboundQuote | null>, { ready, repriced, incomplete }: {
  ready: boolean;
  repriced: boolean;
  incomplete: boolean;
}) {
  if (!ready) return null;
  if (!repriced) {
    if (quote.isFetching) return null;
    if (quote.error instanceof BridgeMinimumError) return { text: `Bridge minimum is ${quote.error.minimumUsdc} USDC. Increase the amount.`, retry: false };
    if (quote.isError) return { text: publicErrorMessage(quote.error, "Couldn’t load the rate.", "bridge_quote_failed"), retry: true };
    if (quote.data === null) return { text: NO_ROUTE, retry: false };
  }
  if (incomplete) return { text: "Incomplete rate. Get a new quote.", retry: true };
  return null;
}

/** What the button shows while a step runs. */
function outboundWork({ step, switchingTo, checking }: Readonly<{ step: string | null; switchingTo: string | null; checking: boolean }>): string | null {
  if (step) return `${step}…`;
  if (switchingTo) return `Switching to ${switchingTo}…`;
  return checking ? "Checking your last send…" : null;
}

export function useBridgeOut({ wallets, blastAddress, onSignIn, signedIn, chainChoice, opening }: BridgeOutFormProps) {
  const { chain } = chainChoice;
  const info = CHAINS[chain];
  const [from, setFrom] = useState<BridgePair["sui"]>(() => opening?.sui ?? "SUI");
  const [to, setTo] = useState<MayanBridgeOutput>(() => opening?.chain ?? "native");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [changed, setChanged] = useState<Readonly<{ key: string; quote: OutboundQuote }> | null>(null);
  const [feeReview, setFeeReview] = useState<FeeReview | null>(null);
  const [feeOpen, setFeeOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sent, setSent] = useBridgeSubmissions();
  const [transfer, setTransfer] = useState<BridgeTransfer | null>(null);
  const viewer = useSocialViewer();
  const walletSession = useWalletSession();
  const captureScope = useCaptureViewerScope();
  const toast = useToast();
  const balances = useBalancesContext();
  const queryClient = useAppQueryClient();
  const sheetOpen = useSheetOpen();
  const life = useRef<AbortController | null>(null);
  const work = useRef(false);
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((value: PrivyCoinSigner | null) => { privy.current = value; }, []);
  const wallet = wallets[info.kind];
  const sender = blastAddress ? normalizeSuiAddress(blastAddress) : null;
  const recipient = wallet ? sourceAddressKey(chain, wallet.address) : null;
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const { accountKey, acknowledge, history, historyKey, pending, resolution, rows, settlement } = useBridgeOutRecovery({ sender, signedIn, sheetOpen, setNotice });
  const { amountError, approval, ask, atoms, balance, balanceLabel, estimated, input, key, minimum, output, quote, quoteIssue, refund, repriced, short, slippageBps, waitingForAmount } = useBridgeOutQuote({
    chain, from, to, amount, sender, recipient, signedIn, sheetOpen, paused: Boolean(step), changed,
  });
  const source = wallets.sources[info.kind];
  // The app too: two apps can hold one address, and only the one on screen may be asked.
  const pressKey = [key, source.current?.id].join("|");
  const active = useRef(pressKey);
  useLayoutEffect(() => { active.current = pressKey; }, [pressKey]);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, [sheetOpen]);

  const refreshingRate = quote.isFetching && !repriced;
  const sendInput = bridgeOutSendInput({
    wallet, sender, recipient, ask, approval, amount: atoms?.toString(), blocked: balance.status !== "ready" || short || pending !== null || refreshingRate,
  });
  const wrongChain = wallet?.kind === "evm" && wallet.chainId !== info.chainId;
  const busy = step !== null || chainChoice.switching === true;
  const reviewing = feeOpen && feeReview?.pressKey === pressKey;
  const locked = busy || reviewing;

  function edit(work: () => void) {
    setChanged(null);
    setNotice(null);
    setTransfer(null);
    work();
  }

  function send(confirmed?: FeeReview) {
    if (wrongChain || !sendInput || !accountKey || work.current || !life.current) return;
    const { wallet, sender, recipient, ask, approval } = sendInput;
    if (!confirmed && estimatesBridgeOutReceipt({ chain, to })) {
      setFeeReview({ pressKey, approval });
      setFeeOpen(true);
      return;
    }
    const scope = captureScope();
    const { signal, release } = bridgeOutAbort([life.current.signal, accountSwitchSignal]);
    const same = () => !signal.aborted && scope() && active.current === pressKey;
    const { queryKey: balanceKey } = walletCoinBalanceQuery(sender, input.contract, getAccessToken);
    // No wallet is asked for more than the latest balance holds, on screen yet or not.
    const current = () => {
      const latest = queryClient.getQueryData(balanceKey);
      return same() && (!latest || latest.atoms >= BigInt(ask.amountIn64));
    };
    if (!current()) return release();
    work.current = true;
    setNotice(null);
    const agreed = confirmed?.approval ?? approval;
    const terms: BridgeTransferTerms = {
      send: { amount: decimal(ask.amountIn64, input.decimals), asset: bridgeDestinations()[from], chain: "Sui" },
      receive: {
        asset: info.tokens[to === "native" ? 0 : 1], chain: info.label, estimated,
        floor: decimal(agreed.minimumOut, output.decimals), mayChange: estimatesBridgeOutReceipt(ask),
      },
      sender,
      recipient,
    };
    /** Said even when the form has closed since, unless another account signed in. */
    function announceSent(digest: string) {
      balances.changed();
      if (!scope()) return;
      toast(`Sent ${decimal(ask.amountIn64, input.decimals)} ${from} to ${info.label}`, {
        id: `bridge:${digest}`,
        transaction: { digest, status: "confirmed" },
      });
    }
    setTransfer({ terms });
    void runBridgeOut({
      wallet, signal, current, accountKey, getAccessToken, terms: { ask, approval: agreed, sender, recipient },
      getSigner: () => blastWalletSigner(
        { address: sender, signer: walletSession.selection === "wallet" || viewerSession(viewer) === "wallet" ? "wallet" : "privy" },
        (address) => privy.current?.signer(address) ?? null,
      ),
      onStep: setStep,
      onSubmit: (receipt, hash) => {
        setTransfer({ terms, hash });
        saveSendRecord(accountKey, receipt);
        setAmount("");
        setChanged(null);
      },
    }).then((result) => {
      if (!result) return;
      if (result.status !== "sent" && !same()) return;
      if (result.status === "sent") {
        void queryClient.invalidateQueries({ queryKey: historyKey });
        const complete = bridgeOutComplete(result);
        if (complete) announceSent(result.digest);
        if (signal.aborted || !scope()) return;
        if (complete) {
          setTransfer({ terms, hash: result.digest, seenOnSource: true });
          setSent((rows) => mergeRows([{
            hash: result.digest, chain, fromAmount: decimal(ask.amountIn64, input.decimals),
            fromSymbol: from, toSymbol: output.symbol, toAmount: null, state: "pending", at: new Date().toISOString(), outbound: true,
          }], rows));
        }
        const receipt = readBrowserStorage("local", accountKey);
        if (!complete && !receipt) setTransfer(null);
        setNotice(outcomeMessage(complete, receipt, info.label));
      } else if (result.status === "rate_changed") {
        setChanged({ key, quote: result });
        setNotice("Rate changed. Review the new amount.");
      } else {
        setNotice(result.text);
      }
    }).catch((error: unknown) => {
      if (same()) setNotice(publicErrorMessage(error, "Couldn’t send. Check your wallets and try again.", "bridge_send_failed"));
    }).finally(() => {
      release();
      work.current = false;
      setStep(null);
      setTransfer((active) => active?.hash ? active : null);
    });
  }

  const connect = () => wallets.connect(info.kind);
  const signs = wallet?.kind !== "solana" || Boolean(wallet.signMessage);
  const working = outboundWork({ step, switchingTo: chainChoice.switching ? info.label : null, checking });
  /** Its own state: the check that runs by itself every few seconds never shows on the button. */
  const checkLastSend = () => {
    setChecking(true);
    void settlement.refetch({ cancelRefetch: false }).finally(() => setChecking(false));
  };
  /** The main button. `focusAmount` is where a press on a missing or wrong amount leads. */
  const mainAction = (focusAmount: () => void): BridgeMainAction => ({ asPressed: true, terms: pressKey, ...bridgeOutButton({
    signedIn, connected: wallet !== null, signs, wrongChain, chain: info.label, unsettled: pending !== null, accountReady: sender !== null,
    symbol: from, atoms, invalid: Boolean(amountError) || (atoms !== null && ask === null), short, quoteIssue, ready: sendInput !== null, reviewing, repriced: Boolean(repriced),
    balance, working,
  }, {
    signIn: onSignIn, connect, switchChain: () => chainChoice.switchNetwork?.(), checkLastSend, focusAmount, send: () => send(),
    requote: () => {
      setChanged(null);
      setNotice(null);
      void quote.refetch();
    },
  }) });

  return {
    acknowledge, amount, amountError, ask, balance, balanceLabel, busy, chain, feeReview, checkLastSend, edit,
    estimated, from, history, info, input, locked, minimum, notice: chainChoice.networkError ?? notice, mainAction, onPrivy, output, pending, quote, quoteIssue,
    recipient, refreshingRate, refund, resolution, reviewing, rows: mergeRows(sent, rows), listed: rows, sent, send, sender, setAmount,
    setFeeReview, setFrom, setFeeOpen, setTo, settlement, sheetOpen, short, slippageBps, source, step, to, transfer, waitingForAmount, wallet,
  };
}

export type BridgeOutView = ReturnType<typeof useBridgeOut>;

export function bridgeOutProgress({ transfer, pending, step, resolution, history }: BridgeOutView) {
  if (!transfer) return { inFlight: null, tracked: null };
  const { hash } = transfer;
  const sourceConfirmed = transfer.seenOnSource || (
    (resolution?.digest === hash && resolution?.state === "executed") ||
    history.data?.some((row) => row.digest === hash && row.state === "executed")
  );
  const inFlight = !sourceConfirmed && (step !== null || (pending !== null && pending.digest === hash));
  return {
    inFlight: inFlight ? transfer : null,
    tracked: sourceConfirmed ? { ...transfer, seenOnSource: true } : null,
  };
}


export function BridgeOutForm(props: BridgeOutFormProps) {
  const form = useBridgeOut(props);
  const action = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const amountId = useId();
  const goId = `${amountId}-go`;
  const { feeReview, history, reviewing, mainAction, onPrivy, send, setFeeReview, setFeeOpen, sheetOpen } = form;
  const { signedIn, chainChoice, flipRef, onArrived, onFlip, sdk, wallets } = props;
  const go = mainAction(() => document.getElementById(amountId)?.focus());
  const { inFlight, tracked } = bridgeOutProgress(form);
  const tracking = form.rows.some((row) => row.hash === tracked?.hash);
  const footer = sheetOpen ? <BridgeFooter key="bridge-history" focusFallback={action} now={Date.now} onArrived={onArrived} onRetry={history.isError ? () => { void history.refetch(); } : undefined} rows={form.rows} sdk={sdk} transfer={tracked} /> : null;
  return (
    <div className={styles.form}>
      <PrivyCoinSignerBridge onChange={onPrivy} />
      <div className={styles.body}>
        {tracking ? footer : null}
        <div className={styles.panels} hidden={Boolean(inFlight)}>
          <BridgeOutSource amountWarning={shortNote(form.short, go, form.from)} form={form} goId={goId} id={amountId} />
          <BridgeDirection chain={form.chain} disabled={form.locked} flipRef={flipRef} onFlip={onFlip} outgoing />
          <BridgeOutDestination action={action} form={form} wallets={wallets} chooseChain={chainChoice.choose} />
        </div>
        <BridgeOutStatus action={action} form={form} id={noticeId} inFlight={inFlight} signedIn={signedIn} />
        {!tracking ? footer : null}
      </div>
      <MainAction
        {...go}
        aria-describedby={noticeId}
        id={goId}
        ref={action}
      />
      {feeReview ? <BridgeFeeSheet onBack={() => setFeeOpen(false)} onClosed={() => setFeeReview((active) => active === feeReview ? null : active)} onSend={() => {
        setFeeOpen(false);
        if (reviewing) void send(feeReview);
      }} open={reviewing} /> : null}
    </div>
  );
}

function BridgeOutStatus({ action, form, id, inFlight, signedIn }: Readonly<{
  action: RefObject<HTMLButtonElement | null>;
  form: BridgeOutView;
  id: string;
  inFlight: BridgeTransfer | null;
  signedIn: boolean;
}>) {
  return (
    <div className={styles.messageSlot} id={id}>
      {inFlight ? (
        <BridgeTransferProgress focusFallback={action} terms={inFlight.terms} stage={inFlight.hash ? "source" : "wallet"} instruction={form.step} />
      ) : null}
      {(!inFlight || form.step === null) ? <BridgeOutMessage form={form} signedIn={signedIn} /> : null}
    </div>
  );
}

function BridgeOutSource({ amountWarning, form, goId, id }: Readonly<{ amountWarning: string | null; form: BridgeOutView; goId: string; id: string }>) {
  const { sender, amount, amountError, locked, from, edit, setAmount, setFrom, balanceLabel, short } = form;
  const amountNote = amountError ?? amountWarning;
  return (
    <div className={coinStyles.amt}>
      <div className={styles.sourceRow}>
        <span className={coinStyles.lbl}>You send on Sui</span>
        {sender ? <CopyAddress copyLabel="Copy Blast wallet address" label="Your Blast wallet" value={sender} /> : null}
      </div>
      <label className="sr-only" htmlFor={id}>You send</label>
      <div className={coinStyles.amtRow}>
        <AmountFit value={amount}>
          <TextField
            line
            // Without a note the button names what is wrong.
            aria-describedby={amountNote ? `${id}-note` : (short && goId) || undefined}
            aria-invalid={Boolean(amountError) || short || undefined}
            autoComplete="off"
            className={styles.amountInput}
            disabled={locked}
            id={id}
            inputMode="decimal"
            {...decimalFieldProps((text) => edit(() => setAmount(text)))}
            placeholder="0"
            value={amount}
          />
        </AmountFit>
        <Seg
          aria-label="Coin to send"
          className={styles.coinPick}
          disabled={locked}
          fit
          items={[{ value: "SUI", label: coin("SUI", bridgeDestinations().SUI.logo) }, { value: "USDC", label: coin("USDC", bridgeDestinations().USDC.logo) }]}
          onValueChange={(next) => edit(() => { setFrom(next); setAmount(""); })}
          size="sm"
          value={from}
        />
      </div>
      <div className={clsx(coinStyles.amtFoot, styles.amountBalance)}>
        {amountNote ? <span className={styles.amountError} id={`${id}-note`} role={amountError ? "alert" : "status"}><DiagnosticText message={amountNote} /></span> : null}
        {!amountError && balanceLabel !== null ? <span>{balanceLabel}</span> : null}
      </div>
      <div className={styles.amountPresets}>
        <BridgeOutPresets form={form} />
      </div>
    </div>
  );
}

function BridgeOutPresets({ form }: { form: BridgeOutView }) {
  const { amount, balance, edit, input, locked, setAmount } = form;
  if (balance.status === "unavailable" && balance.retry) return <KitButton disabled={locked} onClick={balance.retry} size="xs" variant="text">Refresh balance</KitButton>;
  if (balance.status !== "ready") return <AmountPresets />;
  const { atoms } = balance;
  const figure = (preset: AmountPick) => decimal(sellPresetAtoms(preset, { atoms, decimals: input.decimals }).toString(), input.decimals);
  return <AmountPresets disabled={locked} off={() => atoms === ZERO_ATOMS} selected={(percents) => typedPreset(amount, (text) => parseBridgeAmount(text, input.decimals).atoms, figure, percents)} onPick={(preset) => edit(() => setAmount(figure(preset)))} />;
}

function BridgeOutDestination({ action, chooseChain, form, wallets }: {
  action: RefObject<HTMLButtonElement | null>;
  chooseChain: BridgeChainChoice["choose"];
  form: BridgeOutView;
  wallets: BridgeFormProps["wallets"];
}) {
  const { chain, info, source, locked, edit, estimated, setTo, to, recipient } = form;
  const { kind, label } = info;
  const [native, usdc] = info.tokens;
  return (
    <div className={coinStyles.amt}>
      <div className={styles.sourceRow}>
        <ChainChoice side="To" chain={chain} disabled={locked} onChange={(next) => edit(() => chooseChain(next))} />
        {source.current ? (
          <SourceWalletMenu
            current={source.current}
            disabled={locked}
            fallbackFocus={action}
            label={`${label} wallet`}
            onChoose={(next) => edit(() => wallets.choose(kind, next))}
            onConnect={() => wallets.connect(kind)}
            onDisconnect={() => edit(() => wallets.disconnect(kind))}
            options={source.options}
          />
        ) : null}
      </div>
      <div className={coinStyles.amtRow}>
        <AmountFit value={estimated ?? "—"}>
          <b className={coinStyles.amtVal}>{estimated ?? "—"}</b>
        </AmountFit>
        <Seg
          aria-label="Coin to receive"
          className={styles.coinPick}
          disabled={locked}
          fit
          items={[{ value: "native", label: coin(native.symbol, native.logo) }, { value: "USDC", label: coin(usdc.symbol, usdc.logo) }]}
          onValueChange={(next) => edit(() => setTo(next))}
          size="sm"
          value={to}
        />
      </div>
      <div className={coinStyles.amtFoot}>
        <span>Estimated on {label}</span>
        {recipient ? <CopyAddress copyLabel={`Copy ${label} wallet address`} value={recipient} /> : null}
      </div>
    </div>
  );
}

function BridgeOutMessage({ form, signedIn }: { form: BridgeOutView; signedIn: boolean }) {
  const { minimum, notice, pending, wallet } = form;
  if (pending) return <PendingBridgeOut form={form} pending={pending} />;
  if (notice && withoutDiagnostic(notice) !== notice) {
    return <p className={styles.message} data-tone="error" role="alert"><DiagnosticText message={notice} /></p>;
  }
  const sendNote = signedIn && wallet && minimum ? bridgeOutBalanceNote(form) : null;
  return (
    <div className={styles.quoteMessage}>
      <BridgeOutRate form={form} />
      {sendNote ? (
        <p className={styles.sendNote} role="status"><DiagnosticText message={sendNote} /></p>
      ) : null}
    </div>
  );
}

function BridgeOutRate({ form }: { form: BridgeOutView }) {
  const { ask, minimum, notice } = form;
  if (form.quoteIssue) return <p className={styles.message} role="status"><DiagnosticText message={form.quoteIssue.text} /></p>;
  if (ask && minimum) return (
    <BridgeOutMoney form={form} minimum={minimum} />
  );
  if (notice) return <p className={styles.message} role="status">{notice}</p>;
  return ask ? <BridgeQuoteLoading /> : null;
}

function BridgeOutMoney({ form, minimum }: { form: BridgeOutView; minimum: string }) {
  const { chain, from, info, notice, refreshingRate, refund, slippageBps, to } = form;
  const [native, usdc] = info.tokens;
  return (
    <BridgeQuoteSummary
      notice={notice}
      refreshing={refreshingRate}
      quote={{
        receive: { amount: minimum, asset: to === "native" ? native : usdc, estimate: estimatesBridgeOutReceipt({ chain, to }) },
        slippageBps,
        sourceSlippageBps: from === "SUI" ? MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS : undefined,
        refund: refund === null ? undefined : { amount: refund, asset: usdc, label: `On ${info.label}`, minimum: true, afterFees: true },
      }}
    />
  );
}

/** `onCheck` only where no main button offers the check. */
export function PendingBridgeOut({ form, onCheck, pending }: Readonly<{ form: BridgeOutView; onCheck?: () => void; pending: NonNullable<BridgeOutView["pending"]> }>) {
  const { acknowledge, notice, resolution, settlement } = form;
  const canStartAgain = !settlement.isError && resolution?.canAcknowledge && resolution.digest === pending.digest;
  const status = canStartAgain ? "Check your last send before starting another." : "Checking your last send.";
  const line = settlement.isError
    ? publicErrorMessage(settlement.error, "Couldn’t check your last send. Try again.", "bridge_settlement_failed")
    : status;
  return (
    <div className={styles.message} role="status">
      <div><DiagnosticText message={line} /></div>
      <a className={styles.receiptLink} href={explorerLink(pending.digest)} rel="noopener noreferrer" target="_blank" title={pending.digest}>
        Mayan · {shortAddress(pending.digest)}
      </a>
      {onCheck ? <KitButton disabled={settlement.isFetching} onClick={onCheck} size="xs" variant="text">Check send</KitButton> : null}
      {canStartAgain ? <KitButton disabled={settlement.isFetching} onClick={acknowledge} size="xs" variant="text">I checked. Start a new bridge.</KitButton> : null}
      {notice ? <span><DiagnosticText message={notice} /></span> : null}
    </div>
  );
}
