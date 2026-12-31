"use client";

import { transactionDelayEnabled } from "#web/components/social/transaction-delay.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { WalletDeposit, type AddressProblem } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { WalletWithdraw } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { accountSwitchPending, accountSwitchSignal } from "../../account-selection.ts";
import { useWalletSuiName } from "../../account-wallets.ts";
import { BridgePanel } from "../bridge/index.ts";
import { useBalancesContext } from "../../coins/balances.tsx";
import { walletCoinViews, type WalletCoinView } from "../../coins/coin-model.ts";
import { qrMatrix } from "#web/lib/qr.ts";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../../coins/signers.tsx";
import { walletSessionSigner } from "../../coins/signers-model.ts";
import { pressOnPage } from "../../coins/use-form-press.ts";
import { refreshWalletCoinBalance } from "../../coins/use-wallet-coin-balance.ts";
import { withdrawToastId } from "../../coins/withdraw-toast.ts";
import { endOf, endWithdrawal, isSameSend, knownEnd, recordDigest, rememberWithdrawDigest, sendOnce, STILL_SENDING, type WithdrawAttempt, withdrawAttempt } from "../../coins/withdraw-attempt.ts";
import type { WithdrawResult } from "../../coins/withdraw-flow.ts";
import { homeWallet, useHomeWallet } from "../use-trading-portfolio";
import { blastWalletSigner } from "../../commit/commit-signers.ts";
import { settingsQuery, walletIdentityScope, walletQuery } from "../../queries.ts";
import { useSocialViewer } from "../../SignInGate.tsx";
import { useSocialAccount } from "../../use-social-account.ts";
import { useWalletWithdraw, type SentAttempt, type WithdrawalPreference, type WithdrawSendResult } from "./use-wallet-withdraw.ts";
import { qrPath } from "./wallet-model.ts";
import { WalletFrame } from "./WalletFrame.tsx";
import type { WalletHostProps } from "./WalletHost.tsx";
import { closeWallet, showWallet, type MoneyView, type WalletPlace } from "./wallet-store.ts";

const WALLET_UNREAD = "Your wallet could not be read again, so nothing was sent. Try again.";
const WALLET_NOT_READY = "Your Blast wallet is not ready. Reload and try again.";

// Opening Withdraw warms the transaction code during amount entry.
// A failed warmup must not prevent a fresh attempt at send time.
const loadWithdrawal = () => Promise.all([import("../../coins/withdraw-flow.ts"), import("../../sponsored-transaction.ts")]);

const noToken = async () => null;

function unconfirmed(attempt: SentAttempt): WithdrawSendResult {
  const message = attempt.earlier
    ? "Your earlier withdrawal is still confirming, so nothing new was sent. Press again to check it."
    : "Still confirming. Press again to check; it won’t send twice.";
  return { status: "pending", message: diagnosticMessage(message, { code: "execution_unconfirmed" }), attempt };
}

/** The toast of a withdrawal that never left. It is over once the next one starts. */
const NOT_SENT = "not-sent";

/** One toast per withdrawal, by its digest: on its way, then sent or failed. What never left the browser is said on the form alone while that is `seen`; one stopped by leaving the form says so here. */
function withdrawToast(result: WithdrawSendResult, amountText: string, seen: boolean): void {
  // Its end was told already, also when another window heard of it.
  if (result.status === "pending" ? result.attempt && endOf(result.attempt) : result.told) return;
  if (result.status === "sent") {
    const { digest } = result;
    showToast(result.earlier ? `Your earlier ${amountText} was sent` : `Sent ${amountText}`, { id: withdrawToastId(digest), transaction: { digest, status: "confirmed" } });
    return;
  }
  if (result.status === "pending" && result.attempt) {
    const { digest } = result.attempt;
    // Where nobody looks at the form it stays until it is read.
    showToast(`Sending ${amountText}`, { id: withdrawToastId(digest), sub: "Not confirmed yet. Open it to see if it landed.", transaction: { digest, status: "pending" }, life: seen ? undefined : Infinity });
    return;
  }
  const failed = result.status === "failed" ? result : null;
  const digest = failed?.digest ?? failed?.neverSent;
  if (seen && !digest) return;
  showToast(result.message, { id: withdrawToastId(digest ?? NOT_SENT), tone: failed?.cancelled ? "neutral" : "error", transaction: failed?.digest ? { digest: failed.digest, status: "confirmed" } : undefined });
}

type WalletCreation = "idle" | "created" | "failed";
type RefreshWallet = () => Promise<Readonly<{ isSuccess: boolean }>>;

function useEmbeddedWalletCreation(wallet: SocialWallet | null, needsWallet: boolean, privy: PrivyCoinSigner | null, refreshWallet: RefreshWallet) {
  // Sui is an extended chain in Privy: the embedded wallet is made on first use.
  const [creation, setCreation] = useState<WalletCreation>("idle");
  const createInFlight = useRef(false);
  useEffect(() => {
    if (!needsWallet || wallet === null || wallet.address !== null || wallet.signer !== "privy" || creation !== "idle" || createInFlight.current || privy === null) return;
    createInFlight.current = true;

    void privy.createWallet().then(() => {
      setCreation("created");
      void refreshWallet();
    }, () => {
      createInFlight.current = false;
      setCreation("failed");
    });
  }, [wallet, needsWallet, creation, refreshWallet, privy]);

  // The wallet may have been made though the answer was lost, so it is read again before another is made.
  const retryWallet = async () => {
    const { isSuccess } = await refreshWallet();
    if (isSuccess) setCreation((current) => (current === "failed" ? "idle" : current));
  };
  return { creation, retryWallet };
}

/** Past Privy's own 15 seconds to start, whose failure says more. */
const ADDRESS_WAIT_MS = 20_000;

/** True once `waiting` has lasted too long; `restart` waits as long again. */
function useOverdue(waiting: boolean): Readonly<{ overdue: boolean; restart: () => void }> {
  const [attempt, setAttempt] = useState(0);
  const [overdueAttempt, setOverdueAttempt] = useState<number | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOverdueAttempt(attempt), ADDRESS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, attempt]);
  return { overdue: waiting && overdueAttempt === attempt, restart: () => setAttempt((count) => count + 1) };
}

/** Why the wallet has no address, or null while it is still being read or made. */
function missingAddressCode({ creation, signer, fetching, error, overdue }: Readonly<{
  creation: WalletCreation;
  signer: SocialWallet["signer"] | undefined;
  fetching: boolean;
  error: boolean;
  overdue: boolean;
}>): string | null {
  if (!fetching) {
    if (creation === "failed") return "wallet_creation_failed";
    if (creation === "created") return "wallet_address_pending";
    if (error || (signer !== undefined && signer !== "privy")) return "blast_wallet_missing";
  }
  return overdue ? "wallet_address_slow" : null;
}

type WalletRead = Readonly<{ data: SocialWallet | undefined; isFetching: boolean; isError: boolean }>;

/** Makes the wallet of an account that has none, and says why there is still no address once waiting alone won't bring it. */
function useMissingAddress(read: WalletRead, needed: boolean, privy: PrivyCoinSigner | null, refreshWallet: RefreshWallet): AddressProblem | null {
  const wallet = read.data ?? null;
  const missing = needed && (wallet?.address ?? null) === null;
  const { creation, retryWallet } = useEmbeddedWalletCreation(wallet, needed, privy, refreshWallet);
  const { overdue, restart } = useOverdue(missing);
  if (!missing) return null;
  const code = missingAddressCode({ creation, signer: wallet?.signer, fetching: read.isFetching, error: read.isError, overdue });
  if (code === null) return null;
  return {
    message: diagnosticMessage(publicErrorCopy(code), { code }),
    onRetry: () => {
      restart();
      void retryWallet();
    },
  };
}

function DepositPanel({ address, problem }: Readonly<{ address: string | null; problem: AddressProblem | null }>) {
  const qr = useMemo(() => (address === null ? null : qrPath(qrMatrix(address))), [address]);
  return <WalletDeposit address={address} onBridge={() => showWallet("bridge")} problem={problem} qr={qr} />;
}

/** Bridge names the wallet from the header's own read; the others read it here. */
function needsWalletAddress(view: MoneyView, frame: WalletHostProps["frame"]) {
  return view === "deposit" || view === "withdraw" || (frame === "desktop" && view === "wallet");
}

/** One opening of the wallet. Its code is loaded apart from the shell (`WalletHost`), on first use. */
export function OpenWallet({ active, frame, place, view }: Readonly<{ active: boolean; frame: WalletHostProps["frame"]; place: WalletPlace; view: MoneyView }>): ReactNode {
  const viewer = useSocialViewer();
  const { account, status: accountStatus, refresh: refreshAccount } = useSocialAccount();
  const queries = useAppQueryClient();
  const balances = useBalancesContext();
  const privyMounted = usePrivySessionMounted();
  const [privy, setPrivy] = useState<PrivyCoinSigner | null>(null);
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const walletScope = walletIdentityScope(viewer);
  const needsWallet = needsWalletAddress(view, frame);
  const bridgeWallet = useHomeWallet(view === "bridge");

  // Bridge too: its panel reads the same wallet, and a new account that opens it first would wait forever.
  const readsWallet = needsWallet || view === "bridge";
  const read = useQuery({ ...walletQuery(getAccessToken), enabled: readsWallet });
  const { refetch } = read;
  const wallet: SocialWallet | null = read.data ?? null;
  const coins = useMemo(() => (wallet?.coins ? walletCoinViews(wallet) : null), [wallet]);
  const address = wallet?.address ?? null;
  const walletName = useWalletSuiName(needsWallet ? address : undefined);
  const activeWallet = needsWallet ? homeWallet(address, walletName) : bridgeWallet;
  const refreshWallet = useCallback(async () => {
    refreshAccount();
    void queries.invalidateQueries({ queryKey: queryKeys.me.walletIdentity(walletScope) });
    // A first read that hangs has no time limit, and reading again would only join it.
    await queries.cancelQueries({ queryKey: queryKeys.me.wallet(), exact: true });
    return refetch();
  }, [refetch, refreshAccount, queries, walletScope]);

  const addressProblem = useMissingAddress(read, readsWallet, privy, refreshWallet);

  const attempt = useRef<WithdrawAttempt | null>(null);
  const client = useRef<ClientWithCoreApi | null>(null);
  useEffect(() => {
    if (active && view === "withdraw") void loadWithdrawal().catch(() => undefined);
  }, [active, view]);

  /** Keeps the receipt of a withdrawal that is not confirmed yet, and lets go of one that has ended: the next press is a new one. */
  const finishWithdrawal = (answer: WithdrawResult, current: WithdrawAttempt, { signer, coinType, earlier }: Readonly<{ signer: string; coinType: string; earlier: boolean }>): WithdrawSendResult => {
    // An answer that comes late never takes back how it ended, which the trader has heard.
    const known = knownEnd(current, answer);
    const result = known ?? answer;
    const told = known ? { told: true as const } : {};
    if (result.status === "pending") {
      rememberWithdrawDigest(current, result.digest);
      balances.changed();
      return unconfirmed({ ...current, digest: result.digest, earlier });
    }
    if (result.status === "failed" && result.digest === null && !result.neverSent) {
      if (result.balanceChanged) void refreshWalletCoinBalance(queries, signer, coinType);
      return { status: "failed", message: result.message, digest: null, ...(result.cancelled && { cancelled: true }) };
    }
    endWithdrawal(current, result);
    if (attempt.current && isSameSend(attempt.current, current)) attempt.current = null;
    balances.changed();
    if (result.status === "sent") return { status: "sent", digest: result.digest, earlier, ...told };
    return { status: "failed", message: result.message, digest: result.digest, ...(result.neverSent && current.digest && { neverSent: current.digest }), ...told };
  };

  const send = async (coin: WalletCoinView, atoms: bigint, recipient: string, press: AbortSignal, check?: SentAttempt): Promise<WithdrawSendResult> => {
    // A check that cannot run leaves the withdrawal as it is: sent, and not confirmed yet.
    const stopped = (message: string, code: string): WithdrawSendResult => check ? unconfirmed(check) : { status: "failed", message: diagnosticMessage(message, { code }), digest: null };
    const signer = blastWalletSigner(wallet, (address) => privy?.signer(address) ?? null, walletSessionSigner);
    if (wallet === null || signer === null || signer.address !== wallet.address) return stopped(WALLET_NOT_READY, "blast_wallet_missing");
    // What is already sent is asked after all the same.
    if (read.isError && !check) {
      void refetch();
      return stopped(WALLET_UNREAD, "service_unavailable");
    }
    if (!check) dismissToast(withdrawToastId(NOT_SENT));
    const onPage = pressOnPage(press, wallet.signer);
    const key = `${viewer.sessionIdentity ?? ""}|${signer.address}|${coin.coinType}|${atoms}|${recipient}`;
    // Only the account and wallet that sent it can ask after it.
    if (check && check.key !== key) return unconfirmed(check);
    const current: WithdrawAttempt = check ? { ...check } : withdrawAttempt(key, attempt.current);
    const result = await sendOnce(current, async (): Promise<WithdrawSendResult> => {
      if (!check) attempt.current = current;
      const signal = accountSwitchSignal;
      const modules = await loadWithdrawal().catch(() => null);
      if (!modules) return stopped("Withdraw couldn’t load. Try again.", "service_unavailable");
      if (signal.aborted || accountSwitchPending()) return stopped(WALLET_NOT_READY, "blast_wallet_missing");
      const [{ runWithdraw }, { createMainnetClient }] = modules;
      if (!client.current) client.current = createMainnetClient();
      // With a digest it only settles that one. Without `check` such a digest is an earlier press's, for the same coin, amount and address.
      const known = current.digest;
      const result = await runWithdraw(
        { api: { getAccessToken, signal }, press: onPage, client: client.current, signer, knownDigest: known, reservation: current.reservation, onDigest: (digest, reservation) => recordDigest(attempt, current, digest, reservation) },
        { requestId: current.requestId, coinType: coin.coinType, atoms, recipient },
      ).catch((error: unknown): WithdrawResult => {
        if (current.digest === null) throw error;
        return { status: "pending", digest: current.digest, transfer: null };
      });
      return finishWithdrawal(result, current, { signer: signer.address, coinType: coin.coinType, earlier: check ? check.earlier : known !== null });
    });
    return result ?? { status: "failed", message: STILL_SENDING, digest: null };
  };

  const withdrawing = active && view === "withdraw";
  const settings = useQuery({
    ...settingsQuery(getAccessToken, account?.account_id),
    enabled: withdrawing && !!account,
  });
  // Resolve the account choice alongside the wallet. A failed read is not an opt-out.
  const withdrawalPreference = (): WithdrawalPreference => {
    if (accountStatus === "error") return { status: "error", retry: refreshAccount };
    if (accountStatus !== "ready") return { status: "pending" };
    if (!account) return { status: "ready" };
    if (settings.isError) return { status: "error", retry: () => { void settings.refetch(); } };
    if (!settings.data) return { status: "pending" };
    return { status: "ready", undoAccount: transactionDelayEnabled(settings.data) ? account.account_id : undefined };
  };
  const withdraw = useWalletWithdraw({
    active: withdrawing, coins, fee: wallet?.fee ?? "sponsored", own: address ?? "", canSign: withdrawing && !read.isError, send, onResult: withdrawToast, onDone: () => closeWallet(place),
    preference: withdrawalPreference(),
  });

  const close = () => closeWallet(place);

  const panel = (shown: WalletTab) => {
    if (shown === "bridge") return <BridgePanel addressProblem={addressProblem} frame={frame} onDone={close} />;
    // In the drawer nothing else on screen names the sending wallet, so the line carries it — and its
    // full address, so one press copies the exact wallet.
    if (shown === "withdraw") {
      const from = place === "drawer" && activeWallet ? { name: activeWallet.label, address: activeWallet.address } : undefined;
      return <WalletWithdraw from={from} view={withdraw} onDeposit={() => showWallet("deposit")} />;
    }
    return <DepositPanel address={address} problem={addressProblem} />;
  };

  const bridge = privyMounted ? <PrivyCoinSignerBridge onChange={setPrivy} /> : null;
  return (
    <>
      {bridge}
      <WalletFrame activeWallet={activeWallet} frame={frame} panel={panel} place={place} view={view} />
    </>
  );
}
