"use client";

import { useQuery } from "@tanstack/react-query";
import { hexlify, toUtf8Bytes } from "ethers";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import {
  MAYAN_BRIDGE_OUT_APPROVAL_MS,
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_OUTPUTS,
  MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS,
  mayanBridgeOutMessage,
  mayanBridgeOutQuoteRequest,
  mayanBridgeOutReceipt,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { useSheetOpen } from "#web/components/blast-ui/Sheet.tsx";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { readBrowserStorage } from "#web/lib/browser-storage.ts";
import { decimalText, pasteDecimal } from "#web/lib/decimal-input.ts";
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
import { fmtLive, parseAtoms, sellPresetAtoms } from "../trade/trade-ticket.ts";
import { useWalletSession } from "../WalletSession.tsx";

import { BridgeDirection } from "./BridgeDirection.tsx";
import type { BridgeFormProps } from "./BridgeForm.tsx";
import { BridgeLogo } from "./BridgeLogo.tsx";
import { BridgeLossSheet } from "./BridgeLossSheet.tsx";
import { bridgeBalanceText, CHAINS, DESTINATIONS } from "./bridge-model.ts";
import { prepareBridgeOut, previewBridgeOut, recentBridgeOut, settleBridgeOut, sponsoredBridgeOutBytes } from "./bridge-out-client.ts";
import { asksFirst, bridgeOutLoss, type Loss } from "./bridge-safety.ts";
import { explorerLink, mergeRows, type BridgeRow, type EvmWallet } from "./bridge-sdk.ts";
import { BridgeFooter } from "./RecentBridges.tsx";
import { dropSendRecord, saveSendRecord, subscribeSendRecords, withSendLock } from "./send-record.ts";
import { SourceWalletMenu } from "./SourceWalletMenu.tsx";
import styles from "./bridge.module.css";

type Approval = MayanBridgeOutTerms["approval"];
type Check = Readonly<{ key: string; approval: Approval; loss: Loss }>;
const noToken = async () => null;
const ZERO_ATOMS = 0n;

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
  wallet: EvmWallet;
  signer: NonNullable<ReturnType<typeof blastWalletSigner>>;
  current: () => boolean;
  signal: AbortSignal;
  getAccessToken: NonNullable<ReturnType<typeof useSocialViewer>["getAccessToken"]>;
  terms: MayanBridgeOutTerms;
  onStep: (step: string) => void;
  onSubmit: (receipt: string) => void;
}>;

async function executeBridgeOut({ wallet, signer, current, signal, getAccessToken, terms, onStep, onSubmit }: BridgeOutSession) {
  onStep("Confirm Ethereum wallet");
  const provider = await wallet.provider();
  if (!current()) return null;
  const proof = await provider.request({ method: "personal_sign", params: [hexlify(toUtf8Bytes(mayanBridgeOutMessage(terms))), wallet.address] });
  if (!current()) return null;
  if (typeof proof !== "string") return { status: "notice", text: "Ethereum confirmation cancelled. Try again." } as const;

  onStep("Preparing bridge");
  const prepared = await prepareBridgeOut({ getAccessToken, signal }, terms, proof);
  if (!current()) return null;
  if (prepared.status !== "ok") {
    if (prepared.code === "rate_limited") return { status: "notice", text: "Bridge limit reached. Try again later." } as const;
    if (prepared.code === "bridge_withdraw_conflict") {
      return { status: "notice", text: "A bridge is already being prepared. Try again shortly." } as const;
    }
    return { status: "notice", text: "Couldn’t prepare your bridge. Try again." } as const;
  }
  if (prepared.body.status === "no_route") return { status: "notice", text: "No route for this amount. Try sending more." } as const;
  if (prepared.body.status === "rate_changed") return prepared.body;

  const sponsorship = prepared.body.sponsorship;
  const transaction = sponsoredBridgeOutBytes(sponsorship, terms.sender);
  if (!transaction) throw new Error("Bridge signing data changed");
  onStep("Sign in Sui wallet");
  const signed = await signExactly(signer, transaction.bytes, signal);
  if (!current()) return null;
  if (signed.status !== "signed") return { status: "notice", text: "Sui signature cancelled. Try again." } as const;
  if (sponsorship.expires_at_ms <= Date.now()) return { status: "notice", text: "That quote expired. Try again." } as const;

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

function outcomeMessage(complete: boolean, receipt: string | null) {
  if (complete) return "On the way to Ethereum.";
  return receipt ? "Checking your Sui send." : "The bridge didn’t go through. Try again.";
}

type BridgeOutFlow = Omit<BridgeOutSession, "signer" | "terms"> & Readonly<{
  terms: Omit<MayanBridgeOutTerms, "idempotencyKey" | "expiresAtMs">;
  accountKey: string;
  getSigner: () => ReturnType<typeof blastWalletSigner>;
  checkLoss: (() => Promise<Loss>) | null;
  onLoss: (loss: Loss) => void;
}>;

async function runBridgeOut({ checkLoss, onLoss, accountKey, getSigner, terms, ...session }: BridgeOutFlow) {
  if (checkLoss) {
    session.onStep("Checking rate");
    const loss = await checkLoss();
    if (!session.current()) return null;
    if (asksFirst(loss)) {
      onLoss(loss);
      return null;
    }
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

function bridgeOutAction(signedIn: boolean, wallet: EvmWallet | null, repriced: boolean) {
  if (!signedIn) return "Sign in";
  if (!wallet) return "Connect Ethereum wallet";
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
  const balances = useBalancesContext();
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
    at: row.at, hash: row.digest, chain: "ethereum", fromAmount: decimal(row.amountIn64, MAYAN_BRIDGE_OUT_INPUTS[row.from].decimals),
    fromSymbol: row.from, toSymbol: row.to, toAmount: null, outbound: true,
    state: row.state === "failed_execution" ? "failed" : "pending",
  }));
  const resolution = settlement.data;
  useLayoutEffect(() => {
    if (!accountKey || !recorded || !resolution || resolution.digest !== parseReceipt(recorded)?.digest ||
        readBrowserStorage("local", accountKey) !== recorded) return;
    if (!terminalSettlement(resolution.state)) return;
    dropSendRecord(accountKey);
    if (resolution.state === "executed") balances.changed();
    void queryClient.invalidateQueries({ queryKey: ["bridge", "out", "recent", sessionIdentity, sender] });
  }, [accountKey, balances, queryClient, recorded, resolution, sender, sessionIdentity]);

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
    refundFee: approval?.maximumRefundFeeUsdc == null ? null : decimal(approval.maximumRefundFeeUsdc, 6),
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
  wallet: EvmWallet | null;
  sender: string | null;
  recipient: string | null;
  ask: MayanBridgeOutTerms["ask"] | null;
  approval: Approval | null | undefined;
  amount: string | undefined;
  blocked: boolean;
}) {
  if (!wallet || !sender || !recipient || !ask || !approval || ask.amountIn64 !== amount || blocked) return null;
  return { wallet, sender, recipient, ask, approval };
}

function useBridgeOutQuote({ from, to, amount, sender, recipient, signedIn, sheetOpen, paused, changed }: {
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
  const output = MAYAN_BRIDGE_OUT_OUTPUTS[to];
  const atoms = parseAtoms(amount, input.decimals);
  const settled = useDebouncedValue(atoms?.toString() ?? "", 350);
  const parsed = mayanBridgeOutQuoteRequest.safeParse({ from, to, amountIn64: settled });
  const ask = parsed.success ? parsed.data : null;
  const key = [from, to, atoms?.toString(), sender, recipient].join("|");
  const balance = useWalletCoinBalance(sender, input.contract, sheetOpen && signedIn);
  const quote = useQuery({
    queryKey: ["bridge", "out", "quote", sender, recipient, from, to, settled],
    queryFn: ({ signal }) => previewBridgeOut(ask!, sender!, recipient!, signal),
    enabled: Boolean(sheetOpen && ask && sender && recipient && !paused),
    staleTime: 15_000,
    retry: false,
  }, queryClient);
  const repriced = changed?.key === key ? changed.approval : undefined;
  const { approval, minimum, refund, refundFee } = readBridgeOutQuote(atoms?.toString(), settled, {
    preview: quote.data, repriced, decimals: output.decimals,
  });
  const { balanceLabel, short } = sourceBalance(balance, atoms, from);
  return { approval, ask, atoms, balance, balanceLabel, input, key, minimum, output, quote, refund, refundFee, repriced, short };
}

function useBridgeOut({ wallets, blastAddress, signedIn }: BridgeFormProps) {
  const [from, setFrom] = useState<"SUI" | "USDC">("SUI");
  const [to, setTo] = useState<"ETH" | "USDC">("ETH");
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
  const wallet = wallets.evm;
  const sender = blastAddress ? normalizeSuiAddress(blastAddress) : null;
  const recipient = wallet?.address.toLowerCase() ?? null;
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const { accountKey, acknowledge, history, historyKey, pending, resolution, rows, settlement } = useBridgeOutRecovery({ sender, signedIn, sheetOpen, setNotice });
  const { approval, ask, atoms, balance, balanceLabel, input, key, minimum, output, quote, refund, refundFee, repriced, short } = useBridgeOutQuote({
    from, to, amount, sender, recipient, signedIn, sheetOpen, paused: Boolean(step || pending), changed,
  });
  const active = useRef(key);
  useLayoutEffect(() => { active.current = key; }, [key]);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, [sheetOpen]);

  const unknown = pending !== null;
  const sendInput = bridgeOutSendInput({
    wallet, sender, recipient, ask, approval, amount: atoms?.toString(), blocked: balance.status !== "ready" || short || unknown,
  });
  const busy = step !== null;
  const source = wallets.sources.evm;
  const locked = busy || lossOpen;

  function edit(work: () => void) {
    setChanged(null);
    setNotice(null);
    work();
  }

  function send(confirmed?: Check) {
    if (!sendInput || !accountKey || work.current || !life.current) return;
    const { wallet, sender, recipient, ask, approval } = sendInput;
    const scope = captureScope();
    const signal = AbortSignal.any([life.current.signal, accountSwitchSignal]);
    const current = () => !signal.aborted && scope() && active.current === key;
    if (!current()) return;
    work.current = true;
    setNotice(null);
    const agreed = confirmed?.approval ?? approval;
    void runBridgeOut({
      wallet, signal, current, accountKey, getAccessToken, terms: { ask, approval: agreed, sender, recipient },
      getSigner: () => blastWalletSigner(
        { address: sender, signer: walletSession.selection === "wallet" || viewer.sessionIdentity === "wallet" ? "wallet" : "privy" },
        () => privy.current?.signer() ?? null,
      ),
      checkLoss: confirmed ? null : () => bridgeOutLoss({
        sent: Number(ask.amountIn64) / 10 ** input.decimals,
        minimum: Number(agreed.minimumOut) / 10 ** output.decimals,
        from, to,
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
            hash: result.digest, chain: "ethereum", fromAmount: decimal(ask.amountIn64, input.decimals),
            fromSymbol: from, toSymbol: to, toAmount: null, state: "pending", at: new Date().toISOString(), outbound: true,
          }], rows));
        }
        setNotice(outcomeMessage(complete, readBrowserStorage("local", accountKey)));
      } else if (result.status === "rate_changed") {
        setChanged({ key, approval: result.approval });
        setNotice("Rate changed. Review the new amount.");
      } else {
        setNotice(result.text);
      }
    }).catch(() => {
      if (current()) setNotice("Couldn’t send. Check your wallets and try again.");
    }).finally(() => {
      work.current = false;
      setStep(null);
    });
  }

  const actionLabel = bridgeOutAction(signedIn, wallet, Boolean(repriced));
  const disableSend = signedIn && Boolean(wallet) && !sendInput;
  return {
    acknowledge, actionLabel, amount, ask, balance, balanceLabel, busy, check, disableSend, edit,
    from, history, input, key, locked, lossOpen, minimum, notice, onPrivy, pending, quote,
    recipient, refund, refundFee, resolution, rows: mergeRows(sent, rows), send, sender, setAmount,
    setCheck, setFrom, setLossOpen, setTo, settlement, sheetOpen, short, source, step, to, unknown, wallet,
  };
}

type BridgeOutView = ReturnType<typeof useBridgeOut>;

export function BridgeOutForm({ onFlip, ...props }: BridgeFormProps & { onFlip: () => void }) {
  const form = useBridgeOut(props);
  const action = useRef<HTMLButtonElement>(null);
  const { actionLabel, busy, check, disableSend, history, key, locked, lossOpen, onPrivy, send, setCheck, setLossOpen, sheetOpen, step, wallet } = form;
  const { signedIn, onArrived, onSignIn, sdk, wallets } = props;
  return (
    <div className={styles.form}>
      <PrivyCoinSignerBridge onChange={onPrivy} />
      <div className={styles.panels}>
        <BridgeOutSource form={form} />
        <BridgeDirection disabled={form.locked} onFlip={onFlip} outgoing />
        <BridgeOutDestination action={action} form={form} wallets={wallets} />
      </div>
      <BridgeOutNotice form={form} />
      <Button
        className={styles.action}
        disabled={locked || disableSend}
        focusableDisabled
        loading={busy}
        loadingLabel={step ?? "Bridging"}
        onClick={!signedIn ? onSignIn : !wallet ? () => wallets.connect("evm") : () => { void send(); }}
        ref={action}
        size="lg"
        variant="primary"
      >
        {actionLabel}
      </Button>
      {check ? <BridgeLossSheet loss={check.loss} onBack={() => setLossOpen(false)} onClosed={() => setCheck(null)} onSend={() => {
        setLossOpen(false);
        if (check.key === key) void send(check);
      }} open={lossOpen && check.key === key} /> : null}
      {sheetOpen ? <BridgeFooter now={Date.now} onArrived={onArrived} onRetry={history.isError ? () => { void history.refetch(); } : undefined} rows={form.rows} sdk={sdk} /> : null}
    </div>
  );
}

function BridgeOutSource({ form }: { form: BridgeOutView }) {
  const id = useId();
  const { sender, amount, locked, unknown, from, input, edit, setAmount, setFrom, balanceLabel, balance } = form;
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
            autoComplete="off"
            className={styles.amountInput}
            disabled={locked || unknown}
            id={id}
            inputMode="decimal"
            onChange={(event) => edit(() => setAmount(fmtLive(decimalText(event), input.decimals)))}
            onPaste={(event) => pasteDecimal(event, (text) => edit(() => setAmount(fmtLive(text, input.decimals))))}
            placeholder="0"
            value={amount}
          />
        </AmountFit>
        <Segmented
          className={styles.coinPick}
          disabled={locked || unknown}
          label="Coin to send"
          onChange={(next) => edit(() => { setFrom(next); setAmount(""); })}
          options={[["SUI", coin("SUI", DESTINATIONS[0].logo)], ["USDC", coin("USDC", DESTINATIONS[1].logo)]]}
          size="sm"
          value={from}
        />
      </div>
      <div className={coinStyles.amtFoot}>{balanceLabel}</div>
      <div className={styles.amountPresets}>
        {balance.status === "unavailable" && balance.retry ? <Button disabled={locked} onClick={balance.retry} size="sm" variant="ghost">Refresh balance</Button> : (
          <AmountPresets disabled={locked || unknown || balance.status !== "ready" || balance.atoms === ZERO_ATOMS} onPick={(preset) => {
            if (balance.status === "ready") edit(() => setAmount(decimal(sellPresetAtoms(preset, { atoms: balance.atoms, decimals: input.decimals }).toString(), input.decimals)));
          }} />
        )}
      </div>
    </div>
  );
}

function BridgeOutDestination({ action, form, wallets }: {
  action: RefObject<HTMLButtonElement | null>;
  form: BridgeOutView;
  wallets: BridgeFormProps["wallets"];
}) {
  const { source, locked, unknown, edit, setTo, to, minimum, recipient } = form;
  return (
    <div className={`${coinStyles.amt} ${coinStyles.amtOut}`}>
      <div className={styles.sourceRow}>
        <span className={coinStyles.lbl}>You get on Ethereum</span>
        {source.current ? (
          <SourceWalletMenu
            current={source.current}
            disabled={locked}
            fallbackFocus={action}
            label="Ethereum wallet"
            onChoose={(next) => edit(() => wallets.choose("evm", next))}
            onConnect={() => wallets.connect("evm")}
            onDisconnect={() => edit(() => wallets.disconnect("evm"))}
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
          disabled={locked || unknown}
          label="Coin to receive"
          onChange={(next) => edit(() => setTo(next))}
          options={[["ETH", coin("ETH", CHAINS.ethereum.logo)], ["USDC", coin("USDC", DESTINATIONS[1].logo)]]}
          size="sm"
          value={to}
        />
      </div>
      {recipient ? <div className={coinStyles.amtFoot}><CopyAddress copyLabel="Copy Ethereum wallet address" value={recipient} /></div> : null}
    </div>
  );
}

function BridgeOutNotice({ form }: { form: BridgeOutView }) {
  return <div className={styles.messageSlot}><BridgeOutMessage form={form} /></div>;
}

function BridgeOutMessage({ form }: { form: BridgeOutView }) {
  const { ask, from, minimum, notice, pending, quote, refund, refundFee, short, to, wallet } = form;
  if (pending) return <PendingBridgeOut form={form} pending={pending} />;
  if (short) return <p className={styles.message} data-tone="short" role="status">Not enough {from}.</p>;
  if (minimum) return (
    <p className={styles.message} data-tone="money" role="status">
      {notice ? `${notice} ` : ""}At least {minimum} {to}. {refund !== null ? `If it fails, at least ${refund} USDC back on Ethereum (fee up to ${refundFee} USDC).` : null}
    </p>
  );
  if (!ask || !wallet || notice) return <p className={styles.message} role="status">{notice}</p>;
  if (quote.isError) return (
    <div className={styles.message} role="status">
      Couldn’t load the rate. <Button onClick={() => { void quote.refetch(); }} size="xs" variant="ghost">Try again</Button>
    </div>
  );
  const text = quote.isFetching ? "Getting rate…" : quote.data === null ? "No route for this amount. Try sending more." : null;
  return <p className={styles.message} role="status">{text}</p>;
}

function PendingBridgeOut({ form, pending }: { form: BridgeOutView; pending: NonNullable<BridgeOutView["pending"]> }) {
  const { acknowledge, notice, resolution, settlement } = form;
  const canStartAgain = resolution?.canAcknowledge && resolution.digest === pending.digest;
  return (
    <div className={styles.message} role="status">
      {canStartAgain ? "Check your last send before starting another." : "Checking your last send."}
      {" "}<TransactionLink href={explorerLink(pending.digest)} label="View on Mayan" />
      <Button disabled={settlement.isFetching} onClick={() => { void settlement.refetch(); }} size="xs" variant="ghost">Check send</Button>
      {canStartAgain ? <Button onClick={acknowledge} size="xs" variant="ghost">I checked. Start a new bridge.</Button> : null}
      {notice ? <span>{notice}</span> : null}
    </div>
  );
}
