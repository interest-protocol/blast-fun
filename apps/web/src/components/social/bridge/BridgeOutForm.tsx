"use client";

import { useQuery } from "@tanstack/react-query";
import { hexlify, toUtf8Bytes } from "ethers";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEventHandler, type RefObject } from "react";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { MAYAN_BRIDGE_NETWORKS, mayanBridgeOutput, type MayanBridgeNetwork, type MayanBridgeOutput } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import {
  estimatesBridgeOutReceipt,
  MAYAN_BRIDGE_OUT_APPROVAL_MS,
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS,
  mayanBridgeOutMessage,
  mayanBridgeOutQuoteRequest,
  mayanBridgeOutReceipt,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { useSheetOpen } from "#web/components/blast-ui/Sheet.tsx";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { readBrowserStorage } from "#web/lib/browser-storage.ts";
import { diagnosticMessage, PublicError, publicErrorMessage, splitDiagnostic } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";

import { accountSwitchSignal } from "../account-selection.ts";
import { blastWalletSigner } from "../commit/commit-signers.ts";
import { AmountPresets } from "../coins/AmountPresets.tsx";
import { useBalancesContext } from "../coins/balances.tsx";
import coinStyles from "../coins/coins.module.css";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers.tsx";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { priceQuery } from "../prices/price-client.ts";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate.tsx";
import { sendSponsored, signExactly } from "../sponsored-transaction.ts";
import { sellPresetAtoms } from "../trade/trade-ticket.ts";
import { useWalletSession } from "../WalletSession.tsx";

import { BridgeDirection } from "./BridgeDirection.tsx";
import type { BridgeChainChoice, BridgeFormProps } from "./BridgeForm.tsx";
import { ChainChoice } from "./ChainChoice.tsx";
import { BridgeLogo } from "./BridgeLogo.tsx";
import { BridgeQuoteLoading, BridgeQuoteSummary } from "./BridgeQuoteSummary.tsx";
import { BridgeLossSheet } from "./BridgeLossSheet.tsx";
import { bridgeBalanceText, CHAINS, DESTINATIONS, parseBridgeAmount, sourceAddressKey } from "./bridge-model.ts";
import { bridgeOutAbort, prepareBridgeOut, previewBridgeOut, recentBridgeOut, settleBridgeOut, sponsoredBridgeOutBytes } from "./bridge-out-client.ts";
import { bridgeOutLoss, lossNeedsReview, type Loss } from "./bridge-safety.ts";
import { explorerLink, mergeRows, type BridgeRow, type Eip1193, type SourceWallet } from "./bridge-sdk.ts";
import { BridgeFooter } from "./RecentBridges.tsx";
import { dropSendRecord, saveSendRecord, subscribeSendRecords, withSendLock } from "./send-record.ts";
import { SourceWalletMenu } from "./SourceWalletMenu.tsx";
import styles from "./bridge.module.css";

type Approval = MayanBridgeOutTerms["approval"];
type BridgeOutFormProps = BridgeFormProps & Readonly<{ chainChoice: BridgeChainChoice; onFlip: MouseEventHandler<HTMLButtonElement> }>;
type Check = Readonly<{ key: string; approval: Approval; loss: Loss }>;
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
  onSubmit: (receipt: string) => void;
}>;

async function recipientChainMatches(provider: Eip1193, chainId: number): Promise<boolean> {
  const active = await provider.request({ method: "eth_chainId" });
  return typeof active === "string" && /^0x[0-9a-f]+$/i.test(active) && Number(active) === chainId;
}

async function confirmRecipient({ wallet, terms, current, onStep }: Pick<BridgeOutSession, "wallet" | "terms" | "current" | "onStep">): Promise<string | null> {
  const { chainId, label } = MAYAN_BRIDGE_NETWORKS[terms.ask.chain];
  const bytes = toUtf8Bytes(mayanBridgeOutMessage(terms));
  if (wallet.kind === "solana") {
    onStep("Confirm Solana wallet");
    return current() && wallet.signMessage ? hexlify(await wallet.signMessage(bytes)) : null;
  }

  let provider = await wallet.provider();
  const matches = await recipientChainMatches(provider, chainId);
  if (!current()) return null;
  if (!matches) {
    onStep(`Switch to ${label}`);
    const switchError = new PublicError(`Switch your wallet to ${label}, then try Bridge again.`, { code: "bridge_wallet_wrong_chain" });
    await wallet.switchChain(chainId).catch(() => { throw switchError; });
    if (!current()) return null;
    provider = await wallet.provider();
    if (!await recipientChainMatches(provider, chainId)) throw switchError;
  }

  if (!current()) return null;
  onStep(`Confirm ${label} wallet`);
  const proof = await provider.request({ method: "personal_sign", params: [hexlify(bytes), wallet.address] });
  return typeof proof === "string" ? proof : null;
}

async function executeBridgeOut({ wallet, signer, current, signal, getAccessToken, terms, onStep, onSubmit }: BridgeOutSession) {
  const proof = await confirmRecipient({ wallet, terms, current, onStep });
  if (!current()) return null;
  if (proof === null) return { status: "notice", text: "Wallet confirmation cancelled. Try again." } as const;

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
  if (sponsorship.expires_at_ms <= Date.now()) return expiredQuote;
  if (!transaction) throw new Error("Bridge signing data changed");
  onStep("Sign in Sui wallet");
  const signed = await signExactly(signer, transaction.bytes, signal);
  if (!current()) return null;
  if (sponsorship.expires_at_ms <= Date.now()) return expiredQuote;
  if (signed.status !== "signed") return { status: "notice", text: "Sui signature cancelled. Try again." } as const;

  // Keep the digest and reservation before asking the server to submit.
  const receipt = JSON.stringify({
    digest: transaction.digest,
    reservationId: sponsorship.reservation_id,
    expiresAtMs: sponsorship.expires_at_ms,
  });
  onSubmit(receipt);
  onStep("Sending");
  const outcome = await sendSponsored({ getAccessToken }, sponsorship.reservation_id, signed.signature);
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
  checkLoss: () => Promise<Loss | null>;
  acceptedLoss?: Loss;
  onLoss: (loss: Loss) => void;
}>;

async function runBridgeOut({ checkLoss, acceptedLoss, onLoss, accountKey, getSigner, terms, ...session }: BridgeOutFlow) {
  session.onStep("Checking rate");
  const loss = await checkLoss();
  if (!session.current()) return null;
  if (loss !== null && lossNeedsReview(loss, acceptedLoss)) {
    onLoss(loss);
    return null;
  }

  return withSendLock(accountKey, async () => {
    if (!session.current() || parseReceipt(readBrowserStorage("local", accountKey))) return null;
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

function bridgeOutAction(signedIn: boolean, wallet: SourceWallet | null, repriced: boolean, label: string) {
  if (!signedIn) return "Sign in";
  if (!wallet) return `Connect ${label} wallet`;
  return repriced ? "Bridge at new rate" : "Bridge";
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
  const accountKey = sender ? `blast:mayan-send:${sender}` : null;
  const recorded = useSyncExternalStore(subscribeSendRecords, () => accountKey ? readBrowserStorage("local", accountKey) : null, () => null);
  const pending = parseReceipt(recorded);
  const historyKey = ["bridge", "out", "recent", sessionIdentity, sender] as const;
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => recentBridgeOut({ getAccessToken, signal }).then(unwrapApiResult),
    enabled: Boolean(sheetOpen && signedIn && sender),
    retry: false,
  }, queryClient);
  const settlement = useQuery({
    queryKey: ["bridge", "out", "settlement", sessionIdentity, sender, pending?.reservationId],
    queryFn: ({ signal }) => settleBridgeOut({ getAccessToken, signal }, pending!.reservationId).then(unwrapApiResult),
    enabled: Boolean(sheetOpen && signedIn && pending),
    refetchInterval: () => shouldPollReceipt(pending) ? 10_000 : false,
    retry: false,
  }, queryClient);
  const rows: BridgeRow[] = (history.data ?? []).map((row) => ({
    at: row.at, hash: row.digest, chain: row.chain, fromAmount: decimal(row.amountIn64, MAYAN_BRIDGE_OUT_INPUTS[row.from].decimals),
    fromSymbol: row.from, toSymbol: mayanBridgeOutput(row.chain, row.to).symbol, toAmount: null, outbound: true,
    state: row.state === "failed_execution" ? "failed" : "pending",
  }));
  const resolution = settlement.data;
  useLayoutEffect(() => {
    if (!accountKey || !recorded || !resolution || resolution.digest !== parseReceipt(recorded)?.digest ||
        !terminalSettlement(resolution.state)) return;
    const controller = new AbortController();
    void withSendLock(accountKey, async () => {
      if (controller.signal.aborted || readBrowserStorage("local", accountKey) !== recorded) return;
      dropSendRecord(accountKey);
      if (resolution.state === "executed") balancesChanged();
      void queryClient.invalidateQueries({ queryKey: ["bridge", "out", "recent", sessionIdentity, sender] });
    }, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) console.error("Couldn’t clear the settled bridge record", error);
    });
    return () => controller.abort();
  }, [accountKey, balancesChanged, queryClient, recorded, resolution, sender, sessionIdentity]);

  function acknowledge() {
    if (!accountKey || !recorded || !resolution?.canAcknowledge || resolution.digest !== pending?.digest) return;
    void withSendLock(accountKey, async () => {
      if (readBrowserStorage("local", accountKey) !== recorded) return;
      dropSendRecord(accountKey);
      void queryClient.invalidateQueries({ queryKey: historyKey });
    }).catch(() => setNotice("Close the bridge in your other tab and try again."));
  }

  return { accountKey, acknowledge, history, historyKey, pending, resolution, rows, settlement };
}

function readBridgeOutQuote(currentAmount: string | undefined, settled: string, rates: {
  preview: Approval | null | undefined;
  repriced?: Approval;
  decimals: number;
}) {
  const approval = rates.repriced ?? (currentAmount === settled ? rates.preview : null);
  return {
    approval,
    minimum: approval ? decimal(approval.minimumOut, rates.decimals) : null,
    refund: approval?.minimumRefundUsdc == null ? null : decimal(approval.minimumRefundUsdc, 6),
  };
}

function sourceBalance(balance: WalletCoinBalance, atoms: bigint | null, from: MayanBridgeOutTerms["ask"]["from"]) {
  if (balance.status !== "ready") return { balanceLabel: "Balance —", short: false };
  const { decimals } = MAYAN_BRIDGE_OUT_INPUTS[from];
  return {
    balanceLabel: `Balance ${bridgeBalanceText(balance.atoms, decimals)} ${from}`,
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
  changed: Readonly<{ key: string; approval: Approval }> | null;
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
  const repriced = changed?.key === key ? changed.approval : undefined;
  const { approval, minimum, refund } = readBridgeOutQuote(atomText, settled, {
    preview: quote.data, repriced, decimals: output.decimals,
  });
  const { balanceLabel, short } = sourceBalance(balance, atoms, from);
  return { amountError, approval, ask, atoms, balance, balanceLabel, input, key, minimum, output, quote, refund, repriced, short, waitingForAmount };
}

function useBridgeOut({ wallets, blastAddress, signedIn, chainChoice }: BridgeOutFormProps) {
  const { chain } = chainChoice;
  const info = CHAINS[chain];
  const [from, setFrom] = useState<"SUI" | "USDC">("SUI");
  const [to, setTo] = useState<MayanBridgeOutput>("native");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [changed, setChanged] = useState<Readonly<{ key: string; approval: Approval }> | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [lossOpen, setLossOpen] = useState(false);
  const [sent, setSent] = useState<readonly BridgeRow[]>([]);
  const viewer = useSocialViewer();
  const walletSession = useWalletSession();
  const captureScope = useCaptureViewerScope();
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
  const { amountError, approval, ask, atoms, balance, balanceLabel, input, key, minimum, output, quote, refund, repriced, short, waitingForAmount } = useBridgeOutQuote({
    chain, from, to, amount, sender, recipient, signedIn, sheetOpen, paused: Boolean(step), changed,
  });
  const active = useRef(key);
  useLayoutEffect(() => { active.current = key; }, [key]);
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
  const busy = step !== null;
  const source = wallets.sources[info.kind];
  const locked = busy || (lossOpen && check !== null);

  function edit(work: () => void) {
    setChanged(null);
    setNotice(null);
    work();
  }

  function send(confirmed?: Check) {
    if (!sendInput || !accountKey || work.current || !life.current) return;
    const { wallet, sender, recipient, ask, approval } = sendInput;
    const scope = captureScope();
    const { signal, release } = bridgeOutAbort([life.current.signal, accountSwitchSignal]);
    const current = () => !signal.aborted && scope() && active.current === key;
    if (!current()) return release();
    work.current = true;
    setNotice(null);
    const agreed = confirmed?.approval ?? approval;
    void runBridgeOut({
      wallet, signal, current, accountKey, getAccessToken, terms: { ask, approval: agreed, sender, recipient },
      getSigner: () => blastWalletSigner(
        { address: sender, signer: walletSession.selection === "wallet" || viewer.sessionIdentity === "wallet" ? "wallet" : "privy" },
        () => privy.current?.signer() ?? null,
      ),
      acceptedLoss: confirmed?.loss,
      checkLoss: () => bridgeOutLoss({
        sent: Number(ask.amountIn64) / 10 ** input.decimals,
        minimum: Number(agreed.minimumOut) / 10 ** output.decimals,
        from, chain, to,
        read: (id) => queryClient.fetchQuery(priceQuery({ kind: "coin", id, window: "24h" })),
      }),
      onLoss: (loss) => {
        setCheck({ key, approval: agreed, loss });
        setLossOpen(true);
      },
      onStep: setStep,
      onSubmit: (receipt) => {
        saveSendRecord(accountKey, receipt);
        setAmount("");
        setChanged(null);
      },
    }).then((result) => {
      if (!result) return;
      if (result.status !== "sent" && !current()) return;
      if (result.status === "sent") {
        void queryClient.invalidateQueries({ queryKey: historyKey });
        const complete = bridgeOutComplete(result);
        if (complete) balances.changed();
        if (signal.aborted || !scope()) return;
        if (complete) {
          setSent((rows) => mergeRows([{
            hash: result.digest, chain, fromAmount: decimal(ask.amountIn64, input.decimals),
            fromSymbol: from, toSymbol: output.symbol, toAmount: null, state: "pending", at: new Date().toISOString(), outbound: true,
          }], rows));
        }
        setNotice(outcomeMessage(complete, readBrowserStorage("local", accountKey), info.label));
      } else if (result.status === "rate_changed") {
        setChanged({ key, approval: result.approval });
        setNotice("Rate changed. Review the new amount.");
      } else {
        setNotice(result.text);
      }
    }).catch((error: unknown) => {
      if (current()) setNotice(publicErrorMessage(error, "Couldn’t send. Check your wallets and try again.", "bridge_send_failed"));
    }).finally(() => {
      release();
      work.current = false;
      setStep(null);
    });
  }

  const actionLabel = bridgeOutAction(signedIn, wallet, Boolean(repriced), info.label);
  const disableSend = signedIn && Boolean(wallet) && !sendInput;
  return {
    acknowledge, actionLabel, amount, amountError, ask, balance, balanceLabel, busy, chain, check, disableSend, edit,
    from, history, info, input, key, locked, lossOpen, minimum, notice, onPrivy, output, pending, quote,
    recipient, refreshingRate, refund, resolution, rows: mergeRows(sent, rows), send, sender, setAmount,
    setCheck, setFrom, setLossOpen, setTo, settlement, sheetOpen, short, source, step, to, waitingForAmount, wallet,
  };
}

type BridgeOutView = ReturnType<typeof useBridgeOut>;

export function BridgeOutForm(props: BridgeOutFormProps) {
  const form = useBridgeOut(props);
  const action = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const { actionLabel, busy, check, disableSend, history, key, locked, lossOpen, onPrivy, send, setCheck, setLossOpen, sheetOpen, step, wallet } = form;
  const { signedIn, chainChoice, flipRef, onArrived, onFlip, onSignIn, sdk, wallets } = props;
  return (
    <div className={styles.form}>
      <PrivyCoinSignerBridge onChange={onPrivy} />
      <div className={styles.body}>
        <div className={styles.panels}>
          <BridgeOutSource form={form} />
          <BridgeDirection chain={form.chain} disabled={form.locked} flipRef={flipRef} onFlip={onFlip} outgoing />
          <BridgeOutDestination action={action} form={form} wallets={wallets} chooseChain={chainChoice.choose} />
        </div>
        <div className={styles.messageSlot} id={noticeId}><BridgeOutMessage form={form} signedIn={signedIn} /></div>
        {sheetOpen ? <BridgeFooter now={Date.now} onArrived={onArrived} onRetry={history.isError ? () => { void history.refetch(); } : undefined} rows={form.rows} sdk={sdk} /> : null}
      </div>
      <Button
        aria-describedby={noticeId}
        className={styles.action}
        disabled={locked || disableSend}
        focusableDisabled
        loading={busy}
        loadingLabel={step ?? "Bridging"}
        onClick={!signedIn ? onSignIn : !wallet ? () => wallets.connect(form.info.kind) : () => { void send(); }}
        ref={action}
        size="lg"
        variant="primary"
      >
        {actionLabel}
      </Button>
      {check ? <BridgeLossSheet loss={check.loss} onBack={() => setLossOpen(false)} onClosed={() => setCheck((active) => active === check ? null : active)} onSend={() => {
        setLossOpen(false);
        if (check.key === key) void send(check);
      }} open={lossOpen && check.key === key} /> : null}
    </div>
  );
}

function BridgeOutSource({ form }: { form: BridgeOutView }) {
  const id = useId();
  const { sender, amount, amountError, locked, from, input, edit, setAmount, setFrom, balanceLabel, balance, short } = form;
  const amountNote = amountError ?? (short ? `Not enough ${from} to send.` : undefined);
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
            aria-describedby={amountNote ? `${id}-note` : undefined}
            aria-invalid={Boolean(amountError) || undefined}
            autoComplete="off"
            className={styles.amountInput}
            disabled={locked}
            id={id}
            inputMode="decimal"
            onChange={(event) => edit(() => setAmount(event.currentTarget.value))}
            placeholder="0"
            value={amount}
          />
        </AmountFit>
        <Segmented
          className={styles.coinPick}
          disabled={locked}
          label="Coin to send"
          onChange={(next) => edit(() => { setFrom(next); setAmount(""); })}
          options={[["SUI", coin("SUI", DESTINATIONS[0].logo)], ["USDC", coin("USDC", DESTINATIONS[1].logo)]]}
          size="sm"
          value={from}
        />
      </div>
      <div className={`${coinStyles.amtFoot} ${styles.amountBalance}`}>
        {amountNote ? <span className={styles.amountError} id={`${id}-note`} role={amountError ? "alert" : "status"}><DiagnosticText message={amountNote} /></span> : null}
        {!amountError ? <span>{balanceLabel}</span> : null}
      </div>
      <div className={styles.amountPresets}>
        {balance.status === "unavailable" && balance.retry ? <Button disabled={locked} onClick={balance.retry} size="sm" variant="ghost">Refresh balance</Button> : (
          <AmountPresets disabled={locked || balance.status !== "ready" || balance.atoms === ZERO_ATOMS} onPick={(preset) => {
            if (balance.status === "ready") edit(() => setAmount(decimal(sellPresetAtoms(preset, { atoms: balance.atoms, decimals: input.decimals }).toString(), input.decimals)));
          }} />
        )}
      </div>
    </div>
  );
}

function BridgeOutDestination({ action, chooseChain, form, wallets }: {
  action: RefObject<HTMLButtonElement | null>;
  chooseChain: BridgeChainChoice["choose"];
  form: BridgeOutView;
  wallets: BridgeFormProps["wallets"];
}) {
  const { chain, info, source, locked, edit, setTo, to, minimum, recipient } = form;
  const { kind, label } = info;
  const [native, usdc] = info.tokens;
  return (
    <div className={`${coinStyles.amt} ${coinStyles.amtOut}`}>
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
        <AmountFit value={minimum ?? "—"}>
          <b className={coinStyles.amtVal}>{minimum ?? "—"}</b>
        </AmountFit>
        <Segmented
          className={styles.coinPick}
          disabled={locked}
          label="Coin to receive"
          onChange={(next) => edit(() => setTo(next))}
          options={[["native", coin(native.symbol, native.logo)], ["USDC", coin(usdc.symbol, usdc.logo)]]}
          size="sm"
          value={to}
        />
      </div>
      {recipient ? <div className={coinStyles.amtFoot}><CopyAddress copyLabel={`Copy ${label} wallet address`} value={recipient} /></div> : null}
    </div>
  );
}

function bridgeOutReadyLine({ ask, balance, sender, wallet }: BridgeOutView): string | null {
  if (wallet?.kind === "solana" && !wallet.signMessage) return "Use a Solana wallet that can sign messages.";
  if (!ask) return "Enter an amount.";
  if (!sender) return "Getting your Blast wallet ready…";
  if (balance.status !== "ready") {
    return balance.status === "unavailable"
      ? diagnosticMessage("Couldn’t load your balance.", { code: "bridge_balance_failed" })
      : "Getting your Blast wallet ready…";
  }
  return null;
}

function BridgeOutMessage({ form, signedIn }: { form: BridgeOutView; signedIn: boolean }) {
  const { ask, minimum, notice, pending, refreshingRate, wallet } = form;
  if (pending) return <PendingBridgeOut form={form} pending={pending} />;
  if (notice && splitDiagnostic(notice).detail) {
    return <p className={styles.message} data-tone="error" role="alert"><DiagnosticText message={notice} /></p>;
  }
  const sendNote = signedIn && wallet && (minimum || !ask)
    ? bridgeOutReadyLine(form) ?? (minimum && refreshingRate ? "Refreshing rate…" : null)
    : null;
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
  const { ask, minimum, notice, quote, waitingForAmount } = form;
  if (ask && minimum) return (
    <BridgeOutMoney form={form} minimum={minimum} sendAmount={decimal(ask.amountIn64, form.input.decimals)} />
  );
  if (notice) return <p className={styles.message} role="status">{notice}</p>;
  if (!ask) return null;
  if (waitingForAmount || quote.isFetching) return <BridgeQuoteLoading />;
  if (quote.isError) return (
    <div className={styles.message} role="status">
      <DiagnosticText message={publicErrorMessage(quote.error, "Couldn’t load the rate.", "bridge_quote_failed")} /> <Button onClick={() => { void quote.refetch(); }} size="xs" variant="ghost">Try again</Button>
    </div>
  );
  if (quote.data !== null) return <BridgeQuoteLoading />;
  return <p className={styles.message} role="status"><DiagnosticText message={NO_ROUTE} /></p>;
}

function BridgeOutMoney({ form, minimum, sendAmount }: {
  form: BridgeOutView;
  minimum: string;
  sendAmount: string;
}) {
  const { chain, from, info, notice, refund, to } = form;
  const [native, usdc] = info.tokens;
  return (
    <BridgeQuoteSummary
      notice={notice}
      quote={{
        send: { amount: sendAmount, asset: DESTINATIONS[from === "SUI" ? 0 : 1] },
        receive: { amount: minimum, asset: to === "native" ? native : usdc, chain: info.label, estimate: estimatesBridgeOutReceipt({ chain, to }) },
        refund: refund === null ? undefined : { amount: refund, asset: usdc, label: `On ${info.label}`, minimum: true, afterFees: true },
      }}
    />
  );
}

function PendingBridgeOut({ form, pending }: { form: BridgeOutView; pending: NonNullable<BridgeOutView["pending"]> }) {
  const { acknowledge, notice, resolution, settlement } = form;
  const canStartAgain = resolution?.canAcknowledge && resolution.digest === pending.digest;
  const status = canStartAgain ? "Check your last send before starting another." : "Checking your last send.";
  const line = settlement.isError
    ? publicErrorMessage(settlement.error, "Couldn’t check your last send. Try again.", "bridge_settlement_failed")
    : status;
  return (
    <div className={styles.message} role="status">
      <DiagnosticText message={line} />
      {" "}<TransactionLink href={explorerLink(pending.digest)} label="View on Mayan" />
      <Button disabled={settlement.isFetching} onClick={() => { void settlement.refetch(); }} size="xs" variant="ghost">Check send</Button>
      {canStartAgain ? <Button onClick={acknowledge} size="xs" variant="ghost">I checked. Start a new bridge.</Button> : null}
      {notice ? <span><DiagnosticText message={notice} /></span> : null}
    </div>
  );
}
