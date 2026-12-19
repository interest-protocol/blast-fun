"use client";

import { transactionDelayEnabled } from "#web/components/social/transaction-delay.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import { PhoneWalletFlowSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.tsx";
import { PhoneWalletSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletSheet.tsx";
import type { HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { WalletDeposit } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { WalletDialog } from "#web/components/blast-ui/blocks/home/wallet/WalletDialog.tsx";
import { WalletWithdraw } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SpinnerRow } from "#web/components/blast-ui/kit/Spinner.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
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

function useEmbeddedWalletCreation(wallet: SocialWallet | null, needsWallet: boolean, privy: PrivyCoinSigner | null, refreshWallet: () => void) {
  // Sui is an extended chain in Privy: the embedded wallet is made on first use.
  const [creation, setCreation] = useState<WalletCreation>("idle");
  const createInFlight = useRef(false);
  useEffect(() => {
    if (!needsWallet || wallet === null || wallet.address !== null || wallet.signer !== "privy" || creation !== "idle" || createInFlight.current || privy === null) return;
    createInFlight.current = true;

    void privy.createWallet().then(() => {
      setCreation("created");
      refreshWallet();
    }, () => {
      createInFlight.current = false;
      setCreation("failed");
    });
  }, [wallet, needsWallet, creation, refreshWallet, privy]);

  const retryWallet = () => {
    if (creation === "failed") setCreation("idle");
    refreshWallet();
  };
  return { creation, retryWallet };
}

function DepositPanel({ address, creation, signer, fetching, error, onRetry }: Readonly<{
  address: string | null;
  creation: WalletCreation;
  signer: SocialWallet["signer"] | undefined;
  fetching: boolean;
  error: boolean;
  onRetry: () => void;
}>) {
  const qr = useMemo(() => (address === null ? null : qrPath(qrMatrix(address))), [address]);
  if (address && qr) {
    return <WalletDeposit address={address} onBridge={() => showWallet("bridge")} qr={qr} />;
  }
  const code = depositErrorCode(creation, signer, error);
  if (fetching || code === null) return <SpinnerRow label="Loading your address" />;
  const message = diagnosticMessage("Your wallet address isn’t ready. Try again.", { code });
  return (
    <>
      <p className="ws-line" data-err="true"><DiagnosticText message={message} /></p>
      <KitButton onClick={onRetry} size="sm" variant="line">Retry</KitButton>
    </>
  );
}

function depositErrorCode(creation: WalletCreation, signer: SocialWallet["signer"] | undefined, error: boolean) {
  if (creation === "failed") return "wallet_creation_failed";
  if (creation === "created") return "wallet_address_pending";
  if (error || (signer !== undefined && signer !== "privy")) return "blast_wallet_missing";
  return null;
}

function needsWalletAddress(view: WalletView, frame: WalletHostProps["frame"]) {
  return view === "deposit" || view === "withdraw" || (frame === "desktop" && view === "wallet");
}

function OpenWallet({ active, frame, place, portfolio, view }: Readonly<{ active: boolean; frame: WalletHostProps["frame"]; place: WalletPlace; portfolio: PortfolioWalletProps | null; view: WalletView }>) {
  const viewer = useSocialViewer();
  const { account, status: accountStatus, refresh: refreshAccount } = useSocialAccount();
  const queries = useAppQueryClient();
  const balances = useBalancesContext();
  const { explorer } = useDevicePrefs();
  const privyMounted = usePrivySessionMounted();
  const [privy, setPrivy] = useState<PrivyCoinSigner | null>(null);
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const walletScope = walletIdentityScope(viewer);
  const needsWallet = needsWalletAddress(view, frame);
  const bridgeWallet = useHomeWallet(view === "bridge");

  const read = useQuery({ ...walletQuery(getAccessToken), enabled: needsWallet });
  const { refetch } = read;
  const wallet: SocialWallet | null = read.data ?? null;
  const coins = useMemo(() => (wallet?.coins ? walletCoinViews(wallet) : null), [wallet]);
  const address = wallet?.address ?? null;
  const walletName = useWalletSuiName(needsWallet ? address : undefined);
  const activeWallet = needsWallet ? homeWallet(address, walletName) : bridgeWallet;
  const refreshWallet = useCallback(() => {
    refreshAccount();
    void queries.invalidateQueries({ queryKey: queryKeys.me.walletIdentity(walletScope) });
    void refetch();
  }, [refetch, refreshAccount, queries, walletScope]);

  const { creation, retryWallet } = useEmbeddedWalletCreation(wallet, needsWallet, privy, refreshWallet);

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

  const onSent = (sent: WithdrawSent, closing: boolean) => {
    const href = explorerTransactionUrl(explorer, sent.digest);
    kitToast({ text: `Sent ${sent.amountText}`, num: true, ...(href ? { action: { label: "View", href } } : {}) });
    if (closing) closeWallet(place);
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
    active: withdrawing, coins, fee: wallet?.fee ?? "sponsored", own: address ?? "", send, onSent,
    preference: withdrawalPreference(),
  });

  const tab: WalletTab = view === null || view === "wallet" ? "deposit" : view;
  const close = () => closeWallet(place);

  const panel = (shown: WalletTab) => {
    if (shown === "bridge") return <BridgePanel frame={frame} onDone={close} />;
    // In the drawer nothing else on screen names the sending wallet, so the line carries it — and its
    // full address, so one press copies the exact wallet.
    if (shown === "withdraw") {
      const from = place === "drawer" && activeWallet ? { name: activeWallet.label, address: activeWallet.address } : undefined;
      return <WalletWithdraw from={from} view={withdraw} onDeposit={() => showWallet("deposit")} />;
    }
    return <DepositPanel address={address} creation={creation} signer={wallet?.signer} fetching={read.isFetching} error={read.isError} onRetry={retryWallet} />;
  };

  const bridge = privyMounted ? <PrivyCoinSignerBridge onChange={setPrivy} /> : null;
  return (
    <>
      {bridge}
      <WalletFrame activeWallet={activeWallet} close={close} frame={frame} panel={panel} place={place} portfolio={portfolio} tab={tab} view={view} />
    </>
  );
}

/** Where the open wallet shows: the drawer's page, the desktop dialog, or the phone wallet sheet and its flow sheet. */
function WalletFrame({ frame, place, view, tab, activeWallet, portfolio, panel, close }: Readonly<{
  frame: WalletHostProps["frame"];
  place: WalletPlace;
  view: WalletView;
  tab: WalletTab;
  activeWallet: HomeWallet | undefined;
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
