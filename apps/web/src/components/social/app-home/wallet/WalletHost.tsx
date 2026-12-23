"use client";

import { transactionDelayEnabled } from "#web/components/social/transaction-delay.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import { PhoneWalletFlowSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.tsx";
import { PhoneWalletSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletSheet.tsx";
import type { HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { WalletDeposit, type AddressProblem } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { WalletDialog } from "#web/components/blast-ui/blocks/home/wallet/WalletDialog.tsx";
import { WalletWithdraw } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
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
import { refreshWalletCoinBalance } from "../../coins/use-wallet-coin-balance.ts";
import { clearWithdrawReceipt, readWithdrawReceipt, saveWithdrawReceipt } from "../../coins/withdraw-attempt.ts";
import { homeWallet, useHomeWallet } from "../use-trading-portfolio";
import { blastWalletSigner } from "../../commit/commit-signers.ts";
import { settingsQuery, walletIdentityScope, walletQuery } from "../../queries.ts";
import { useSignInGate, useSocialViewer } from "../../SignInGate.tsx";
import { useSocialAccount } from "../../use-social-account.ts";
import { useWalletWithdraw, type WithdrawalPreference, type WithdrawSendResult, type WithdrawSent } from "./use-wallet-withdraw.ts";
import { qrPath } from "./wallet-model.ts";
import { closeWallet, showWallet, useWallet, type WalletPlace, type WalletView } from "./wallet-store.ts";

const WALLET_NOT_READY = "Your Blast wallet is not ready. Reload and try again.";
const PENDING = "Still confirming. Press again to check; it won’t send twice.";

// Opening Withdraw warms the transaction code during amount entry.
// A failed warmup must not prevent a fresh attempt at send time.
const loadWithdrawal = () => Promise.all([import("../../coins/withdraw-flow.ts"), import("../../sponsored-transaction.ts")]);

const noToken = async () => null;

export type WalletHostProps = Readonly<{
  frame: "desktop" | "phone";
  /** Phone: the wallet sheet's money (the portfolio's `phone` props); null while it loads. */
  portfolio?: PortfolioWalletProps | null;
  /** Desktop: "drawer" renders just the open page's panel, for the portfolio drawer to show. */
  place?: WalletPlace;
  /** Whether the drawer is still open while its page animates out. */
  active?: boolean;
}>;

/**
 * The V2 Home wallet, opened with `openWallet`: the desktop dialog (Deposit, Withdraw, Bridge), the phone
 * wallet sheet and its flow sheets, or (`place="drawer"`) a page inside the desktop portfolio drawer. It reads the Blast wallet
 * once per open (no polling), sends a withdrawal on the V1 path (`runWithdraw` with the wallet's own
 * signer and the per-request receipt) and opens sign-in instead for a visitor.
 */
export function WalletHost({ frame, portfolio = null, place = "sheet", active = true }: WalletHostProps) {
  const wallet = useWallet();
  // Each host shows only the wallet opened in its place.
  const view = wallet.place === place ? wallet.view : null;
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const signedIn = viewer.signedIn && !viewer.sessionPending;
  const open = view !== null && signedIn;

  // A visitor's wallet opener leads to sign-in.
  useEffect(() => {
    if (view === null || viewer.signedIn || viewer.sessionPending) return;
    showWallet(null);
    if (!run("openSignIn")) router.push(gate.signInHref);
  }, [view, viewer.signedIn, viewer.sessionPending, run, router, gate.signInHref]);

  // Mount the form and QR renderer on first use, then keep the last form for its exit animation.
  const [session, setSession] = useState(open ? 1 : 0);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSession((value) => value + 1);
  }

  if (!signedIn || session === 0) return null;
  return <OpenWallet active={active} frame={frame} key={session} place={place} portfolio={portfolio} view={view} />;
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
function needsWalletAddress(view: WalletView, frame: WalletHostProps["frame"]) {
  return view === "deposit" || view === "withdraw" || (frame === "desktop" && view === "wallet");
}

function OpenWallet({ active, frame, place, portfolio, view }: Readonly<{ active: boolean; frame: WalletHostProps["frame"]; place: WalletPlace; portfolio: PortfolioWalletProps | null; view: WalletView }>) {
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

  const attempt = useRef<{ key: string; requestId: string; digest: string | null } | null>(null);
  const client = useRef<ClientWithCoreApi | null>(null);
  useEffect(() => {
    if (active && view === "withdraw") void loadWithdrawal().catch(() => undefined);
  }, [active, view]);

  const send = async (coin: WalletCoinView, atoms: bigint, recipient: string): Promise<WithdrawSendResult> => {
    const signer = blastWalletSigner(wallet, (address) => privy?.signer(address) ?? null, walletSessionSigner);
    if (wallet === null || signer === null || signer.address !== wallet.address) {
      return { status: "failed", message: diagnosticMessage(WALLET_NOT_READY, { code: "blast_wallet_missing" }) };
    }
    const key = `${viewer.sessionIdentity ?? ""}|${signer.address}|${coin.coinType}|${atoms}|${recipient}`;
    if (attempt.current?.key !== key) {
      const receipt = readWithdrawReceipt(key);
      attempt.current = { key, requestId: receipt?.requestId ?? crypto.randomUUID(), digest: receipt?.digest ?? null };
    }
    const current = attempt.current;
    const rememberDigest = (digest: string) => {
      current.digest = digest;
      saveWithdrawReceipt(key, { requestId: current.requestId, digest });
    };
    const release = () => {
      clearWithdrawReceipt(key);
      if (attempt.current === current) attempt.current = null;
    };
    const signal = accountSwitchSignal;
    const modules = await loadWithdrawal().catch(() => null);
    if (!modules) {
      return { status: "failed", message: diagnosticMessage("Withdraw couldn’t load. Try again.", { code: "service_unavailable" }) };
    }
    if (signal.aborted || accountSwitchPending()) {
      return { status: "failed", message: diagnosticMessage(WALLET_NOT_READY, { code: "blast_wallet_missing" }) };
    }
    const [{ runWithdraw }, { createMainnetClient }] = modules;
    if (!client.current) client.current = createMainnetClient();
    const result = await runWithdraw(
      { api: { getAccessToken, signal }, client: client.current, signer, knownDigest: current.digest, onDigest: rememberDigest },
      { requestId: current.requestId, coinType: coin.coinType, atoms, recipient },
    );
    if (result.status === "pending") {
      rememberDigest(result.digest);
      balances.changed();
      return { status: "pending", message: diagnosticMessage(PENDING, { code: "execution_unconfirmed" }) };
    }
    if (result.status === "failed") {
      if (result.digest) {
        balances.changed();
        release();
      } else if (result.balanceChanged) {
        void refreshWalletCoinBalance(queries, signer.address, coin.coinType);
      }
      return result.cancelled ? { status: "failed", message: result.message, cancelled: true } : { status: "failed", message: result.message };
    }
    release();
    balances.changed();
    return { status: "sent", digest: result.digest };
  };

  const onSent = (sent: WithdrawSent) => {
    showToast(`Sent ${sent.amountText}`, { transaction: { digest: sent.digest, status: "confirmed" } });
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
    active: withdrawing, coins, fee: wallet?.fee ?? "sponsored", own: address ?? "", send, onSent, onDone: () => closeWallet(place),
    preference: withdrawalPreference(),
  });

  const tab: WalletTab = view === null || view === "wallet" ? "deposit" : view;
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
      <WalletFrame activeWallet={activeWallet ?? null} close={close} frame={frame} panel={panel} place={place} portfolio={portfolio} tab={tab} view={view} />
    </>
  );
}

/** Where the open wallet shows: the drawer's page, the desktop dialog, or the phone wallet sheet and its flow sheet. */
function WalletFrame({ frame, place, view, tab, activeWallet, portfolio, panel, close }: Readonly<{
  frame: WalletHostProps["frame"];
  place: WalletPlace;
  view: WalletView;
  tab: WalletTab;
  /** Null while it is read. */
  activeWallet: HomeWallet | null;
  portfolio: PortfolioWalletProps | null;
  panel: (shown: WalletTab) => ReactNode;
  close: () => void;
}>) {
  if (place === "drawer") {
    // The drawer draws the page's back arrow and tabs. Each panel names the wallet where it uses it: Deposit's
    // address, Withdraw's and Bridge's amount field.
    return view === null ? null : panel(tab);
  }
  if (frame === "desktop") {
    return (
      <WalletDialog onOpenChange={(next) => { if (!next) close(); }} onTab={(next) => showWallet(next)} open={view !== null} tab={tab} activeWallet={activeWallet}>
        {panel(tab)}
      </WalletDialog>
    );
  }
  const flow = view !== null && view !== "wallet";
  return (
    <>
      <PhoneWalletSheet onAction={(next) => showWallet(next)} onOpenChange={(next) => { if (!next) close(); }} open={view === "wallet"} wallet={portfolio} />
      <PhoneWalletFlowSheet done={tab === "deposit"} onOpenChange={(next) => { if (!next) showWallet("wallet"); }} open={flow} tab={tab} activeWallet={activeWallet}>
        {flow ? panel(tab) : null}
      </PhoneWalletFlowSheet>
    </>
  );
}
